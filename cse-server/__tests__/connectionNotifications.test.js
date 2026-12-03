"use strict";

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "cse_jwt_secret_key_2024_collaboration_skill_engine";

const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");
const request = require("supertest");
const express = require("express");
const { registerConnectionRequestRoutes } = require("../routes/connectionRequests.routes");
const { registerUserNotificationRoutes } = require("../routes/userNotifications.routes");
const { registerTeamsRoutes } = require("../routes/teams.routes");

function makeJwt(email) {
  return jwt.sign({ email, role: "user" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });
}

function matchesValue(docVal, cond) {
  if (cond instanceof RegExp) {
    return cond.test(String(docVal ?? ""));
  }
  if (cond && typeof cond === "object" && !ObjectId.isValid(cond)) {
    if (cond.$regex instanceof RegExp) {
      return cond.$regex.test(String(docVal ?? ""));
    }
    if (typeof cond.$regex === "string") {
      const re = new RegExp(cond.$regex, cond.$options || "");
      return re.test(String(docVal ?? ""));
    }
    if (Array.isArray(cond.$in)) {
      return cond.$in.some((v) => String(v) === String(docVal));
    }
  }
  if (docVal && typeof docVal === "object" && docVal.toString && cond?.toString) {
    return docVal.toString() === cond.toString();
  }
  return docVal === cond;
}

function matchesFilter(doc, filter = {}) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === "$or" && Array.isArray(cond)) {
      return cond.some((sub) => matchesFilter(doc, sub));
    }
    return matchesValue(doc[key], cond);
  });
}

function makeInMemoryCollection(seedDocs = []) {
  const docs = seedDocs.map((d) => ({ _id: new ObjectId(), ...d }));

  return {
    docs,
    findOne: async (filter) => docs.find((d) => matchesFilter(d, filter)) || null,
    find: (filter = {}) => {
      let matched = docs.filter((d) => matchesFilter(d, filter));
      const cursor = {
        sort: (sortSpec = {}) => {
          const [[field, dir]] = Object.entries(sortSpec);
          matched = [...matched].sort((a, b) =>
            dir === -1
              ? String(b[field] || "").localeCompare(String(a[field] || ""))
              : String(a[field] || "").localeCompare(String(b[field] || ""))
          );
          return cursor;
        },
        limit: (n) => {
          matched = matched.slice(0, n);
          return cursor;
        },
        toArray: async () => matched.map((d) => ({ ...d })),
      };
      return cursor;
    },
    insertOne: async (doc) => {
      const _id = new ObjectId();
      docs.push({ ...doc, _id });
      return { acknowledged: true, insertedId: _id };
    },
    updateOne: async (filter, update = {}) => {
      const target = docs.find((d) => matchesFilter(d, filter));
      if (!target) return { matchedCount: 0, modifiedCount: 0 };
      if (update.$set) Object.assign(target, update.$set);
      if (update.$addToSet) {
        for (const [k, v] of Object.entries(update.$addToSet)) {
          if (!Array.isArray(target[k])) target[k] = [];
          if (!target[k].some((item) => item?.email === v?.email)) {
            target[k].push(v);
          }
        }
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
    updateMany: async (filter, update = {}) => {
      let count = 0;
      for (const target of docs) {
        if (matchesFilter(target, filter)) {
          if (update.$set) Object.assign(target, update.$set);
          count += 1;
        }
      }
      return { matchedCount: count, modifiedCount: count };
    },
    deleteOne: async (filter) => {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
    deleteMany: async (filter) => {
      let deletedCount = 0;
      for (let i = docs.length - 1; i >= 0; i -= 1) {
        if (matchesFilter(docs[i], filter)) {
          docs.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };
}

function makeMockIo() {
  const events = [];
  return {
    events,
    to: (room) => ({
      emit: (event, payload) => {
        events.push({ room, event, payload });
      },
    }),
  };
}

function buildApp() {
  const app = express();
  app.use(express.json());

  const usersCollection = makeInMemoryCollection([
    {
      email: "Alice@Example.com",
      fullName: "Alice Rahman",
      profileImage: "https://example.com/alice.png",
      connections: [],
    },
    {
      email: "bob@example.com",
      fullName: "Bob Karim",
      profileImage: "https://example.com/bob.png",
      connections: [],
    },
  ]);
  const connectionRequestsCollection = makeInMemoryCollection();
  const userNotificationsCollection = makeInMemoryCollection();
  const teamsCollection = makeInMemoryCollection();
  const conversationsCollection = makeInMemoryCollection();
  const messagesCollection = makeInMemoryCollection();
  const io = makeMockIo();

  registerConnectionRequestRoutes(app, {
    usersCollection,
    connectionRequestsCollection,
    userNotificationsCollection,
    io,
  });
  registerUserNotificationRoutes(app, { userNotificationsCollection, io });
  registerTeamsRoutes(app, {
    usersCollection,
    teamsCollection,
    conversationsCollection,
    messagesCollection,
    userNotificationsCollection,
    io,
  });

  return {
    app,
    usersCollection,
    connectionRequestsCollection,
    userNotificationsCollection,
    io,
  };
}

describe("Connection Request & Team Invite Notifications", () => {
  test("POST /connections/requests persists notification and emits user-notification:new to receiver", async () => {
    const { app, userNotificationsCollection, io } = buildApp();
    const aliceToken = makeJwt("alice@example.com");
    const bobToken = makeJwt("bob@example.com");

    const postRes = await request(app)
      .post("/connections/requests")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        senderEmail: "alice@example.com",
        senderName: "Learner",
        receiverEmail: "BOB@example.com",
      });

    expect(postRes.status).toBe(200);
    expect(postRes.body.acknowledged).toBe(true);

    // Saved persistent notification for receiver
    expect(userNotificationsCollection.docs).toHaveLength(1);
    const notif = userNotificationsCollection.docs[0];
    expect(notif.recipientEmail).toBe("bob@example.com");
    expect(notif.type).toBe("connection_request");
    expect(notif.senderName).toBe("Alice Rahman");
    expect(notif.actionUrl).toBe("/requests");
    expect(notif.isRead).toBe(false);

    // Emitted real-time notification and connection refresh to receiver room
    const pushedNotif = io.events.find(
      (e) => e.room === "user:bob@example.com" && e.event === "user-notification:new"
    );
    expect(pushedNotif).toBeDefined();
    expect(pushedNotif.payload.message).toMatch(/Alice Rahman sent you a connection request/i);

    const connUpdate = io.events.find(
      (e) => e.room === "user:bob@example.com" && e.event === "connections:updated"
    );
    expect(connUpdate).toBeDefined();

    // GET /user-notifications returns the persisted request notification for receiver
    const getRes = await request(app)
      .get("/user-notifications?email=bob@example.com")
      .set("Authorization", `Bearer ${bobToken}`);

    expect(getRes.status).toBe(200);
    expect(getRes.body).toHaveLength(1);
    expect(getRes.body[0].type).toBe("connection_request");
  });

  test("PATCH /connections/requests/respond accept marks request notification read and notifies sender", async () => {
    const { app, userNotificationsCollection, io } = buildApp();
    const aliceToken = makeJwt("alice@example.com");
    const bobToken = makeJwt("bob@example.com");

    await request(app)
      .post("/connections/requests")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        senderEmail: "alice@example.com",
        receiverEmail: "bob@example.com",
      });

    io.events.length = 0;

    const respondRes = await request(app)
      .patch("/connections/requests/respond")
      .set("Authorization", `Bearer ${bobToken}`)
      .send({
        senderEmail: "alice@example.com",
        receiverEmail: "bob@example.com",
        responderEmail: "bob@example.com",
        action: "accept",
      });

    expect(respondRes.status).toBe(200);
    expect(respondRes.body.status).toBe("connected");

    // Receiver's connection_request notification marked read & responded
    const bobNotif = userNotificationsCollection.docs.find(
      (n) => n.recipientEmail === "bob@example.com" && n.type === "connection_request"
    );
    expect(bobNotif.isRead).toBe(true);
    expect(bobNotif.responded).toBe("accepted");

    // Sender receives connection_accepted notification
    const aliceNotif = userNotificationsCollection.docs.find(
      (n) => n.recipientEmail === "alice@example.com" && n.type === "connection_accepted"
    );
    expect(aliceNotif).toBeDefined();
    expect(aliceNotif.message).toMatch(/Bob Karim accepted your connection request/i);
    expect(aliceNotif.actionUrl).toMatch(/^\/message\?peer=/);

    const aliceSocketNotif = io.events.find(
      (e) => e.room === "user:alice@example.com" && e.event === "user-notification:new"
    );
    expect(aliceSocketNotif).toBeDefined();
  });

  test("DELETE /connections/requests/cancel removes pending request notification and emits removal", async () => {
    const { app, userNotificationsCollection, io } = buildApp();
    const aliceToken = makeJwt("alice@example.com");

    await request(app)
      .post("/connections/requests")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        senderEmail: "alice@example.com",
        receiverEmail: "bob@example.com",
      });

    expect(userNotificationsCollection.docs).toHaveLength(1);
    io.events.length = 0;

    const cancelRes = await request(app)
      .delete("/connections/requests/cancel")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        senderEmail: "alice@example.com",
        receiverEmail: "bob@example.com",
      });

    expect(cancelRes.status).toBe(200);
    expect(userNotificationsCollection.docs).toHaveLength(0);

    const removedEvt = io.events.find(
      (e) => e.room === "user:bob@example.com" && e.event === "user-notification:removed"
    );
    expect(removedEvt).toBeDefined();
  });

  test("POST /api/teams/create-squad notifies only non-leader members via user-notification:new without duplicate notification:new", async () => {
    const { app, userNotificationsCollection, io } = buildApp();
    const aliceToken = makeJwt("alice@example.com");

    const res = await request(app)
      .post("/api/teams/create-squad")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        teamName: "AI Builders",
        projectTopic: "Skill Graph",
        members: [
          { email: "Alice@Example.com", fullName: "Alice Rahman", designatedRole: "backend" },
          { email: "Bob@Example.com", fullName: "Bob Karim", designatedRole: "frontend" },
        ],
      });

    expect(res.status).toBe(201);
    expect(userNotificationsCollection.docs).toHaveLength(1);
    expect(userNotificationsCollection.docs[0].recipientEmail).toBe("bob@example.com");
    expect(userNotificationsCollection.docs[0].type).toBe("team_invite");

    const bobUserNotif = io.events.filter(
      (e) => e.room === "user:bob@example.com" && e.event === "user-notification:new"
    );
    const duplicateBroadcast = io.events.filter((e) => e.event === "notification:new");
    expect(bobUserNotif).toHaveLength(1);
    expect(duplicateBroadcast).toHaveLength(0);
  });
});
