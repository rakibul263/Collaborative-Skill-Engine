const { verifyJWT } = require("../middleware/verifyJWT");
const { createUserNotification } = require("./userNotifications.routes");
const {
  escapeRegex,
  normalizeEmail,
  buildExactEmailRegex,
  findUserByEmail,
} = require("../utils/userLookup");

const DEFAULT_AVATAR = "https://i.ibb.co/4pDNDk1/avatar.png";

const buildConnectionPayload = (userDoc) => ({
  uid: userDoc._id,
  email: userDoc.email,
  fullName: userDoc.fullName || userDoc.name || "Unknown",
  profileImage: userDoc.profileImage || userDoc.image || "",
});

const toPublicRequest = (requestDoc, viewerEmail) => ({
  requestId: requestDoc._id,
  senderEmail: requestDoc.senderEmail,
  senderUid: requestDoc.senderUid,
  senderName: requestDoc.senderName,
  senderImage: requestDoc.senderImage,
  receiverEmail: requestDoc.receiverEmail,
  status: requestDoc.status,
  createdAt: requestDoc.createdAt,
  isOutgoing: normalizeEmail(requestDoc.senderEmail) === normalizeEmail(viewerEmail),
});

const resolveUserDisplay = (userDoc, fallbackName, fallbackEmail) => {
  const genericNames = new Set(["", "learner", "anonymous"]);
  const cleanedFallback = String(fallbackName || "").trim();
  const resolvedName =
    userDoc?.fullName ||
    userDoc?.name ||
    (!genericNames.has(cleanedFallback.toLowerCase()) ? cleanedFallback : "") ||
    String(fallbackEmail || "").split("@")[0] ||
    "User";

  const resolvedImage =
    userDoc?.profileImage || userDoc?.image || DEFAULT_AVATAR;

  return { resolvedName, resolvedImage };
};

const emitUserSocketEvent = (io, targetEmail, eventName, payload) => {
  if (!io || !targetEmail) return;
  const clean = String(targetEmail).trim();
  const lower = clean.toLowerCase();
  if (payload === undefined) {
    io.to(`user:${clean}`).emit(eventName);
    if (lower !== clean) {
      io.to(`user:${lower}`).emit(eventName);
    }
  } else {
    io.to(`user:${clean}`).emit(eventName, payload);
    if (lower !== clean) {
      io.to(`user:${lower}`).emit(eventName, payload);
    }
  }
};

/**
 * Marks matching pending connection_request notifications for the receiver as read/responded
 * so NotificationBell state stays in sync once the request is handled.
 */
const markConnectionRequestNotifResponded = async (
  userNotificationsCollection,
  io,
  { receiverEmail, senderEmail, requestId, responded }
) => {
  if (!userNotificationsCollection) return;
  try {
    const cleanReceiver = normalizeEmail(receiverEmail);
    const orFilters = [{ senderEmail: buildExactEmailRegex(senderEmail) }];
    if (requestId) {
      orFilters.unshift({ requestId: String(requestId) });
    }

    const filter = {
      recipientEmail: buildExactEmailRegex(cleanReceiver),
      type: "connection_request",
      $or: orFilters,
    };

    const now = new Date().toISOString();
    await userNotificationsCollection.updateMany(filter, {
      $set: {
        isRead: true,
        responded,
        respondedAt: now,
      },
    });

    emitUserSocketEvent(io, receiverEmail, "user-notification:updated", {
      type: "connection_request",
      requestId: requestId ? String(requestId) : null,
      senderEmail,
      isRead: true,
      responded,
    });
  } catch (err) {
    console.warn("[connections] Failed to update request notification:", err.message);
  }
};

/**
 * Registers peer/mentor connection request routes and pushes persistent + realtime
 * user notifications when requests are sent, accepted, declined, or withdrawn.
 */
const registerConnectionRequestRoutes = (
  app,
  {
    usersCollection,
    connectionRequestsCollection,
    userNotificationsCollection,
    io,
    emitToUser,
  }
) => {
  const notifySocket = emitToUser || ((email, event, payload) => emitUserSocketEvent(io, email, event, payload));

  app.post("/connections/requests", verifyJWT, async (req, res) => {
    const {
      senderEmail,
      senderUid,
      senderName,
      senderImage,
      receiverEmail,
      receiverUid,
    } = req.body || {};

    if (!senderEmail || !receiverEmail) {
      return res
        .status(400)
        .send({ message: "senderEmail and receiverEmail are required" });
    }

    const authEmail = normalizeEmail(req.user?.email);
    const normSenderEmail = normalizeEmail(senderEmail);
    const normReceiverEmail = normalizeEmail(receiverEmail);

    if (normSenderEmail !== authEmail) {
      return res
        .status(403)
        .send({ message: "You can only send connection requests on your own behalf" });
    }

    if (normSenderEmail === normReceiverEmail) {
      return res
        .status(400)
        .send({ message: "You cannot send request to yourself" });
    }

    try {
      const [senderUser, receiverUser] = await Promise.all([
        findUserByEmail(usersCollection, normSenderEmail),
        findUserByEmail(usersCollection, normReceiverEmail),
      ]);

      if (!senderUser || !receiverUser) {
        return res.status(404).send({ message: "User not found" });
      }

      const canonicalSenderEmail = senderUser.email || String(senderEmail).trim();
      const canonicalReceiverEmail = receiverUser.email || String(receiverEmail).trim();
      const senderEmailRegex = buildExactEmailRegex(canonicalSenderEmail);
      const receiverEmailRegex = buildExactEmailRegex(canonicalReceiverEmail);

      const alreadyConnected = (senderUser.connections || []).some(
        (connection) => normalizeEmail(connection?.email) === normalizeEmail(canonicalReceiverEmail)
      );
      if (alreadyConnected) {
        return res.status(409).send({ message: "Already connected" });
      }

      const pendingFromSender = await connectionRequestsCollection.findOne({
        senderEmail: senderEmailRegex,
        receiverEmail: receiverEmailRegex,
        status: "pending",
      });
      if (pendingFromSender) {
        return res.status(409).send({
          message: "Request already sent",
          status: "sent",
          requestId: pendingFromSender._id,
        });
      }

      const reversePending = await connectionRequestsCollection.findOne({
        senderEmail: receiverEmailRegex,
        receiverEmail: senderEmailRegex,
        status: "pending",
      });
      if (reversePending) {
        return res.status(409).send({
          message: "You already have an incoming request from this user",
          status: "received",
          requestId: reversePending._id,
        });
      }

      const { resolvedName, resolvedImage } = resolveUserDisplay(
        senderUser,
        senderName,
        canonicalSenderEmail
      );
      const finalImage = senderImage && resolvedImage === DEFAULT_AVATAR ? senderImage : resolvedImage;

      const now = new Date().toISOString();
      const requestDoc = {
        senderEmail: canonicalSenderEmail,
        senderUid: senderUid || senderUser.uid || senderUser._id,
        senderName: resolvedName,
        senderImage: finalImage,
        receiverEmail: canonicalReceiverEmail,
        receiverUid: receiverUid || receiverUser.uid || receiverUser._id,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      };

      const result = await connectionRequestsCollection.insertOne(requestDoc);
      notifySocket(canonicalSenderEmail, "connections:updated");
      notifySocket(canonicalReceiverEmail, "connections:updated");

      if (userNotificationsCollection) {
        try {
          await createUserNotification(userNotificationsCollection, io, {
            recipientEmail: canonicalReceiverEmail,
            type: "connection_request",
            title: "New Connection Request",
            message: `${resolvedName} sent you a connection request.`,
            requestId: result.insertedId,
            senderEmail: canonicalSenderEmail,
            senderName: resolvedName,
            senderImage: finalImage,
            actionUrl: "/requests",
            link: "/requests",
          });
        } catch (notifErr) {
          console.warn("[POST /connections/requests] Notification error:", notifErr.message);
        }
      }

      return res.send({
        acknowledged: result.acknowledged,
        request: { ...requestDoc, _id: result.insertedId },
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).send({ message: "Request already exists" });
      }
      return res.status(500).send({ message: "Failed to send request" });
    }
  });

  app.delete("/connections/requests/cancel", verifyJWT, async (req, res) => {
    const { senderEmail, receiverEmail } = req.body || {};

    if (!senderEmail || !receiverEmail) {
      return res
        .status(400)
        .send({ message: "senderEmail and receiverEmail are required" });
    }

    const authEmail = normalizeEmail(req.user?.email);
    if (normalizeEmail(senderEmail) !== authEmail) {
      return res
        .status(403)
        .send({ message: "You can only cancel your own sent requests" });
    }

    try {
      const pendingReq = await connectionRequestsCollection.findOne({
        senderEmail: buildExactEmailRegex(senderEmail),
        receiverEmail: buildExactEmailRegex(receiverEmail),
        status: "pending",
      });

      if (!pendingReq) {
        return res.status(404).send({ message: "No pending request found" });
      }

      await connectionRequestsCollection.deleteOne({ _id: pendingReq._id });

      if (userNotificationsCollection) {
        try {
          const notifFilter = {
            recipientEmail: buildExactEmailRegex(pendingReq.receiverEmail),
            type: "connection_request",
            requestId: String(pendingReq._id),
          };
          await userNotificationsCollection.deleteMany(notifFilter);
        } catch (notifErr) {
          console.warn("[DELETE /connections/requests/cancel] Notification cleanup warning:", notifErr.message);
        }
      }

      notifySocket(pendingReq.senderEmail, "connections:updated");
      notifySocket(pendingReq.receiverEmail, "connections:updated");
      notifySocket(pendingReq.receiverEmail, "user-notification:removed", {
        type: "connection_request",
        requestId: String(pendingReq._id),
      });

      return res.send({ message: "Request cancelled", deletedCount: 1 });
    } catch (error) {
      return res.status(500).send({ message: "Failed to cancel request" });
    }
  });

  app.patch("/connections/requests/respond", verifyJWT, async (req, res) => {
    const { senderEmail, receiverEmail, action, responderEmail } = req.body || {};

    if (!senderEmail || !receiverEmail || !responderEmail || !action) {
      return res.status(400).send({
        message:
          "senderEmail, receiverEmail, responderEmail and action are required",
      });
    }

    if (!["accept", "reject"].includes(action)) {
      return res.status(400).send({ message: "Invalid action" });
    }

    const authEmail = normalizeEmail(req.user?.email);
    if (
      normalizeEmail(receiverEmail) !== authEmail ||
      (responderEmail && normalizeEmail(responderEmail) !== authEmail)
    ) {
      return res
        .status(403)
        .send({ message: "Only receiver can accept or reject" });
    }

    try {
      const requestDoc = await connectionRequestsCollection.findOne({
        senderEmail: buildExactEmailRegex(senderEmail),
        receiverEmail: buildExactEmailRegex(receiverEmail),
        status: "pending",
      });

      if (!requestDoc) {
        return res.status(404).send({ message: "Pending request not found" });
      }

      const [senderUser, receiverUser] = await Promise.all([
        findUserByEmail(usersCollection, requestDoc.senderEmail),
        findUserByEmail(usersCollection, requestDoc.receiverEmail),
      ]);

      const canonicalSenderEmail = senderUser?.email || requestDoc.senderEmail;
      const canonicalReceiverEmail = receiverUser?.email || requestDoc.receiverEmail;
      const { resolvedName: receiverName, resolvedImage: receiverImage } = resolveUserDisplay(
        receiverUser,
        "",
        canonicalReceiverEmail
      );

      if (action === "reject") {
        await connectionRequestsCollection.deleteOne({ _id: requestDoc._id });

        await markConnectionRequestNotifResponded(userNotificationsCollection, io, {
          receiverEmail: canonicalReceiverEmail,
          senderEmail: canonicalSenderEmail,
          requestId: requestDoc._id,
          responded: "declined",
        });

        if (userNotificationsCollection) {
          try {
            await createUserNotification(userNotificationsCollection, io, {
              recipientEmail: canonicalSenderEmail,
              type: "connection_rejected",
              title: "Connection Request Declined",
              message: `${receiverName} declined your connection request.`,
              requestId: requestDoc._id,
              senderEmail: canonicalReceiverEmail,
              senderName: receiverName,
              senderImage: receiverImage,
              actionUrl: "/find-partners",
              link: "/find-partners",
            });
          } catch (notifErr) {
            console.warn("[PATCH /connections/requests/respond] Notification error:", notifErr.message);
          }
        }

        notifySocket(canonicalSenderEmail, "connections:updated");
        notifySocket(canonicalReceiverEmail, "connections:updated");
        return res.send({ message: "Request rejected", status: "rejected" });
      }

      if (!senderUser || !receiverUser) {
        return res.status(404).send({ message: "User not found" });
      }

      const senderConnection = buildConnectionPayload(receiverUser);
      const receiverConnection = buildConnectionPayload(senderUser);

      await Promise.all([
        usersCollection.updateOne(
          { _id: senderUser._id },
          { $addToSet: { connections: senderConnection } }
        ),
        usersCollection.updateOne(
          { _id: receiverUser._id },
          { $addToSet: { connections: receiverConnection } }
        ),
      ]);

      await connectionRequestsCollection.deleteOne({ _id: requestDoc._id });

      await markConnectionRequestNotifResponded(userNotificationsCollection, io, {
        receiverEmail: canonicalReceiverEmail,
        senderEmail: canonicalSenderEmail,
        requestId: requestDoc._id,
        responded: "accepted",
      });

      if (userNotificationsCollection) {
        try {
          const chatUrl = `/message?peer=${encodeURIComponent(canonicalReceiverEmail)}`;
          await createUserNotification(userNotificationsCollection, io, {
            recipientEmail: canonicalSenderEmail,
            type: "connection_accepted",
            title: "Connection Request Accepted",
            message: `${receiverName} accepted your connection request. You can now message and collaborate!`,
            requestId: requestDoc._id,
            senderEmail: canonicalReceiverEmail,
            senderName: receiverName,
            senderImage: receiverImage,
            actionUrl: chatUrl,
            link: chatUrl,
          });
        } catch (notifErr) {
          console.warn("[PATCH /connections/requests/respond] Notification error:", notifErr.message);
        }
      }

      notifySocket(canonicalSenderEmail, "connections:updated");
      notifySocket(canonicalReceiverEmail, "connections:updated");

      return res.send({
        message: "Request accepted and connection created",
        status: "connected",
      });
    } catch (error) {
      return res.status(500).send({ message: "Failed to process request" });
    }
  });

  app.get("/connections/requests/incoming", verifyJWT, async (req, res) => {
    const { email } = req.query;

    if (!email) {
      return res.status(400).send({ message: "email is required" });
    }

    const authEmail = normalizeEmail(req.user?.email);
    const rawEmail = String(email).trim();
    if (rawEmail.toLowerCase() !== authEmail) {
      return res
        .status(403)
        .send({ message: "Access denied. You can only view your own incoming requests." });
    }

    try {
      const emailVariants = Array.from(new Set([rawEmail, authEmail].filter(Boolean)));
      let requests = await connectionRequestsCollection
        .find({ receiverEmail: { $in: emailVariants }, status: "pending" })
        .sort({ createdAt: -1 })
        .toArray();

      if (requests.length === 0) {
        requests = await connectionRequestsCollection
          .find({
            receiverEmail: new RegExp(`^${escapeRegex(authEmail)}$`, "i"),
            status: "pending",
          })
          .sort({ createdAt: -1 })
          .toArray();
      }

      const senderEmails = Array.from(
        new Set(
          requests
            .flatMap((r) => [r.senderEmail, String(r.senderEmail || "").toLowerCase().trim()])
            .filter(Boolean)
        )
      );
      const senderDocs =
        senderEmails.length > 0
          ? await usersCollection
              .find(
                { email: { $in: senderEmails } },
                {
                  projection: {
                    email: 1,
                    fullName: 1,
                    name: 1,
                    profileImage: 1,
                    image: 1,
                    headline: 1,
                    bio: 1,
                    education: 1,
                    location: 1,
                    website: 1,
                    github: 1,
                    linkedin: 1,
                    portfolio: 1,
                    teachSkills: 1,
                    learnSkills: 1,
                    teachLevel: 1,
                    learnLevel: 1,
                    projects: 1,
                    certificates: 1,
                  },
                }
              )
              .toArray()
          : [];
      const senderMap = new Map(
        senderDocs.map((u) => [String(u.email || "").toLowerCase().trim(), u])
      );

      return res.send(
        requests.map((request) => {
          const payload = toPublicRequest(request, rawEmail);
          const senderProfile =
            senderMap.get(String(request.senderEmail || "").toLowerCase().trim()) || null;
          return senderProfile ? { ...payload, senderProfile } : payload;
        })
      );
    } catch (error) {
      return res.status(500).send({ message: "Failed to fetch requests" });
    }
  });

  app.get("/connections/requests/status", verifyJWT, async (req, res) => {
    const { email } = req.query;

    if (!email) {
      return res.status(400).send({ message: "email is required" });
    }

    const authEmail = normalizeEmail(req.user?.email);
    if (normalizeEmail(email) !== authEmail) {
      return res
        .status(403)
        .send({ message: "Access denied. You can only view your own request statuses." });
    }

    try {
      const emailRegex = buildExactEmailRegex(authEmail);
      const requests = await connectionRequestsCollection
        .find({
          status: "pending",
          $or: [{ senderEmail: emailRegex }, { receiverEmail: emailRegex }],
        })
        .toArray();

      return res.send(requests.map((request) => toPublicRequest(request, email)));
    } catch (error) {
      return res
        .status(500)
        .send({ message: "Failed to fetch request statuses" });
    }
  });
};

module.exports = {
  registerConnectionRequestRoutes,
  buildConnectionPayload,
  toPublicRequest,
};
