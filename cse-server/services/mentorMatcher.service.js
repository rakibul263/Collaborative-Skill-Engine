const Fuse = require("fuse.js");
const { normalize } = require("../utils/skillNormalize");
const { retrieveHybridRecommendedMentors } = require("./hybridMentorRetrieval.service");

const createFuse = (skills) =>
  new Fuse(skills, {
    includeScore: true,
    threshold: 0.4,
  });

const extractSkillLabel = (s) =>
  typeof s === "object" && s !== null
    ? String(s.label || s.original || s.name || "").trim()
    : String(s || "").trim();

const findMentorSuggestions = async ({
  usersCollection,
  currentUser,
  goal = "",
  message = "",
  limit = 5,
}) => {
  const rawEmail = String(currentUser?.email || "").trim();
  const lowerEmail = rawEmail.toLowerCase();
  const emailVariants = Array.from(new Set([rawEmail, lowerEmail].filter(Boolean)));

  const learnSkills = (currentUser?.learnSkills || [])
    .map(extractSkillLabel)
    .filter(Boolean)
    .map((s) => ({
      original: s,
      normalized: normalize(s),
    }));

  const otherUsers = await usersCollection
    .find(
      {
        ...(emailVariants.length > 0 ? { email: { $nin: emailVariants } } : {}),
        teachSkills: { $exists: true, $ne: [] },
        isDeactivated: { $ne: true },
      },
      {
        projection: {
          _id: 1,
          fullName: 1,
          name: 1,
          email: 1,
          profileImage: 1,
          photoURL: 1,
          bio: 1,
          about: 1,
          headline: 1,
          designation: 1,
          education: 1,
          teachLevel: 1,
          teachSkills: 1,
        },
      }
    )
    .limit(200)
    .toArray();

  const candidateMentors = otherUsers
    .filter((u) => String(u.email || "").toLowerCase().trim() !== lowerEmail)
    .map((u) => ({
      _id: u._id,
      fullName: u.fullName || u.name || "Expert Mentor",
      email: u.email,
      profileImage: u.profileImage || u.photoURL || null,
      bio: u.bio || u.about || "",
      headline: u.headline || u.designation || "",
      education: u.education || "",
      teachLevel: u.teachLevel || "Expert",
      teachSkills: Array.isArray(u.teachSkills)
        ? u.teachSkills.map(extractSkillLabel).filter(Boolean)
        : [],
    }))
    .filter((m) => m.teachSkills.length > 0);

  if (candidateMentors.length === 0) {
    return [];
  }

  // 1. Query-aware Hybrid Retrieval (uses message + goal, falling back to learnSkills or top mentors)
  const queryText = [message, goal].filter(Boolean).join(" ").trim();
  const hybridMatches = await retrieveHybridRecommendedMentors({
    mentors: candidateMentors,
    query: queryText,
    userLearnSkills: learnSkills.map((s) => s.original),
    alpha: 0.65,
    limit: Math.max(limit, 8),
    allowFallbackTop: true,
  });

  // 2. Profile LearnSkills + Fuse.js exact/fuzzy skill overlap
  const profileMatches = [];
  if (learnSkills.length > 0) {
    for (const user of candidateMentors) {
      const teachSkills = user.teachSkills.map((s) => ({
        original: s,
        normalized: normalize(s),
      }));

      const fuse = createFuse(teachSkills.map((s) => s.normalized));
      let matchCount = 0;
      const matchedSkills = [];

      for (const learn of learnSkills) {
        const exact = teachSkills.find((t) => t.normalized === learn.normalized);
        if (exact) {
          matchCount++;
          matchedSkills.push({
            learnSkill: learn.original,
            matchedWith: exact.original,
          });
          continue;
        }
        const matches = fuse.search(learn.normalized);
        if (matches.length > 0 && matches[0].score <= 0.4) {
          const matchedSkill = teachSkills[matches[0].refIndex];
          matchCount++;
          matchedSkills.push({
            learnSkill: learn.original,
            matchedWith: matchedSkill.original,
          });
        }
      }

      if (matchCount > 0) {
        profileMatches.push({
          ...user,
          matchCount,
          matchPercentage: Math.min(99, Math.max(65, Math.round((matchCount / learnSkills.length) * 100))),
          matchedSkills,
          reason: `Teaches ${matchedSkills.map((ms) => ms.matchedWith).slice(0, 3).join(", ")} (matches your learn skills)`,
        });
      }
    }
    profileMatches.sort((a, b) => b.matchCount - a.matchCount);
  }

  // 3. Merge hybrid query matches first, then profile matches, deduplicated by lowercase email
  const merged = [];
  const seen = new Set();

  const computeFitPercentage = ({ hybridMetrics, profileMatch, mentor, rankIndex }) => {
    const dense = Number(hybridMetrics?.denseScore || 0);
    const bm25 = Number(hybridMetrics?.bm25Score || 0);
    const hybrid = Number(hybridMetrics?.hybridScore || 0);
    const isGenericFallback = String(hybridMetrics?.matchReason || "").startsWith(
      "Top-rated active community"
    );
    const matchedTokenCount =
      !isGenericFallback && Array.isArray(hybridMetrics?.matchedTokens)
        ? hybridMetrics.matchedTokens.length
        : 0;
    const profileLearnCount = learnSkills.length;
    const profileHitCount = Number(profileMatch?.matchCount || 0);
    const skillBreadth = Array.isArray(mentor.teachSkills) ? mentor.teachSkills.length : 0;
    const lvl = String(mentor.teachLevel || "").toLowerCase();
    const levelBonus =
      lvl.includes("lead") || lvl.includes("senior") || lvl.includes("expert") ? 4 : 2;

    // Case A: Direct learnSkills or query technology overlap
    if (profileHitCount > 0 || matchedTokenCount > 0 || (!isGenericFallback && bm25 >= 25)) {
      const profileRatio =
        profileLearnCount > 0 ? Math.round((profileHitCount / profileLearnCount) * 100) : 0;
      const tokenScore = Math.min(96, 68 + matchedTokenCount * 8 + Math.round(bm25 * 0.18));
      const weighted = Math.round(
        Math.max(profileRatio, tokenScore) * 0.65 +
          Math.max(hybrid, dense) * 0.35 +
          Math.min(5, skillBreadth) +
          levelBonus -
          rankIndex * 3
      );
      return Math.max(70, Math.min(98, weighted));
    }

    // Case B: Conceptual / general community mentor match (still differentiated by semantic score, breadth & rank)
    const semanticBase = Math.round(
      52 + dense * 0.14 + hybrid * 0.1 + Math.min(6, skillBreadth) + levelBonus - rankIndex * 4
    );
    return Math.max(55, Math.min(86, semanticBase));
  };

  for (const hm of hybridMatches) {
    const key = String(hm.email || hm._id || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const pm = profileMatches.find((p) => String(p.email || "").toLowerCase() === key);
    const rankIndex = merged.length;
    const fitPercentage = computeFitPercentage({
      hybridMetrics: hm.hybridMetrics,
      profileMatch: pm,
      mentor: hm,
      rankIndex,
    });
    merged.push({
      _id: hm._id,
      fullName: hm.fullName,
      email: hm.email,
      profileImage: hm.profileImage,
      teachLevel: hm.teachLevel,
      teachSkills: hm.teachSkills,
      matchPercentage: fitPercentage,
      matchedSkills: pm?.matchedSkills || [],
      reason: hm.hybridMetrics?.matchedTokens?.length
        ? `${hm.hybridMetrics.matchReason} (${hm.hybridMetrics.matchedTokens.slice(0, 3).join(", ")})`
        : pm?.reason || hm.hybridMetrics?.matchReason || "Matched on complementary skill expertise",
    });
  }

  for (const pm of profileMatches) {
    const key = String(pm.email || pm._id || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const rankIndex = merged.length;
    merged.push({
      ...pm,
      matchPercentage: computeFitPercentage({
        hybridMetrics: null,
        profileMatch: pm,
        mentor: pm,
        rankIndex,
      }),
    });
  }

  return merged
    .sort((a, b) => (b.matchPercentage || 0) - (a.matchPercentage || 0))
    .slice(0, limit);
};

module.exports = { findMentorSuggestions };
