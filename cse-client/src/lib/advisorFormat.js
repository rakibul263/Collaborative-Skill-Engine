/**
 * Shared client-side helpers for keeping AI Advisor replies clean, structured,
 * and free of leaked stream tags ([REPLY], [INSIGHTS]) or raw insight JSON.
 */

export const formatInsightsAsMarkdown = (insights = {}) => {
  if (!insights || typeof insights !== "object") return "";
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

const tryParseLeakedInsights = (rawText = "") => {
  const str = String(rawText || "");
  const match = str.match(/\{\s*"careerDirection"\s*:[\s\S]*\}/);
  if (!match?.[0]) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
};

export const cleanAdvisorDisplayReply = (rawText = "", fallbackTurnData = null) => {
  const input = String(rawText || "");
  const leakedInsights = tryParseLeakedInsights(input);

  let cleaned = input
    .replace(/```(?:json|markdown)?\s*(?=\[\/?(?:REPLY|INSIGHTS)\])/gi, "")
    .replace(/\[INSIGHTS\][\s\S]*?(?:\[\/INSIGHTS\]|$)/gi, "")
    .replace(/\[\/?REPLY\]/gi, "")
    .replace(/\[\/?INSIGHTS\]/gi, "")
    .replace(/```(?:json)?\s*\{\s*"careerDirection"[\s\S]*?(?:```|$)/gi, "")
    .replace(/\{\s*"careerDirection"\s*:[\s\S]*$/g, "")
    .replace(/\n```(?:json)?\s*$/gi, "")
    .trim();

  if (!cleaned) {
    const sourceInsights = leakedInsights || fallbackTurnData;
    if (sourceInsights && (sourceInsights.careerDirection || sourceInsights.learningRoadmap?.length)) {
      cleaned = formatInsightsAsMarkdown(sourceInsights);
    }
  }

  return cleaned;
};
