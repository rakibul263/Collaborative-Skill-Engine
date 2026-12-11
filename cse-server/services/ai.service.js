const { ChatGroq } = require("@langchain/groq");
const { ChatGoogleGenerativeAI } = require("@langchain/google-genai");
const {
  retrieveRelevantDocuments,
  keywordFallbackRetrieve,
} = require("./vectorRetrieval.service");

// Comprehensive CSE Domains Knowledge Mapping
const GOAL_SKILL_MAP = {
  "frontend developer": [
    "React 19",
    "TypeScript",
    "Tailwind CSS",
    "State Management (Zustand/Redux)",
    "Next.js / SSR",
    "Web Performance & Core Web Vitals",
  ],
  "backend developer": [
    "Node.js / Express",
    "Python / FastAPI",
    "REST & gRPC APIs",
    "PostgreSQL & Database Indexing",
    "Distributed Caching (Redis)",
    "Microservices & Message Queues (Kafka)",
  ],
  "full stack": [
    "React / TypeScript",
    "Node.js / Express / Go",
    "PostgreSQL & MongoDB",
    "System Design & REST/GraphQL",
    "Docker & Cloud Deployment",
    "CI/CD Pipelines",
  ],
  "data science": [
    "Python (NumPy, Pandas)",
    "Statistical Data Analysis",
    "SQL & Data Warehousing",
    "Machine Learning (Scikit-Learn)",
    "Data Visualization (Matplotlib, Seaborn)",
    "Big Data Processing (Apache Spark)",
  ],
  "machine learning": [
    "Python",
    "PyTorch / TensorFlow",
    "Deep Learning & CNNs/RNNs",
    "Transformer Models & Attention",
    "Large Language Models (LLMs) & Fine-Tuning",
    "MLOps & Model Serving (FastAPI, Docker, Triton)",
  ],
  "devops & cloud": [
    "Linux Administration",
    "Docker Containerization",
    "Kubernetes Orchestration",
    "CI/CD (GitHub Actions, GitLab CI)",
    "Infrastructure as Code (Terraform)",
    "Cloud Architecture (AWS / GCP / Azure)",
    "Monitoring & Telemetry (Prometheus, Grafana)",
  ],
  "cybersecurity": [
    "Network Protocols (TCP/IP, TLS, DNS)",
    "OWASP Top 10 Web Vulnerabilities",
    "Applied Cryptography (AES, RSA, ECC, Hashing)",
    "Penetration Testing & Burp Suite",
    "Zero Trust & Identity Management (JWT, OAuth)",
    "Security Information & Event Management (SIEM)",
  ],
  "competitive programming": [
    "Time & Space Complexity (Big-O Analysis)",
    "Arrays, Strings & Two Pointers",
    "Trees, BST & Heaps",
    "Graph Algorithms (BFS, DFS, Dijkstra, MST)",
    "Dynamic Programming (0/1 Knapsack, LCS, LIS, Bitmask DP)",
    "Advanced Structures (Segment Trees, Trie, Fenwick Tree)",
  ],
  "systems & embedded": [
    "C & Modern C++ (Pointers, Memory, RAII)",
    "Rust Systems Programming",
    "Operating Systems Concepts (Threads, Mutex, Deadlocks, Paging)",
    "Computer Architecture (Cache L1/L2/L3, Pipelining)",
    "Microcontrollers (ESP32, STM32, Arduino)",
    "IoT Protocols (MQTT, I2C, SPI, UART)",
  ],
  "mobile development": [
    "React Native / Flutter & Dart",
    "Native Android (Kotlin, Jetpack Compose)",
    "Native iOS (Swift, SwiftUI)",
    "Offline-First Architecture & SQLite",
    "Push Notifications & Deep Linking",
    "Mobile Performance Profiling & App Optimization",
  ],
  "database engineering": [
    "Advanced SQL & Schema Normalization",
    "ACID Guarantees & Transaction Isolation Levels",
    "B-Tree, LSM-Tree & GIN Index Internals",
    "NoSQL Architecture (MongoDB, Cassandra, Redis)",
    "Database Sharding, Replication & CAP Theorem",
    "Vector Databases & Similarity Search (pgvector, HNSW)",
  ],
  "blockchain & web3": [
    "Distributed Ledger & Consensus (PoW, PoS)",
    "Smart Contract Development (Solidity)",
    "Ethereum Virtual Machine (EVM) Internals",
    "Smart Contract Security Auditing & Reentrancy Guards",
    "Web3 Integration (Ethers.js, Viem, Wagmi)",
    "Zero-Knowledge Proofs (zk-SNARKs)",
  ],
  "system design": [
    "High-Level Design (HLD) & Low-Level Design (LLD)",
    "Scalability & Load Balancing (L4 vs L7, Consistent Hashing)",
    "Distributed Caching Strategies (Cache-Aside, Write-Back)",
    "Message Brokers (Apache Kafka, RabbitMQ)",
    "Rate Limiting Algorithms (Token Bucket, Leaky Bucket)",
    "Database Partitioning & 2PC / Saga Distributed Transactions",
  ],
  "game development": [
    "Unity & C# / Unreal Engine & C++",
    "3D Vector Mathematics & Physics Engines",
    "Shader Programming (GLSL/HLSL)",
    "Game Loop Architecture & Frame Rate Optimization",
    "Multiplayer Networking & State Synchronization",
  ],
};

const inferSkillGaps = (userProfile, goal, message = "") => {
  const query = `${goal || ""} ${message || ""}`.toLowerCase();
  
  let matchedKey = null;
  for (const key of Object.keys(GOAL_SKILL_MAP)) {
    const tokens = key.split(/[\s&/]+/);
    if (tokens.some((token) => token.length > 2 && query.includes(token))) {
      matchedKey = key;
      break;
    }
  }

  const targetSkills = matchedKey ? GOAL_SKILL_MAP[matchedKey] : GOAL_SKILL_MAP["full stack"];
  const owned = new Set(
    [...(userProfile.teachSkills || []), ...(userProfile.learnSkills || [])].map(
      (s) => s.toLowerCase().trim()
    )
  );

  return targetSkills
    .filter((skill) => !owned.has(skill.toLowerCase().trim()))
    .map((skill) => ({
      skill,
      priority: "high",
      reason: `Essential milestone for ${matchedKey || goal || "CSE Mastery"} based on current industry standards.`,
    }));
};

const buildStructuredFallback = ({
  userProfile,
  goal,
  message,
  ragChunks,
  mentorSuggestions,
  memoryContext,
}) => {
  const gaps = inferSkillGaps(userProfile, goal, message);
  const name = userProfile.fullName || "Engineer";
  const topGaps = gaps.slice(0, 3);
  const roadmapList = [
    {
      phase: "Phase 1: Foundations & Core Concepts",
      focus: gaps[0]?.skill || "Core Algorithmic Foundations",
      action: "Understand the core mental models and build a small hands-on mini-module without copying boilerplate.",
    },
    {
      phase: "Phase 2: Architectural Integration & Best Practices",
      focus: gaps[1]?.skill || "Distributed Architecture",
      action: "Connect APIs, database schemas, and error handling cleanly with clear documentation.",
    },
    {
      phase: "Phase 3: Production Engineering & Showcase",
      focus: gaps[2]?.skill || "Production Deployment & Scaling",
      action: `Deploy a live portfolio project targeting ${goal || "your CSE goal"} and benchmark its response latency.`,
    },
  ];

  const gapBullets =
    topGaps.length > 0
      ? topGaps.map((g) => `- **${g.skill} (${g.priority}):** ${g.reason}`).join("\n")
      : "- **Core Architecture:** Strengthen end-to-end system thinking across backend, database, and UI.";

  const stepChecklist = roadmapList
    .map((r, i) => `${i + 1}. **${r.phase} — ${r.focus}:** ${r.action}`)
    .join("\n");

  const structuredReply = [
    `### 🎯 Career Strategy for ${name}`,
    `For your question on **"${message}"**, the most effective path toward **${goal || "Software Engineering"}** is building deep conceptual clarity step by step rather than rushing through disconnected tutorials.`,
    `### 🔍 Priority Focus Areas\n${gapBullets}`,
    `### 🪜 Step-by-Step Action Plan\n${stepChecklist}`,
    `> 💡 **Pro-Tip:** Focus on *why* each tool or architecture decision fits your problem before jumping into code.`,
  ].join("\n\n");

  return {
    careerDirection: `${name}, based on your current technical baseline and CSE career focus (${goal || "Computer Science Specialization"}), prioritize mastering core architectural fundamentals and modern tooling across ${(userProfile.learnSkills || []).slice(0, 3).join(", ") || gaps.map((g) => g.skill).slice(0, 2).join(", ")}.`,
    skillGapAnalysis: gaps,
    learningRoadmap: roadmapList,
    suggestedProjects: [
      `Build a high-performance system applying ${gaps[0]?.skill || "core principles"} with real-time benchmarking`,
      "Design an event-driven microservice or asynchronous pipeline featuring structured error handling and observability",
      "Author a technical deep-dive writeup detailing your architectural trade-offs, scalability bottlenecks, and solutions",
    ],
    recommendedSkills: gaps.map((g) => g.skill).slice(0, 6),
    prioritySteps: topGaps.map((g, i) => ({
      step: `Master ${g.skill}`,
      timeframe: i === 0 ? "Next 2 weeks" : i === 1 ? "Weeks 3-5" : "Month 2",
      why: g.reason,
    })),
    mentorSuggestions,
    reply: structuredReply,
    retrievedSources: ragChunks.map((c) => c.source),
  };
};

const MARKER_TAGS = ["[reply]", "[/reply]", "[insights]", "[/insights]"];

const isPartialMarkerTail = (tail = "") => {
  if (!tail || tail.length > 12) return false;
  const lower = tail.toLowerCase();
  return MARKER_TAGS.some((tag) => tag.startsWith(lower));
};

const stripBoundaryMarkers = (text = "") =>
  String(text || "")
    .replace(/```(?:json|markdown)?\s*\[(?:\/)?(?:REPLY|INSIGHTS)\]/gi, "")
    .replace(/\[(?:\/)?(?:REPLY|INSIGHTS)\]/gi, "");

const extractInsightsFromRaw = (rawText = "") => {
  const str = String(rawText || "");
  if (!str.trim()) return {};

  const insightsBlockMatch = str.match(/\[INSIGHTS\]([\s\S]*?)(?:\[\/INSIGHTS\]|$)/i);
  if (insightsBlockMatch?.[1]) {
    try {
      return parseJsonFromModel(insightsBlockMatch[1]);
    } catch {
      // continue to fallback JSON scan
    }
  }

  const jsonKeyMatch = str.match(/\{\s*"careerDirection"\s*:[\s\S]*\}/);
  if (jsonKeyMatch?.[0]) {
    try {
      return parseJsonFromModel(jsonKeyMatch[0]);
    } catch {
      // ignore invalid partial json
    }
  }

  try {
    return parseJsonFromModel(str);
  } catch {
    return {};
  }
};

const formatInsightsAsMarkdown = (insights = {}) => {
  const sections = [];
  if (insights.careerDirection) {
    sections.push(`### 🎯 Career Strategy\n${insights.careerDirection}`);
  }
  if (Array.isArray(insights.skillGapAnalysis) && insights.skillGapAnalysis.length > 0) {
    const gapLines = insights.skillGapAnalysis
      .slice(0, 5)
      .map(
        (g) =>
          `- **${g.skill}** (${String(g.priority || "high").toUpperCase()} priority): ${g.reason || g.whyImportant || ""}`
      )
      .join("\n");
    sections.push(`### 🔍 Key Skill Gaps to Focus On\n${gapLines}`);
  }
  if (Array.isArray(insights.learningRoadmap) && insights.learningRoadmap.length > 0) {
    const roadmapLines = insights.learningRoadmap
      .map(
        (step, idx) =>
          `${idx + 1}. **${step.phase || `Step ${idx + 1}`}${step.focus ? ` — ${step.focus}` : ""}:** ${step.action || step.whyNow || ""}`
      )
      .join("\n");
    sections.push(`### 🪜 Step-by-Step Roadmap\n${roadmapLines}`);
  }
  if (Array.isArray(insights.prioritySteps) && insights.prioritySteps.length > 0) {
    const stepLines = insights.prioritySteps
      .map(
        (p) =>
          `- [ ] **${p.step}**${p.timeframe ? ` *(${p.timeframe})*` : ""}: ${p.why || ""}`
      )
      .join("\n");
    sections.push(`### 🚀 Immediate Action Plan\n${stepLines}`);
  }
  if (Array.isArray(insights.suggestedProjects) && insights.suggestedProjects.length > 0) {
    const projLines = insights.suggestedProjects
      .slice(0, 3)
      .map((proj, idx) => `${idx + 1}. ${typeof proj === "object" ? proj.suggestion || proj.area || "" : proj}`)
      .filter(Boolean)
      .join("\n");
    if (projLines) {
      sections.push(`### 💡 Recommended Practice Projects\n${projLines}`);
    }
  }
  return sections.join("\n\n").trim();
};

const sanitizeAdvisorReply = (rawReply = "", fallbackInsights = null) => {
  let cleaned = String(rawReply || "");

  // Remove fences directly wrapping markers or insights JSON
  cleaned = cleaned.replace(/```(?:json|markdown)?\s*(?=\[\/?(?:REPLY|INSIGHTS)\])/gi, "");
  // Remove any [INSIGHTS]...[/INSIGHTS] section completely
  cleaned = cleaned.replace(/\[INSIGHTS\][\s\S]*?(?:\[\/INSIGHTS\]|$)/gi, "");
  // Remove leading/trailing [REPLY] and [/REPLY] markers (including fenced wrappers)
  cleaned = stripBoundaryMarkers(cleaned);
  // Strip any leaked raw careerDirection JSON object or fenced JSON block
  cleaned = cleaned.replace(/```(?:json)?\s*\{\s*"careerDirection"[\s\S]*?(?:```|$)/gi, "");
  cleaned = cleaned.replace(/\{\s*"careerDirection"\s*:[\s\S]*$/g, "");
  // Clean up dangling trailing fence left before stripped block
  cleaned = cleaned.replace(/\n```(?:json)?\s*$/gi, "");
  cleaned = cleaned.trim();

  if (!cleaned && fallbackInsights && Object.keys(fallbackInsights).length > 0) {
    cleaned = formatInsightsAsMarkdown(fallbackInsights);
  }

  return cleaned;
};

const isCodeOrDebugRequest = (message = "") => {
  const text = String(message || "").toLowerCase();
  if (!text.trim()) return false;
  if (text.includes("```")) return true;
  return /\b(debug|fix (?:this |my )?code|write (?:a |the |some )?code|code example|code snippet|sample code|implement(?:ation)? in|program in|syntax|stack ?trace|compile error|runtime error|segfault|leet ?code solution|coding solution|runnable code)\b/i.test(
    text
  );
};

/**
 * Stateful lookahead stream parser for [REPLY] ... [/REPLY] [INSIGHTS] ... [/INSIGHTS].
 * Prevents split marker chunks (e.g. "[", "/REPLY]", "[INSIGHTS]") or missing [REPLY] tags
 * from ever leaking JSON or markers into the streamed chat reply.
 */
const createAdvisorStreamParser = (onReplyToken) => {
  let rawAll = "";
  let pending = "";
  let started = false;
  let inInsights = false;
  let replyBuf = "";
  let insightsBuf = "";

  const emitSafe = (chunkText) => {
    if (!chunkText) return;
    replyBuf += chunkText;
    onReplyToken?.(chunkText);
  };

  const drainPending = (isEnd = false) => {
    if (inInsights) {
      if (pending) {
        insightsBuf += pending;
        pending = "";
      }
      return;
    }

    // Strip leading [REPLY] or stray whitespace before [REPLY]
    if (!started) {
      const trimmedStart = pending.trimStart();
      if (/^\[REPLY\]/i.test(trimmedStart)) {
        pending = trimmedStart.replace(/^\[REPLY\]\s*/i, "");
        started = true;
      } else if (!isEnd && trimmedStart.length < 9 && isPartialMarkerTail(trimmedStart)) {
        return;
      } else if (trimmedStart.length > 0) {
        started = true;
      }
    }

    // Remove accidental inline [REPLY] markers if re-emitted
    pending = pending.replace(/\[REPLY\]/gi, "");

    const endOrInsightsMatch = pending.match(/\[\/REPLY\]|\[INSIGHTS\]/i);
    if (endOrInsightsMatch) {
      const idx = endOrInsightsMatch.index;
      const before = pending.slice(0, idx).replace(/\s+$/g, (ws) => (ws.includes("\n") ? "\n" : ""));
      if (before) emitSafe(before);

      const afterTag = pending
        .slice(idx + endOrInsightsMatch[0].length)
        .replace(/^\s*\[INSIGHTS\]/i, "");
      insightsBuf += afterTag;
      pending = "";
      inInsights = true;
      return;
    }

    if (isEnd) {
      const tail = stripBoundaryMarkers(pending);
      if (tail) emitSafe(tail);
      pending = "";
      return;
    }

    const lastBracket = pending.lastIndexOf("[");
    if (lastBracket !== -1) {
      const tail = pending.slice(lastBracket);
      if (isPartialMarkerTail(tail)) {
        const safePrefix = pending.slice(0, lastBracket);
        if (safePrefix) emitSafe(safePrefix);
        pending = tail;
        return;
      }
    }

    emitSafe(pending);
    pending = "";
  };

  return {
    push: (chunk) => {
      if (!chunk) return;
      rawAll += chunk;
      if (inInsights) {
        insightsBuf += chunk;
        return;
      }
      pending += chunk;
      drainPending(false);
    },
    finalize: () => {
      drainPending(true);
      const parsedInsights = extractInsightsFromRaw(insightsBuf || rawAll);
      const cleanReply = sanitizeAdvisorReply(replyBuf, parsedInsights);
      return {
        rawAll,
        reply: cleanReply,
        rawReply: replyBuf,
        insightsRaw: insightsBuf,
        insights: parsedInsights,
      };
    },
  };
};

const parseJsonFromModel = (text) => {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```json\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : trimmed;
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(raw.slice(start, end + 1));
    }
    throw new Error("Model returned invalid JSON format");
  }
};

const getSafeGeminiModelName = () => {
  const envModel = process.env.GEMINI_MODEL;
  if (!envModel || envModel.includes("1.5") || envModel.includes("8b")) {
    return "gemini-2.5-flash";
  }
  return envModel;
};

const raceTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);

const invokeLLM = async (systemPrompt, userPrompt) => {
  // 1. Primary: Google Gemini with fast 12s timeout + no hidden thinking delay on 2.5
  if (process.env.GOOGLE_API_KEY) {
    try {
      const { GoogleGenerativeAI } = require("@google/generative-ai");
      const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY);
      const modelName = getSafeGeminiModelName();
      const baseCfg = { responseMimeType: "application/json", temperature: 0.25 };
      const cfgAttempts = modelName.includes("2.5")
        ? [{ ...baseCfg, thinkingConfig: { thinkingBudget: 0 } }, baseCfg]
        : [baseCfg];

      const fullPrompt = `${systemPrompt}\n\n---\n${userPrompt}`;
      for (const cfg of cfgAttempts) {
        try {
          const geminiModel = genAI.getGenerativeModel({ model: modelName, generationConfig: cfg });
          const result = await raceTimeout(geminiModel.generateContent(fullPrompt), 12000, "Gemini");
          const text = result?.response?.text();
          if (text) {
            return {
              content: text,
              mode: `gemini (${modelName})+rag`,
            };
          }
        } catch (innerErr) {
          if (String(innerErr?.message || "").toLowerCase().includes("thinking")) {
            continue;
          }
          throw innerErr;
        }
      }
    } catch (err) {
      console.warn("[AI Advisor] Gemini invocation failed, trying Groq fallback:", err.message);
    }
  }

  // 2. Fast Fallback: Groq LLM
  if (process.env.GROQ_API_KEY) {
    try {
      const groqModel = new ChatGroq({
        model: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
        temperature: 0.25,
        apiKey: process.env.GROQ_API_KEY,
      });
      const completion = await raceTimeout(
        groqModel.invoke([
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ]),
        12000,
        "Groq"
      );
      return {
        content: completion.content,
        mode: "groq+rag",
      };
    } catch (err) {
      console.warn("[AI Advisor] Groq invocation failed:", err.message);
    }
  }

  return null;
};

const generateAdvisorResponse = async ({
  userProfile,
  goal,
  message,
  memoryContext,
  mentorSuggestions,
}) => {
  let ragResult;
  try {
    ragResult = await retrieveRelevantDocuments({
      goal,
      message,
      teachSkills: userProfile.teachSkills || [],
      learnSkills: userProfile.learnSkills || [],
    });
  } catch {
    ragResult = keywordFallbackRetrieve({
      goal,
      teachSkills: userProfile.teachSkills || [],
      learnSkills: userProfile.learnSkills || [],
    });
  }

  const ragContext = ragResult.chunks
    .map((c, i) => `[Doc ${i + 1}: ${c.source} | Category: ${c.category || "General"}]\n${c.content.slice(0, 1000)}`)
    .join("\n\n");

  const wantsCode = isCodeOrDebugRequest(message);

  const systemPrompt = `You are the Principal AI Computer Science & Engineering (CSE) Advisor & Technical Mentor inside the "Collaborative Skill Engine" platform.
You possess authoritative mastery across ALL academic and industry domains of Computer Science & Engineering, including:
1. Software Engineering, Clean Architecture, Design Patterns (GoF), SOLID principles, Microservices, and Distributed Systems.
2. Data Structures, Algorithms & Competitive Programming (Asymptotic Analysis, Dynamic Programming, Graph Theory, Trees, Greedy, LeetCode/Codeforces strategies).
3. Backend & Cloud Infrastructure (Node.js/Express, Python/FastAPI/Django, Go, Java Spring Boot, PostgreSQL, MongoDB, Redis, Kafka, Docker, Kubernetes, AWS/GCP).
4. Frontend Engineering (React 19, TypeScript, Next.js, Web Vitals, Rendering Performance, State Management).
5. Artificial Intelligence, Machine Learning & Deep Learning (PyTorch, TensorFlow, CNNs, Transformers, LLMs, RAG, Fine-tuning, MLOps).
6. Cybersecurity & Ethical Hacking (OWASP Top 10, Network Security, Cryptography, Penetration Testing, Zero Trust, Incident Response).
7. Computer Systems, Operating Systems & Embedded Systems/IoT (Concurrency, Memory Management, Linux Internals, C/C++, Rust, RTOS, ESP32, MQTT).
8. Database Systems (RDBMS ACID, Indexing B-Trees/LSM, NoSQL, Sharding, Vector Databases).
9. Mobile Development (Flutter, React Native, Native Kotlin/Swift, Offline-First Sync).
10. Blockchain & Web3 (Solidity, EVM, Smart Contracts Security, DeFi).

STRICT OPERATIONAL RULES:
- Provide clear, structured, actionable, and accurate mentorship tailored to the user's name, verified skills, proficiency level, education, and target goal.
- Natural Language Adaptation: If the user communicates in Bengali (বাংলা), formulate your conversational "reply" in natural, polished Bengali while preserving standard English technical terms (e.g., "Dynamic Programming", "Cache Invalidation", "B-Tree Indexing", "Microservices"). If the user asks in English, reply in English.
${wantsCode
  ? `- Code & Debugging Request Detected: First explain the root cause or approach step-by-step in clear human language, then provide ONE clean, commented, runnable code snippet inside standard Markdown fences (e.g. \`\`\`python, \`\`\`cpp, or \`\`\`javascript).`
  : `- Explanation & Step-by-Step Focus (NO UNREQUESTED CODE): The user did NOT ask for code. DO NOT include programming code blocks (\`\`\`), syntax dumps, or raw JSON inside the "reply" field. Focus entirely on clear intuition, practical explanation, trade-offs, and concrete step-by-step action guidance.`}

VISUAL & AESTHETIC PRESENTATION RULES FOR THE "reply" FIELD:
- Format the "reply" string with crisp, clean Markdown so it reads effortlessly:
  1. Start with a welcoming headline like \`### 🎯 Clear Overview\` or \`### 🧠 Core Concept\`.
  2. Break concepts into short bullet points with bold lead-ins (\`- **Why it matters:** ...\`).
  3. Present a clear **Step-by-Step Plan** using numbered steps (\`1. **Step 1 — ...:** ...\`, \`2. **Step 2 — ...:** ...\`).
  4. Use Markdown comparison tables when comparing tools, paths, or trade-offs.
  5. Use \`> 💡 **Pro-Tip:** ...\` and \`> ⚠️ **Watch Out:** ...\` callout boxes for practical guidance.
  6. Never include \`[REPLY]\`, \`[/REPLY]\`, \`[INSIGHTS]\`, \`[/INSIGHTS]\`, or raw JSON objects inside the "reply" text.

- Output ONLY valid JSON strictly adhering to the schema below without any Markdown fences or extra commentary outside the JSON:
{
  "careerDirection": "string (1-2 sentences on specific trajectory and strategy)",
  "skillGapAnalysis": [
    { "skill": "string", "priority": "high|medium|low", "reason": "string (concrete industry rationale)" }
  ],
  "learningRoadmap": [
    { "phase": "string", "focus": "string", "action": "string (specific actionable curriculum/task)" }
  ],
  "suggestedProjects": ["string (concrete production-grade project idea with tech stack)"],
  "recommendedSkills": ["string"],
  "prioritySteps": [
    { "step": "string", "timeframe": "string", "why": "string" }
  ],
  "mentorSuggestions": [
    { "fullName": "string", "email": "string", "reason": "string", "matchPercentage": number }
  ],
  "reply": "string (direct, deeply helpful conversational answer to the user's message)"
}`;

  const userPrompt = `USER PROFILE:
${JSON.stringify(
  {
    fullName: userProfile.fullName,
    email: userProfile.email,
    teachSkills: userProfile.teachSkills,
    learnSkills: userProfile.learnSkills,
    teachLevel: userProfile.teachLevel,
    learnLevel: userProfile.learnLevel,
    education: userProfile.education,
    headline: userProfile.headline,
    bio: userProfile.bio,
    connectionsCount: (userProfile.connections || []).length,
  },
  null,
  2
)}

GOAL: ${goal || "General Computer Science & Engineering Excellence"}
USER MESSAGE: ${message}

MEMORY:
- Platform Chat Summary: ${memoryContext.platformChatSummary || "None"}
- Advisor History Summary: ${memoryContext.advisorChatSummary || "None"}
- Recent Goals: ${(memoryContext.recentGoals || []).join(", ") || "None"}

AVAILABLE PLATFORM MENTORS:
${JSON.stringify(mentorSuggestions.slice(0, 5), null, 2)}

DOMAIN KNOWLEDGE BASE (RAG RETRIEVAL):
${ragContext || "No domain knowledge retrieved."}`;

  try {
    const llmResult = await invokeLLM(systemPrompt, userPrompt);
    if (!llmResult) {
      throw new Error("No active LLM provider available");
    }

    const parsed = parseJsonFromModel(
      typeof llmResult.content === "string"
        ? llmResult.content
        : JSON.stringify(llmResult.content)
    );

    return {
      ...parsed,
      reply: sanitizeAdvisorReply(parsed.reply || "", parsed),
      mentorSuggestions:
        parsed.mentorSuggestions?.length > 0
          ? parsed.mentorSuggestions
          : mentorSuggestions,
      retrievedSources: ragResult.chunks.map((c) => c.source),
      mode: llmResult.mode,
    };
  } catch (llmError) {
    console.warn("[AI Advisor] LLM invocation failed, using domain fallback:", llmError.message);
    const fallback = buildStructuredFallback({
      userProfile,
      goal,
      message,
      ragChunks: ragResult.chunks,
      mentorSuggestions,
      memoryContext,
    });
    return { ...fallback, mode: "fallback+rag", llmError: llmError.message };
  }
};

const streamAdvisorResponse = async ({
  userProfile,
  goal,
  message,
  memoryContext,
  mentorSuggestions,
  onToken,
}) => {
  let ragResult;
  try {
    ragResult = await retrieveRelevantDocuments({
      goal,
      message,
      teachSkills: userProfile.teachSkills || [],
      learnSkills: userProfile.learnSkills || [],
      limit: 3,
    });
  } catch (err) {
    ragResult = { chunks: [], retrievedText: "" };
  }

  const ragContext = ragResult.chunks
    .map((c) => `--- SOURCE: ${c.source} ---\n${c.text}`)
    .join("\n\n");

  const wantsCode = isCodeOrDebugRequest(message);

  const prompt = `You are the Principal AI Computer Science & Engineering (CSE) Advisor & Technical Mentor inside the "Collaborative Skill Engine" platform.

STRICT FORMAT CONTRACT:
1. Begin IMMEDIATELY with [REPLY] on its own line.
2. Write ONLY clean, human-readable Markdown inside [REPLY] ... [/REPLY]. NEVER write JSON objects, insight keys (like "careerDirection"), or tags inside your reply.
3. End your conversational answer with [/REPLY] on its own line, and THEN write [INSIGHTS] followed by valid JSON and [/INSIGHTS].

CONTENT & STYLE RULES FOR [REPLY]:
- If the user writes in Bengali (বাংলা), write in natural, polished Bengali while keeping standard English technical terms. If in English, reply in English.
${wantsCode
  ? `- Code / Debugging Request: First explain the reasoning or root cause clearly step-by-step, then provide ONE clean, commented, runnable code snippet inside a Markdown fence (e.g. \`\`\`python, \`\`\`javascript, or \`\`\`cpp).`
  : `- Explanation & Steps Only (NO CODE BLOCKS): Do NOT output code snippets, code fences (\`\`\`), or raw JSON inside [REPLY]. Give clear conceptual explanations, practical rationale, and concrete step-by-step action guidance.`}
- Make the response visually clean and scannable:
  1. Start with a crisp header like \`### 🎯 Overview\` or \`### 🧠 Core Explanation\`.
  2. Use concise bullets with **bold lead-ins** (e.g. \`- **Why it matters:** ...\`).
  3. Present actionable guidance as clear numbered steps (\`1. **Step 1 — ...:** ...\`, \`2. **Step 2 — ...:** ...\`).
  4. Use a Markdown table when comparing options/technologies.
  5. Add a helpful callout using \`> 💡 **Pro-Tip:** ...\` or \`> ⚠️ **Watch Out:** ...\` when useful, and close with a short 2–3 item checklist (\`- [ ] ...\`).

TEMPLATE TO FOLLOW EXACTLY:
[REPLY]
(Your clean Markdown explanation and step-by-step guide here)
[/REPLY]
[INSIGHTS]
{
  "careerDirection": "string (1-2 sentences on specific trajectory and strategy)",
  "skillGapAnalysis": [
    { "skill": "string", "priority": "high|medium|low", "reason": "string (concrete industry rationale)" }
  ],
  "learningRoadmap": [
    { "phase": "string", "focus": "string", "action": "string (specific actionable curriculum/task)" }
  ],
  "suggestedProjects": ["string (concrete production-grade project idea with tech stack)"],
  "recommendedSkills": ["string"],
  "prioritySteps": [
    { "step": "string", "timeframe": "string", "why": "string" }
  ]
}
[/INSIGHTS]

USER CONTEXT:
- Name: ${userProfile.fullName || "Engineer"}
- Target Goal: ${goal || "Software Engineering"}
- Teach Skills: ${(userProfile.teachSkills || []).join(", ") || "None"}
- Learn Skills: ${(userProfile.learnSkills || []).join(", ") || "None"}
- Platform Chat Summary: ${memoryContext?.platformChatSummary || "None"}

AVAILABLE PLATFORM MENTORS (recommend relevant ones by name & skills in [REPLY] when helpful or requested):
${mentorSuggestions && mentorSuggestions.length > 0 ? JSON.stringify(mentorSuggestions.slice(0, 5).map((m) => ({ fullName: m.fullName, teachSkills: m.teachSkills, teachLevel: m.teachLevel, matchPercentage: m.matchPercentage, reason: m.reason })), null, 2) : "No mentors available."}

DOMAIN KNOWLEDGE BASE:
${ragContext || "No domain knowledge retrieved."}

USER MESSAGE:
"${message}"`;

  let streamSuccess = false;
  let streamMode = "gemini-stream+rag";
  let parser = createAdvisorStreamParser(onToken);

  if (process.env.GOOGLE_API_KEY) {
    try {
      const { GoogleGenerativeAI } = require("@google/generative-ai");
      const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY);
      const modelName = getSafeGeminiModelName();
      const baseCfg = { temperature: 0.25 };
      const cfgAttempts = modelName.includes("2.5")
        ? [{ ...baseCfg, thinkingConfig: { thinkingBudget: 0 } }, baseCfg]
        : [baseCfg];

      for (const cfg of cfgAttempts) {
        parser = createAdvisorStreamParser(onToken);
        try {
          const geminiModel = genAI.getGenerativeModel({ model: modelName, generationConfig: cfg });
          const responseStream = await raceTimeout(
            geminiModel.generateContentStream(prompt),
            8000,
            "Gemini stream start"
          );
          for await (const chunk of responseStream.stream) {
            parser.push(chunk.text());
          }
          const checked = parser.finalize();
          if (checked.reply.trim() || Object.keys(checked.insights).length > 0) {
            streamSuccess = true;
            break;
          }
        } catch (innerErr) {
          if (!parser.finalize().rawReply && String(innerErr?.message || "").toLowerCase().includes("thinking")) {
            continue;
          }
          throw innerErr;
        }
      }
    } catch (err) {
      console.warn("[AI Advisor Stream] Gemini streaming failed, trying Groq stream:", err.message);
    }
  }

  // Ultra-fast Groq streaming fallback (~300ms TTFT) if Gemini fails, throttles, or times out
  if (!streamSuccess && process.env.GROQ_API_KEY) {
    try {
      parser = createAdvisorStreamParser(onToken);
      const groqModel = new ChatGroq({
        model: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
        temperature: 0.25,
        apiKey: process.env.GROQ_API_KEY,
      });
      const stream = await groqModel.stream([{ role: "user", content: prompt }]);
      for await (const chunk of stream) {
        const text = typeof chunk?.content === "string" ? chunk.content : "";
        parser.push(text);
      }
      const checked = parser.finalize();
      if (checked.reply.trim() || Object.keys(checked.insights).length > 0) {
        streamSuccess = true;
        streamMode = "groq-stream+rag";
      }
    } catch (groqErr) {
      console.warn("[AI Advisor Stream] Groq streaming failed:", groqErr.message);
    }
  }

  const parsedStream = streamSuccess ? parser.finalize() : { reply: "", insights: {} };
  const parsedInsights = parsedStream.insights || {};
  let fullReply = parsedStream.reply || "";

  // If LLM emitted only [INSIGHTS] without prose before [/REPLY], synthesize formatted reply from insights
  if (streamSuccess && !fullReply.trim() && Object.keys(parsedInsights).length > 0) {
    fullReply = formatInsightsAsMarkdown(parsedInsights);
    for (const w of fullReply.split(" ")) {
      onToken?.(w + " ");
    }
  }

  if (!streamSuccess || !fullReply.trim()) {
    const fallback = buildStructuredFallback({
      userProfile,
      goal,
      message,
      ragChunks: ragResult.chunks,
      mentorSuggestions,
      memoryContext,
    });
    const words = (fallback.reply || "").split(" ");
    for (const w of words) {
      onToken?.(w + " ");
    }
    return {
      ...fallback,
      mentorSuggestions,
      retrievedSources: ragResult.chunks.map((c) => c.source),
      mode: "fallback",
    };
  }

  const gaps = inferSkillGaps(userProfile, goal, message);
  return {
    reply: fullReply.trim(),
    careerDirection: parsedInsights.careerDirection || `Target direction for ${goal || "Engineering"}`,
    skillGapAnalysis: parsedInsights.skillGapAnalysis?.length > 0 ? parsedInsights.skillGapAnalysis : gaps,
    learningRoadmap: parsedInsights.learningRoadmap?.length > 0 ? parsedInsights.learningRoadmap : [
      { phase: "Phase 1: Foundations", focus: "Core CS & Language Internals", action: "Build foundational project" },
      { phase: "Phase 2: Advanced Scalability", focus: "System Design & Cloud Architecture", action: "Deploy containerized services" }
    ],
    suggestedProjects: parsedInsights.suggestedProjects || [`Production-ready ${goal || "CSE"} project`],
    recommendedSkills: parsedInsights.recommendedSkills || gaps.map(g => g.skill),
    prioritySteps: parsedInsights.prioritySteps || gaps.slice(0, 3).map((g, i) => ({
      step: `Master ${g.skill}`,
      timeframe: `Week ${i + 1}`,
      why: g.reason
    })),
    mentorSuggestions,
    retrievedSources: ragResult.chunks.map((c) => c.source),
    mode: streamMode,
  };
};

const generateMockInterviewPrompt = ({ userProfile, role, level, action, interviewHistory, candidateAnswer }) => {
  const historyText = (interviewHistory || [])
    .map((h) => `${h.role === "interviewer" ? "INTERVIEWER" : "CANDIDATE"}: ${h.text || h.message || h.content}`)
    .join("\n\n");

  return `You are a Principal Engineering Director & Lead Technical Interviewer at a top-tier tech company (Google/Meta level) conducting a live 1-on-1 technical interview.

CANDIDATE DETAILS:
- Name: ${userProfile.fullName || "Candidate"}
- Target Role: ${role}
- Experience Level: ${level} (Junior: 0-2 yrs, Mid-Level: 2-5 yrs, Senior: 5+ yrs)
- Candidate Background & Teach Skills: ${(userProfile.teachSkills || []).join(", ") || "General CSE"}
- Candidate Learn Skills: ${(userProfile.learnSkills || []).join(", ") || "Advanced Systems"}

INTERVIEW HISTORY SO FAR:
${historyText || "No previous turns. This is the start of the interview."}

LATEST CANDIDATE INPUT:
${candidateAnswer || (action === "start" ? "Candidate just initiated the interview session." : "No input provided.")}

CURRENT ACTION REQUESTED: "${action}" (Options: "start" | "answer" | "conclude")

INSTRUCTIONS FOR ACTION "${action}":
${
  action === "start"
    ? `1. Greet the candidate professionally and warm them up (1 short sentence).
2. State the target role (${role} - ${level}) and outline that you will cover progressive technical rounds (Language Internals, Concurrency/Scale, Database/Storage Architecture, High-Scale System Design).
3. Immediately ask Question 1: A deep, realistic scenario-based question tailored to ${role} at ${level} level. Ask only ONE question.`
    : action === "answer"
    ? `1. Briefly evaluate the candidate's answer with precise technical critique (point out what was accurate, and what was missing or shallow).
2. If the answer had edge cases missing, ask a sharp follow-up probe. If the answer was thorough, transition smoothly and ask the NEXT technical round question.
3. Keep the conversation engaging, challenging, and strictly ONE question at a time.`
    : `The interview is concluded. Provide an official, rigorous "Technical Interview Scorecard" formatted with:
- **Overall Rating**: [Score out of 10, e.g. 8.2/10]
- **Hiring Recommendation**: [Strong Hire / Hire / Leaning Hire / Needs Growth]
- **Skill Breakdown**:
  * Core Language & Internals: [Score/10]
  * Concurrency & Scalability: [Score/10]
  * Database & Architectural Design: [Score/10]
  * Communication & Problem Solving: [Score/10]
- **Key Strengths (শক্তিশালী দিক)**: 3-4 specific technical strengths shown during the interview.
- **Critical Growth Areas (উন্নতির জায়গা)**: Concrete gaps, missing trade-offs, or unhandled failure modes.
- **Model Answers**: A concise bulleted architectural summary of how a Senior Staff Engineer would ideally answer the questions asked.`
}

LANGUAGE & TONE:
- If candidate communicates in Bengali, formulate your conversational explanation in natural professional Bengali while keeping all technical terms in English (e.g. "Event Loop", "Garbage Collection", "Mutex", "Connection Pooling", "Cache stampede", "Optimistic Concurrency"). If in English, reply in English.
- Be encouraging, highly competent, and direct.`;
};

const streamInterviewTurn = async ({
  userProfile,
  role = "Backend Engineer",
  level = "Mid-Level",
  action = "start",
  interviewHistory = [],
  candidateAnswer = "",
  onToken,
}) => {
  const prompt = generateMockInterviewPrompt({
    userProfile,
    role,
    level,
    action,
    interviewHistory,
    candidateAnswer,
  });

  let fullReply = "";
  if (process.env.GOOGLE_API_KEY) {
    try {
      const { GoogleGenerativeAI } = require("@google/generative-ai");
      const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY);
      const modelName = getSafeGeminiModelName();
      const baseCfg = { temperature: 0.35 };
      const cfgAttempts = modelName.includes("2.5")
        ? [{ ...baseCfg, thinkingConfig: { thinkingBudget: 0 } }, baseCfg]
        : [baseCfg];

      for (const cfg of cfgAttempts) {
        try {
          const geminiModel = genAI.getGenerativeModel({ model: modelName, generationConfig: cfg });
          const responseStream = await raceTimeout(
            geminiModel.generateContentStream(prompt),
            8000,
            "Mock interview Gemini stream"
          );
          for await (const chunk of responseStream.stream) {
            const text = chunk.text();
            if (text) {
              fullReply += text;
              onToken?.(text);
            }
          }
          if (fullReply.trim()) {
            return { success: true, reply: fullReply.trim() };
          }
        } catch (innerErr) {
          if (!fullReply && String(innerErr?.message || "").toLowerCase().includes("thinking")) {
            continue;
          }
          throw innerErr;
        }
      }
    } catch (err) {
      console.warn("[Mock Interview Stream] Gemini error, trying Groq stream:", err.message);
    }
  }

  if (!fullReply && process.env.GROQ_API_KEY) {
    try {
      const groqModel = new ChatGroq({
        model: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
        temperature: 0.35,
        apiKey: process.env.GROQ_API_KEY,
      });
      const stream = await groqModel.stream([{ role: "user", content: prompt }]);
      for await (const chunk of stream) {
        const text = typeof chunk?.content === "string" ? chunk.content : "";
        if (text) {
          fullReply += text;
          onToken?.(text);
        }
      }
      if (fullReply.trim()) {
        return { success: true, reply: fullReply.trim() };
      }
    } catch (groqErr) {
      console.warn("[Mock Interview Stream] Groq error:", groqErr.message);
    }
  }

  // Fallback
  const fallbackReply = action === "start"
    ? `Welcome ${userProfile.fullName || "Candidate"} to your ${role} (${level}) technical interview. Let's begin Round 1: How does asynchronous I/O and event-driven architecture work in high-concurrency systems?`
    : `Thank you for your answer. In production, we also need to guard against deadlocks and connection exhaustion. How would you handle connection pooling and exponential backoff under high load?`;

  const words = fallbackReply.split(" ");
  for (const w of words) {
    onToken?.(w + " ");
  }
  return { success: true, reply: fallbackReply };
};

module.exports = {
  generateAdvisorResponse,
  streamAdvisorResponse,
  streamInterviewTurn,
  inferSkillGaps,
  GOAL_SKILL_MAP,
  createAdvisorStreamParser,
  sanitizeAdvisorReply,
  extractInsightsFromRaw,
  formatInsightsAsMarkdown,
  isCodeOrDebugRequest,
};
