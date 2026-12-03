"use strict";

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "cse_jwt_secret_key_2024_collaboration_skill_engine";

const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const express = require("express");
const { registerCvParserRoutes } = require("../routes/cvParser.routes");
const { registerCloudinaryRoutes } = require("../routes/cloudinary.routes");
const { dedupeSkills, parseCv } = require("../services/cvParser.service");

function buildCvTestApp() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  registerCvParserRoutes(app);
  registerCloudinaryRoutes(app);
  return app;
}

describe("Pre-Registration CV Upload & Suggestion Routes", () => {
  const app = buildCvTestApp();

  test("POST /parse-cv without token still returns 401", async () => {
    const res = await request(app)
      .post("/parse-cv")
      .attach("cv", Buffer.from("React Node.js MongoDB developer with 4 years experience building REST APIs and UI."), {
        filename: "resume.txt",
        contentType: "text/plain",
      });
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/No token provided/i);
  });

  test("POST /parse-cv/suggest-learn without token still returns 401", async () => {
    const res = await request(app)
      .post("/parse-cv/suggest-learn")
      .send({
        cvText: "Full stack developer skilled in React, Node.js, Express.js, and MongoDB.",
        teachSkills: ["React"],
      });
    expect(res.status).toBe(401);
  });

  test("POST /parse-cv/register parses valid CV without auth token", async () => {
    const sampleCv = Buffer.from(
      "Md. Test User\nSoftware Engineer\nSkills: React, Node.js, JavaScript, MongoDB, Tailwind CSS, Docker.\nExperience building RESTful web apps and live dashboards.",
    );

    const res = await request(app)
      .post("/parse-cv/register")
      .attach("cv", sampleCv, {
        filename: "sample-cv.txt",
        contentType: "text/plain",
      });

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.teachSkills)).toBe(true);
    expect(res.body.teachSkills.length).toBeGreaterThan(0);
    expect(typeof res.body.cvText).toBe("string");
    expect(res.body.cvText.length).toBeGreaterThanOrEqual(50);
  });

  test("POST /parse-cv/register rejects invalid extension", async () => {
    const res = await request(app)
      .post("/parse-cv/register")
      .attach("cv", Buffer.from("binary content"), {
        filename: "malware.exe",
        contentType: "application/octet-stream",
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Only PDF, DOCX, and TXT/i);
  });

  test("POST /parse-cv/register/suggest-learn works without auth token", async () => {
    const res = await request(app)
      .post("/parse-cv/register/suggest-learn")
      .send({
        cvText: "Frontend engineer proficient in HTML, CSS, JavaScript, React, and TypeScript.",
        teachSkills: ["React", "JavaScript"],
      });

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.suggestedLearnSkills)).toBe(true);
  });

  test("POST /parse-cv/register/suggest-learn rejects missing or oversized cvText", async () => {
    const emptyRes = await request(app)
      .post("/parse-cv/register/suggest-learn")
      .send({ cvText: "   " });
    expect(emptyRes.status).toBe(400);

    const hugeRes = await request(app)
      .post("/parse-cv/register/suggest-learn")
      .send({ cvText: "a".repeat(50001) });
    expect(hugeRes.status).toBe(400);
  });
});

describe("Cloudinary Signed Upload Routes (Auth & Pre-Registration)", () => {
  const app = buildCvTestApp();
  const prevEnv = {
    cloud: process.env.CLOUDINARY_CLOUD_NAME,
    key: process.env.CLOUDINARY_API_KEY,
    secret: process.env.CLOUDINARY_API_SECRET,
  };

  beforeAll(() => {
    process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
    process.env.CLOUDINARY_API_KEY = "test-key-123";
    process.env.CLOUDINARY_API_SECRET = "test-secret-xyz";
  });

  afterAll(() => {
    process.env.CLOUDINARY_CLOUD_NAME = prevEnv.cloud;
    process.env.CLOUDINARY_API_KEY = prevEnv.key;
    process.env.CLOUDINARY_API_SECRET = prevEnv.secret;
  });

  test("POST /cloudinary/sign requires JWT token", async () => {
    const res = await request(app).post("/cloudinary/sign");
    expect(res.status).toBe(401);
  });

  test("POST /cloudinary/sign accepts valid JWT and honors custom folder", async () => {
    const token = jwt.sign(
      { uid: "u1", email: "user@example.com", mongoId: null },
      process.env.JWT_SECRET,
      { expiresIn: "1h" },
    );

    const res = await request(app)
      .post("/cloudinary/sign")
      .set("Authorization", `Bearer ${token}`)
      .send({ folder: "certificates" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.folder).toBe("certificates");
    const expectedSig = crypto
      .createHash("sha256")
      .update(`folder=certificates&timestamp=${res.body.timestamp}test-secret-xyz`)
      .digest("hex");
    expect(res.body.signature).toBe(expectedSig);
  });

  test("POST /cloudinary/register-sign works without token and locks folder to profile_images", async () => {
    const res = await request(app)
      .post("/cloudinary/register-sign")
      .send({ folder: "certificates" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.cloudName).toBe("test-cloud");
    expect(res.body.apiKey).toBe("test-key-123");
    expect(res.body.folder).toBe("profile_images");
    const expectedSig = crypto
      .createHash("sha256")
      .update(`folder=profile_images&timestamp=${res.body.timestamp}test-secret-xyz`)
      .digest("hex");
    expect(res.body.signature).toBe(expectedSig);
  });
});

describe("CV Skill Preservation & Custom Skill Extraction", () => {
  test("dedupeSkills keeps unmapped custom skills intact and distinct (does not collapse into AI or C)", () => {
    const out = dedupeSkills([
      "ReactJS",
      "NodeJS",
      "Tailwind CSS",
      "FastAPI",
      "LangChain",
      "Docker",
      "PostgreSQL",
      "C",
      "C++",
      "C#",
    ]);

    expect(out).toEqual(
      expect.arrayContaining([
        "React",
        "Node.js",
        "Tailwind CSS",
        "FastAPI",
        "LangChain",
        "Docker",
        "PostgreSQL",
        "C",
        "C++",
        "C#",
      ]),
    );
    expect(out).not.toContain("AI");
  });

  test("parseCv fallback extracts both canonical and custom skills (e.g. Tailwind CSS, C++, C#, PostgreSQL, Docker)", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEY;
    try {
      const result = await parseCv({
        file: {
          buffer: Buffer.from(
            "Jane Doe\nFull Stack Developer\nTechnical Skills: React, Node.js, Tailwind CSS, Docker, PostgreSQL, Firebase, LangChain, C, C++, C#.\nBuilt production web apps and REST APIs.",
          ),
          mimetype: "text/plain",
          originalname: "dev-cv.txt",
        },
        suggestLearn: false,
      });

      expect(result.teachSkills).toEqual(
        expect.arrayContaining([
          "React",
          "Node.js",
          "Tailwind CSS",
          "Docker",
          "PostgreSQL",
          "Firebase",
          "LangChain",
          "C",
          "C++",
          "C#",
        ]),
      );
      expect(result.teachSkills).not.toContain("AI");
    } finally {
      if (prevKey !== undefined) {
        process.env.GROQ_API_KEY = prevKey;
      }
    }
  });
});
