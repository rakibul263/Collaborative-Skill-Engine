const crypto = require("crypto");
const { verifyJWT } = require("../middleware/verifyJWT");
const { cvOnboardingLimiter } = require("../middleware/rateLimiter");

/**
 * Generates Cloudinary signed upload parameters without exposing api_secret.
 * @param {string} folder
 * @returns {object|null}
 */
const buildSignedPayload = (folder = "profile_images") => {
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;

  if (!apiSecret || !apiKey || !cloudName) {
    return null;
  }

  const timestamp = Math.round(Date.now() / 1000);
  // Parameters must be sorted alphabetically; exclude api_key, file, resource_type
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = crypto
    .createHash("sha256")
    .update(paramsToSign + apiSecret)
    .digest("hex");

  return {
    success: true,
    signature,
    apiKey,
    timestamp,
    cloudName,
    folder,
  };
};

const createCloudinarySignHandler = ({ lockFolder = null } = {}) => (req, res) => {
  const rawFolder = typeof req.body?.folder === "string" ? req.body.folder.trim() : "";
  const folder = lockFolder || rawFolder || "profile_images";
  const payload = buildSignedPayload(folder);

  if (!payload) {
    return res.status(503).json({
      success: false,
      message: "Cloudinary is not configured on the server.",
    });
  }

  return res.json(payload);
};

const registerCloudinaryRoutes = (app) => {
  // Authenticated signing endpoint for logged-in users (profile avatars, certificates, etc.)
  app.post("/cloudinary/sign", verifyJWT, createCloudinarySignHandler());

  // Rate-limited pre-registration signing endpoint locked strictly to profile_images
  app.post(
    "/cloudinary/register-sign",
    cvOnboardingLimiter,
    createCloudinarySignHandler({ lockFolder: "profile_images" }),
  );
};

module.exports = { registerCloudinaryRoutes };
