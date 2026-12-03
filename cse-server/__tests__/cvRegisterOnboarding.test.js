"use strict";

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "cse_jwt_secret_key_2024_collaboration_skill_engine";

const request = require("supertest");
const express = require("express");
const { registerCvParserRoutes } = require("../routes/cvParser.routes");

function buildCvTestApp() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  registerCvParserRoutes(app);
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
