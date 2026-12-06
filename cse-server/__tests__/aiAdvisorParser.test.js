"use strict";

process.env.JWT_SECRET =
  process.env.JWT_SECRET || "cse_jwt_secret_key_2024_collaboration_skill_engine";

const jwt = require("jsonwebtoken");
const request = require("supertest");
const express = require("express");
const {
  createAdvisorStreamParser,
  sanitizeAdvisorReply,
  formatInsightsAsMarkdown,
  isCodeOrDebugRequest,
} = require("../services/ai.service");
const { registerAiAdvisorRoutes } = require("../routes/aiAdvisor.routes");

describe("AI Advisor Stream Parser, Sanitizer & Intent Classification", () => {
  test("createAdvisorStreamParser isolates split [REPLY]...[/REPLY][INSIGHTS]...[/INSIGHTS] tokens cleanly", () => {
    const streamedTokens = [];
    const parser = createAdvisorStreamParser((t) => streamedTokens.push(t));

    const chunks = [
      "[",
      "REPLY]\n### 🎯 Overview\n",
      "Start with ",
      "- [ ] Step 1: Fundamentals\n",
      "Check [this note]\n",
      "[",
      "/REPLY",
      "]\n[",
      "INSIGHTS]\n",
      '{"careerDirection":"Become a Backend Architect","skillGapAnalysis":[{"skill":"Redis","priority":"high","reason":"Distributed caching"}]}',
      "\n[/INSIGHTS]",
    ];

    chunks.forEach((c) => parser.push(c));
    const result = parser.finalize();
    const streamedJoined = streamedTokens.join("");

    expect(streamedJoined).toContain("### 🎯 Overview");
    expect(streamedJoined).toContain("- [ ] Step 1: Fundamentals");
    expect(streamedJoined).not.toMatch(/\[\/?(?:REPLY|INSIGHTS)\]/i);
    expect(streamedJoined).not.toContain("careerDirection");

    expect(result.reply).not.toMatch(/\[\/?(?:REPLY|INSIGHTS)\]/i);
    expect(result.reply).not.toContain("careerDirection");
    expect(result.insights.careerDirection).toBe("Become a Backend Architect");
    expect(result.insights.skillGapAnalysis).toHaveLength(1);
  });

  test("handles missing [REPLY] tag and strips [/REPLY] [INSIGHTS] {...} [/INSIGHTS] completely", () => {
    const streamedTokens = [];
    const parser = createAdvisorStreamParser((t) => streamedTokens.push(t));

    parser.push("Here is a clear plan.\n[/RE");
    parser.push("PLY] [INSIGHTS] ");
    parser.push(
      '{"careerDirection":"Full-Stack Engineer","learningRoadmap":[{"phase":"Phase 1","focus":"TypeScript","action":"Learn interfaces"}]} [/INSIGHTS]'
    );

    const result = parser.finalize();
    const streamedJoined = streamedTokens.join("").trim();

    expect(streamedJoined).toBe("Here is a clear plan.");
    expect(result.reply).toBe("Here is a clear plan.");
    expect(result.insights.careerDirection).toBe("Full-Stack Engineer");
    expect(result.insights.learningRoadmap).toHaveLength(1);
  });

  test("sanitizeAdvisorReply turns pure leaked [/REPLY] [INSIGHTS] JSON into clean Markdown explanation", () => {
    const leaked = `[/REPLY] [INSIGHTS] { "careerDirection": "Transition into Full-Stack AI Engineering", "skillGapAnalysis": [{ "skill": "Node.js", "priority": "high", "reason": "Scalable APIs" }], "learningRoadmap": [{ "phase": "Phase 1", "focus": "Backend APIs", "action": "Build REST endpoints" }] } [/INSIGHTS]`;
    const parsed = {
      careerDirection: "Transition into Full-Stack AI Engineering",
      skillGapAnalysis: [{ skill: "Node.js", priority: "high", reason: "Scalable APIs" }],
      learningRoadmap: [{ phase: "Phase 1", focus: "Backend APIs", action: "Build REST endpoints" }],
    };

    const sanitized = sanitizeAdvisorReply(leaked, parsed);
    expect(sanitized).not.toContain("[/REPLY]");
    expect(sanitized).not.toContain("[INSIGHTS]");
    expect(sanitized).toContain("### 🎯 Career Strategy");
    expect(sanitized).toContain("Node.js");
    expect(sanitized).toContain("### 🪜 Step-by-Step Roadmap");
  });

  test("formatInsightsAsMarkdown renders direction, gaps, roadmap, and prioritySteps cleanly", () => {
    const md = formatInsightsAsMarkdown({
      careerDirection: "Cloud Architect",
      prioritySteps: [{ step: "Learn Docker", timeframe: "2 Weeks", why: "Containerization basics" }],
    });
    expect(md).toContain("### 🎯 Career Strategy");
    expect(md).toContain("Cloud Architect");
    expect(md).toContain("- [ ] **Learn Docker** *(2 Weeks)*: Containerization basics");
  });

  test("isCodeOrDebugRequest skips normal career/roadmap prompts and matches explicit code/debug prompts", () => {
    expect(isCodeOrDebugRequest("What should I learn next for backend?")).toBe(false);
    expect(isCodeOrDebugRequest("Build a 3-month career learning roadmap")).toBe(false);
    expect(isCodeOrDebugRequest("Explain microservices vs monolith step by step")).toBe(false);

    expect(isCodeOrDebugRequest("Please debug my code error: TypeError")).toBe(true);
    expect(isCodeOrDebugRequest("Can you provide a code example in Python?")).toBe(true);
    expect(isCodeOrDebugRequest("Fix this:\n```python\nprint(x)\n```")).toBe(true);
  });

  test("GET /ai-advisor/history sanitizes legacy stored [/REPLY] [INSIGHTS] turns", async () => {
    const app = express();
    app.use(express.json());

    const usersCollection = {
      findOne: async () => ({
        email: "dev@example.com",
        fullName: "Dev User",
        teachSkills: ["Python"],
        learnSkills: ["Node.js"],
      }),
    };
    const aiAdvisorSessionsCollection = {
      find: () => ({
        sort: () => ({
          limit: () => ({
            toArray: async () => [
              {
                _id: "sess-1",
                userEmail: "dev@example.com",
                userMessage: "What should I learn?",
                reply:
                  '[/REPLY] [INSIGHTS] { "careerDirection": "Move to Full-Stack", "learningRoadmap": [{ "phase": "Phase 1", "focus": "Node.js", "action": "Build APIs" }] } [/INSIGHTS]',
                createdAt: new Date().toISOString(),
              },
            ],
          }),
        }),
      }),
    };

    registerAiAdvisorRoutes(app, {
      usersCollection,
      aiAdvisorSessionsCollection,
    });

    const token = jwt.sign({ email: "dev@example.com", role: "user" }, process.env.JWT_SECRET);
    const res = await request(app)
      .get("/ai-advisor/history")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.history).toHaveLength(1);
    const turn = res.body.history[0];
    expect(turn.reply).not.toContain("[/REPLY]");
    expect(turn.reply).not.toContain("[INSIGHTS]");
    expect(turn.reply).toContain("Move to Full-Stack");
    expect(turn.careerDirection).toBe("Move to Full-Stack");
  });
});
