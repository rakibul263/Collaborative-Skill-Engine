const Fuse = require("fuse.js");
const { normalize } = require("../utils/skillNormalize");
const { retrieveHybridRecommendedMentors } = require("./hybridMentorRetrieval.service");

const extractSkillLabel = (s) =>
  typeof s === "object" && s !== null
    ? String(s.label || s.original || s.name || "").trim()
    : String(s || "").trim();

const levelWeight = (teachLevel = "") => {
  const lvl = String(teachLevel || "").toLowerCase();
  if (lvl.includes("lead") || lvl.includes("principal") || lvl.includes("senior")) return 0.18;
  if (lvl.includes("expert")) return 0.14;
  if (lvl.includes("intermediate") || lvl.includes("specialist")) return 0.08;
  return 0.02;
};

// Score how strongly a mentor teaches one specific skill (returns 0 if unrelated)
const scoreMentorForSkill = (mentor, targetSkill) => {
  const targetClean = extractSkillLabel(targetSkill);
  const targetNorm = normalize(targetClean);
  if (!targetNorm || targetNorm.length < 1) return { score: 0, matchedSkill: null };

  const teachSkills = (mentor.teachSkills || [])
    .map(extractSkillLabel)
    .filter(Boolean)
    .map((orig) => ({ original: orig, normalized: normalize(orig) }))
    .filter((t) => t.normalized);

  if (teachSkills.length === 0) return { score: 0, matchedSkill: null };

  // 1. Exact normalized skill match
  const exact = teachSkills.find((t) => t.normalized === targetNorm);
  if (exact) {
    return { score: 1.0, matchedSkill: exact.original };
  }

  // 2. Clean sub-token or compound phrase match (e.g. "Next.js" vs "Next.js 15 App Router")
  const subWords = targetClean
    .toLowerCase()
    .split(/[\s,/()&+-]+/)
    .map((w) => normalize(w))
    .filter((w) => w.length >= 2);

  for (const t of teachSkills) {
    if (
      (t.normalized.length >= 3 && targetNorm.includes(t.normalized)) ||
      (targetNorm.length >= 3 && t.normalized.includes(targetNorm))
    ) {
      return { score: 0.9, matchedSkill: t.original };
    }
    if (subWords.some((sw) => sw === t.normalized)) {
      return { score: 0.85, matchedSkill: t.original };
    }
  }

  // 3. Fuse.js typo-tolerant match (tight threshold so unrelated skills don't leak)
  if (targetNorm.length >= 3) {
    const fuse = new Fuse(
      teachSkills.map((t) => t.normalized),
      { includeScore: true, threshold: 0.32 }
    );
    const hits = fuse.search(targetNorm);
    if (hits.length > 0 && hits[0].score <= 0.32) {
      return {
        score: Math.max(0.68, 1 - hits[0].score),
        matchedSkill: teachSkills[hits[0].refIndex].original,
      };
    }
  }

  return { score: 0, matchedSkill: null };
};

const findMentorSuggestions = async ({
  usersCollection,
  ratingsCollection = null,
  currentUser,
  goal = "",
  message = "",
  targetSkills = [],
  limit = 3,
}) => {
  const rawEmail = String(currentUser?.email || "").trim();
  const lowerEmail = rawEmail.toLowerCase();
  const emailVariants = Array.from(new Set([rawEmail, lowerEmail].filter(Boolean)));

  const learnSkills = (currentUser?.learnSkills || [])
    .map(extractSkillLabel)
    .filter(Boolean);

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

  const filteredUsers = otherUsers.filter(
    (u) => String(u.email || "").toLowerCase().trim() !== lowerEmail
  );

  // Fetch ratings if available so higher-rated mentors win per-skill ties
  let ratingMap = new Map();
  if (ratingsCollection && filteredUsers.length > 0) {
    try {
      const mentorEmails = Array.from(
        new Set(
          filteredUsers.flatMap((u) => {
            const e = String(u.email || "").trim();
            return e ? [e, e.toLowerCase()] : [];
          })
        )
      );
      if (mentorEmails.length > 0) {
        const ratingSummary = await ratingsCollection
          .aggregate([
            { $match: { targetEmail: { $in: mentorEmails }, fraudStatus: { $ne: "QUARANTINED" } } },
            {
              $group: {
                _id: { $toLower: "$targetEmail" },
                averageRating: { $avg: "$rating" },
                totalRatings: { $sum: 1 },
              },
            },
          ])
          .toArray();
        ratingMap = new Map(
          ratingSummary
            .filter((r) => r._id)
            .map((r) => [
              String(r._id).toLowerCase(),
              {
                averageRating: Number((r.averageRating || 0).toFixed(1)),
                totalRatings: r.totalRatings || 0,
              },
            ])
        );
      }
    } catch {
      ratingMap = new Map();
    }
  }

  const candidateMentors = filteredUsers
    .map((u) => {
      const emailLower = String(u.email || "").toLowerCase().trim();
      const rating = ratingMap.get(emailLower) || { averageRating: 0, totalRatings: 0 };
      return {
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
        averageRating: rating.averageRating,
        totalRatings: rating.totalRatings,
      };
    })
    .filter((m) => m.teachSkills.length > 0);

  if (candidateMentors.length === 0) {
    return [];
  }

  // Clean list of AI-recommended / target skills to match
  const cleanTargetSkills = Array.from(
    new Set((targetSkills || []).map(extractSkillLabel).filter(Boolean))
  );

  // 1. Pick ONLY the single best mentor for each target skill (AI response skills or user learnSkills)
  const skillsToMatch =
    cleanTargetSkills.length > 0
      ? cleanTargetSkills
      : !String(message || "").trim()
      ? learnSkills
      : [];

  const chosenMap = new Map(); // key: lowerEmail -> { mentor, bestForSkills: Set, matchedSkills: [], bestScore }

  for (const skill of skillsToMatch) {
    let winner = null;
    let winnerRank = -1;
    let winnerSkillMatch = null;

    for (const mentor of candidateMentors) {
      const { score, matchedSkill } = scoreMentorForSkill(mentor, skill);
      if (score < 0.68) continue;

      const ratingBonus = Number(mentor.averageRating || 0) * 0.04;
      const totalRank = score + levelWeight(mentor.teachLevel) + ratingBonus;
      if (totalRank > winnerRank) {
        winnerRank = totalRank;
        winner = mentor;
        winnerSkillMatch = matchedSkill || skill;
      }
    }

    if (winner) {
      const key = String(winner.email || winner._id || "").toLowerCase();
      if (!chosenMap.has(key)) {
        chosenMap.set(key, {
          mentor: winner,
          bestForSkills: new Set(),
          matchedSkills: [],
          bestScore: winnerRank,
        });
      }
      const entry = chosenMap.get(key);
      entry.bestForSkills.add(winnerSkillMatch);
      entry.matchedSkills.push({
        learnSkill: skill,
        matchedWith: winnerSkillMatch,
      });
      if (winnerRank > entry.bestScore) entry.bestScore = winnerRank;
    }
  }

  const perSkillResults = Array.from(chosenMap.values())
    .sort((a, b) => {
      if (b.bestForSkills.size !== a.bestForSkills.size) {
        return b.bestForSkills.size - a.bestForSkills.size;
      }
      return b.bestScore - a.bestScore;
    })
    .slice(0, limit)
    .map((entry, idx) => {
      const bestSkillsArr = Array.from(entry.bestForSkills);
      return {
        _id: entry.mentor._id,
        fullName: entry.mentor.fullName,
        email: entry.mentor.email,
        profileImage: entry.mentor.profileImage,
        teachLevel: entry.mentor.teachLevel,
        teachSkills: entry.mentor.teachSkills,
        averageRating: entry.mentor.averageRating,
        totalRatings: entry.mentor.totalRatings,
        bestForSkills: bestSkillsArr,
        matchedSkills: entry.matchedSkills,
        matchPercentage: Math.max(75, Math.min(98, Math.round(96 - idx * 4))),
        reason: `Best mentor to learn ${bestSkillsArr.slice(0, 3).join(", ")}`,
      };
    });

  if (perSkillResults.length > 0) {
    return perSkillResults;
  }

  // 2. Strict Hybrid Retrieval fallback (ONLY returns mentors with real keyword/fuzzy overlap to query/targetSkills — never returns everyone)
  const hybridQuery = [cleanTargetSkills.join(" "), message, goal]
    .filter(Boolean)
    .join(" ")
    .trim();

  const strictHybrid = await retrieveHybridRecommendedMentors({
    mentors: candidateMentors,
    query: hybridQuery,
    userLearnSkills: cleanTargetSkills.length > 0 ? cleanTargetSkills : learnSkills,
    alpha: 0.65,
    limit,
    allowFallbackTop: false,
    strictOnly: true,
  });

  return strictHybrid.slice(0, limit).map((hm, idx) => {
    const matchedTokens = Array.isArray(hm.hybridMetrics?.matchedTokens)
      ? hm.hybridMetrics.matchedTokens
      : [];
    const bestSkillsArr =
      matchedTokens.length > 0
        ? hm.teachSkills.filter((sk) =>
            matchedTokens.some(
              (tok) =>
                sk.toLowerCase().includes(tok.toLowerCase()) ||
                tok.toLowerCase().includes(sk.toLowerCase())
            )
          )
        : [];
    const displaySkills =
      bestSkillsArr.length > 0 ? bestSkillsArr.slice(0, 3) : matchedTokens.slice(0, 3);

    return {
      _id: hm._id,
      fullName: hm.fullName,
      email: hm.email,
      profileImage: hm.profileImage,
      teachLevel: hm.teachLevel,
      teachSkills: hm.teachSkills,
      averageRating: hm.averageRating,
      totalRatings: hm.totalRatings,
      bestForSkills: displaySkills,
      matchedSkills: displaySkills.map((sk) => ({ learnSkill: sk, matchedWith: sk })),
      matchPercentage: Math.max(72, Math.min(96, 92 - idx * 5)),
      reason:
        displaySkills.length > 0
          ? `Best mentor to learn ${displaySkills.join(", ")}`
          : hm.hybridMetrics?.matchReason || "Matched on your target topic",
    };
  });
};

module.exports = { findMentorSuggestions };
