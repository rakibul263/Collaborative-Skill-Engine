const {
  retrieveHybridRecommendedMentors,
} = require("../services/hybridMentorRetrieval.service");
const { findMentorSuggestions } = require("../services/mentorMatcher.service");

const SAMPLE_MENTORS = [
  {
    _id: "mentor-1",
    fullName: "Rahim Uddin",
    email: "rahim@example.com",
    headline: "Full Stack Engineer",
    bio: "Builds scalable MERN web applications",
    teachLevel: "Expert",
    teachSkills: ["React", "Node.js", "MongoDB"],
    averageRating: 4.8,
  },
  {
    _id: "mentor-2",
    fullName: "Karim Hasan",
    email: "karim@example.com",
    headline: "AI & ML Engineer",
    bio: "Computer vision and LLM deployment",
    teachLevel: "Lead",
    teachSkills: ["Python", "PyTorch", "FastAPI"],
    averageRating: 4.9,
  },
  {
    _id: "mentor-3",
    fullName: "Nadia Islam",
    email: "nadia@example.com",
    headline: "Cloud & DevOps Architect",
    bio: "Kubernetes clusters and CI/CD pipelines",
    teachLevel: "Senior",
    teachSkills: ["Docker", "Kubernetes", "AWS"],
    averageRating: 4.7,
  },
];

describe("AI & Hybrid Mentor Recommendation", () => {
  test("matches exact technology queries cleanly", async () => {
    const res = await retrieveHybridRecommendedMentors({
      mentors: SAMPLE_MENTORS,
      query: "react",
      alpha: 0.65,
      limit: 5,
    });
    expect(res.length).toBeGreaterThan(0);
    expect(res[0].fullName).toBe("Rahim Uddin");
    expect(res[0].hybridMetrics.hybridScore).toBeGreaterThan(60);
  });

  test("handles noisy typo queries via Fuse.js fuzzy tolerance", async () => {
    const reactTypo = await retrieveHybridRecommendedMentors({
      mentors: SAMPLE_MENTORS,
      query: "reakt",
      alpha: 0.65,
      limit: 5,
    });
    expect(reactTypo.length).toBeGreaterThan(0);
    expect(reactTypo[0].fullName).toBe("Rahim Uddin");

    const pythonTypo = await retrieveHybridRecommendedMentors({
      mentors: SAMPLE_MENTORS,
      query: "pythn",
      alpha: 0.65,
      limit: 5,
    });
    expect(pythonTypo.length).toBeGreaterThan(0);
    expect(pythonTypo[0].fullName).toBe("Karim Hasan");
  });

  test("handles conceptual domain queries like 'frontend developer'", async () => {
    const res = await retrieveHybridRecommendedMentors({
      mentors: SAMPLE_MENTORS,
      query: "frontend developer",
      alpha: 0.65,
      limit: 5,
    });
    expect(res.length).toBeGreaterThan(0);
    expect(res[0].fullName).toBe("Rahim Uddin");
  });

  test("falls back to userLearnSkills or top community mentors on generic prompts", async () => {
    const withLearnSkills = await retrieveHybridRecommendedMentors({
      mentors: SAMPLE_MENTORS,
      query: "suggest a mentor",
      userLearnSkills: ["Docker"],
      alpha: 0.65,
      limit: 5,
    });
    expect(withLearnSkills.length).toBeGreaterThan(0);
    expect(withLearnSkills[0].fullName).toBe("Nadia Islam");

    const withoutLearnSkills = await retrieveHybridRecommendedMentors({
      mentors: SAMPLE_MENTORS,
      query: "suggest a mentor",
      alpha: 0.65,
      limit: 5,
    });
    expect(withoutLearnSkills.length).toBe(3);
  });

  test("findMentorSuggestions returns ONLY the best mentor(s) matching AI targetSkills", async () => {
    const mockUsersCollection = {
      find: () => ({
        limit: () => ({
          toArray: async () => SAMPLE_MENTORS,
        }),
      }),
    };

    const pytorchOnly = await findMentorSuggestions({
      usersCollection: mockUsersCollection,
      currentUser: { email: "student@example.com", learnSkills: [] },
      goal: "AI Engineering",
      message: "Please suggest a mentor for PyTorch",
      targetSkills: ["PyTorch"],
      limit: 3,
    });

    expect(pytorchOnly.length).toBe(1);
    expect(pytorchOnly[0]._id).toBe("mentor-2");
    expect(pytorchOnly[0].fullName).toBe("Karim Hasan");
    expect(pytorchOnly[0].bestForSkills).toContain("PyTorch");

    const multiSkill = await findMentorSuggestions({
      usersCollection: mockUsersCollection,
      currentUser: { email: "student@example.com", learnSkills: [] },
      goal: "",
      message: "What should I learn?",
      targetSkills: ["React", "Docker"],
      limit: 3,
    });

    expect(multiSkill.length).toBe(2);
    const names = multiSkill.map((m) => m.fullName).sort();
    expect(names).toEqual(["Nadia Islam", "Rahim Uddin"]);
  });

  test("findMentorSuggestions does NOT show unrelated mentors when no mentor teaches targetSkills", async () => {
    const mockUsersCollection = {
      find: () => ({
        limit: () => ({
          toArray: async () => SAMPLE_MENTORS,
        }),
      }),
    };

    const res = await findMentorSuggestions({
      usersCollection: mockUsersCollection,
      currentUser: { email: "student@example.com", learnSkills: ["Haskell"] },
      goal: "Functional Programming",
      message: "How do I learn Haskell?",
      targetSkills: ["Haskell"],
      limit: 3,
    });

    expect(res).toEqual([]);
  });
});
