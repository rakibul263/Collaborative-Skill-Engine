"use client";
import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { DotLottieReact } from "@lottiefiles/dotlottie-react";
import {
  User,
  Mail,
  Lock,
  Upload,
  ArrowRight,
  Sparkles,
  Plus,
  GraduationCap,
  Search,
  Loader2,
  CheckCircle2,
  ShieldCheck,
  Zap,
  BookOpen,
} from "lucide-react";
import { NavLink, useNavigate, useLocation } from "react-router";
import { toast } from "sonner";
import axios from "axios";
import { updateProfile } from "firebase/auth";
import LoginButton from "../shared/LoginButton/LoginButton";
import useAuth from "@/hooks/useAuth";
import { auth } from "@/firebase/firebase.init";
import apiClient from "@/lib/apiClient";
import { uploadRegistrationProfileImage } from "@/lib/profileApi";
import LogoImg from "@/assets/images/logo.png";
import { LoadingSpinner, ButtonSpinner } from "@/components/shared/loading/LoadingSpinner";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

const INITIAL_SKILLS = [
  "HTML",
  "CSS",
  "JavaScript",
  "TypeScript",
  "React",
  "Next.js",
  "Node.js",
  "Express.js",
  "MongoDB",
  "MySQL",
  "Python",
  "Django",
  "Figma",
  "Canva",
  "UI Design",
  "UX Design",
  "Graphic Design",
  "Video Editing",
  "Digital Marketing",
  "SEO",
  "AI",
  "Machine Learning",
].sort();

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
]);
const ALLOWED_EXTENSIONS = new Set([".pdf", ".docx", ".txt"]);
const MAX_CV_SIZE = 5_242_880;

/**
 * Validates a CV file for upload.
 * @param {File} file
 * @returns {string|null} null if valid, error string if invalid
 */
const validateCvFile = (file) => {
  const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  const mimeOk = ALLOWED_MIME_TYPES.has(file.type);
  const extOk = ALLOWED_EXTENSIONS.has(ext);

  if (!mimeOk && !extOk) {
    return "Only PDF, DOCX, and TXT files are accepted.";
  }

  if (file.size > MAX_CV_SIZE) {
    return "File exceeds the 5 MB size limit.";
  }

  return null;
};

/**
 * Normalises a skill string for case-insensitive deduplication while
 * keeping digits, `+`, and `#` so languages like C, C++, and C# stay distinct.
 * @param {string} s
 * @returns {string}
 */
const normaliseSkill = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/\.js\b/g, "")
    .replace(/\s+/g, "")
    .replace(/[^a-z0-9+#]/g, "");

/**
 * Merges AI-detected skills into the current skill selection state.
 *
 * Matching priority for each skill in aiSkills:
 *  1. Exact case-insensitive match against INITIAL_SKILLS → select existing canonical entry
 *  2. Normalised match against INITIAL_SKILLS → select existing canonical entry
 *  3. Case-insensitive / normalised match against currentCustom / newCustom → select it
 *  4. None of the above → create new custom skill and select it
 *
 * @param {"teach"|"learn"} _type - The skill type
 * @param {string[]} currentSelected - Currently selected skills
 * @param {string[]} currentCustom - Currently defined custom skills
 * @param {string[]} aiSkills - Skill names returned by AI
 * @returns {{ newSelected: string[], newCustom: string[] }}
 */
const mergeAiSkills = (_type, currentSelected, currentCustom, aiSkills) => {
  const newSelected = [...currentSelected];
  const newCustom = [...currentCustom];

  const initialSkillsLower = INITIAL_SKILLS.map((s) => s.toLowerCase());
  const initialSkillsNormalised = INITIAL_SKILLS.map((s) => normaliseSkill(s));

  for (const rawSkill of aiSkills || []) {
    const aiSkill = String(rawSkill || "").trim();
    if (!aiSkill) continue;

    const aiSkillLower = aiSkill.toLowerCase();
    const aiSkillNormalised = normaliseSkill(aiSkill);

    // Step 1: Exact case-insensitive match against INITIAL_SKILLS
    const exactIdx = initialSkillsLower.indexOf(aiSkillLower);
    if (exactIdx !== -1) {
      const canonical = INITIAL_SKILLS[exactIdx];
      if (!newSelected.includes(canonical)) {
        newSelected.push(canonical);
      }
      continue;
    }

    // Step 2: Normalised match against INITIAL_SKILLS
    const normIdx = aiSkillNormalised ? initialSkillsNormalised.indexOf(aiSkillNormalised) : -1;
    if (normIdx !== -1) {
      const canonical = INITIAL_SKILLS[normIdx];
      if (!newSelected.includes(canonical)) {
        newSelected.push(canonical);
      }
      continue;
    }

    // Step 3: Match against already created custom skills (case-insensitive or normalised)
    const existingCustomIdx = newCustom.findIndex(
      (s) =>
        s.toLowerCase() === aiSkillLower ||
        (aiSkillNormalised && normaliseSkill(s) === aiSkillNormalised)
    );
    if (existingCustomIdx !== -1) {
      const existingCustom = newCustom[existingCustomIdx];
      if (!newSelected.includes(existingCustom)) {
        newSelected.push(existingCustom);
      }
      continue;
    }

    // Step 4: Create new custom skill and select it immediately
    newCustom.push(aiSkill);
    if (!newSelected.includes(aiSkill)) {
      newSelected.push(aiSkill);
    }
  }

  return { newSelected, newCustom };
};

const getFirebaseAuthMessage = (error) => {
  const code = error?.code || "";
  if (code === "auth/email-already-in-use")
    return "This email is already registered.";
  if (code === "auth/invalid-email")
    return "Please provide a valid email address.";
  if (code === "auth/weak-password") return "Password is too weak.";
  return error?.message || "Registration failed.";
};

const Register = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { createUser, signInWithGoogle } = useAuth();

  const searchParams = new URLSearchParams(location.search);
  const returnUrlParam = searchParams.get("returnUrl") || searchParams.get("redirect");

  const candidateFrom =
    returnUrlParam ||
    location.state?.returnUrl ||
    (location.state?.from
      ? typeof location.state.from === "string"
        ? location.state.from
        : `${location.state.from.pathname || ""}${location.state.from.search || ""}`
      : null) ||
    "/";

  const from = candidateFrom.startsWith("/") && !candidateFrom.startsWith("//") ? candidateFrom : "/";

  const [step, setStep] = useState(1);
  const [isGoogleFlow, setIsGoogleFlow] = useState(false);
  const [googleUid, setGoogleUid] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showOtherInput, setShowOtherInput] = useState({
    teach: false,
    learn: false,
  });
  const [otherSkill, setOtherSkill] = useState({ teach: "", learn: "" });
  const [searchQuery, setSearchQuery] = useState({ teach: "", learn: "" });
  const [customSkills, setCustomSkills] = useState({ teach: [], learn: [] });
  const [cvText, setCvText] = useState("");
  const [uploadedCv, setUploadedCv] = useState(null);
  const [parsingCvName, setParsingCvName] = useState("");
  const [isCvParsing, setIsCvParsing] = useState(false);
  const [isLearnSuggesting, setIsLearnSuggesting] = useState(false);
  const [cvError, setCvError] = useState("");
  const [learnError, setLearnError] = useState("");

  const [formData, setFormData] = useState({
    fullName: "",
    email: "",
    password: "",
    teachSkills: [],
    learnSkills: [],
    teachLevel: "Intermediate",
    learnLevel: "Beginner",
    education: "",
    profileImage: "",
    profileImagePublicId: "",
    termsAccepted: false,
  });

  // If redirected from Login or Google OAuth redirect fallback, pre-fill and jump to step 2
  useEffect(() => {
    const state = location.state;
    let googleUser = state?.fromGoogle && state?.googleUser ? state.googleUser : null;

    if (!googleUser) {
      const stored = sessionStorage.getItem("googleNewUser");
      if (stored) {
        sessionStorage.removeItem("googleNewUser");
        try {
          googleUser = JSON.parse(stored);
        } catch {
          googleUser = null;
        }
      }
    }

    if (googleUser) {
      const { fullName, email, profileImage, uid } = googleUser;
      setFormData((prev) => ({
        ...prev,
        fullName: fullName || "",
        email: email || "",
        password: "GOOGLE_AUTH_NO_PASSWORD",
        profileImage: profileImage || "",
      }));
      setIsGoogleFlow(true);
      setGoogleUid(uid);
      setStep(2);
    }
  }, [location.state]);

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
    }));
  };

  const handleImageUpload = async (e) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const { secure_url, public_id } = await uploadRegistrationProfileImage(file);
      setFormData((prev) => ({
        ...prev,
        profileImage: secure_url,
        profileImagePublicId: public_id,
      }));
    } catch (err) {
      console.error(err);
      toast.error(
        err?.response?.data?.message ||
          err?.message ||
          "Could not upload profile picture. Please try again."
      );
    } finally {
      inputEl.value = "";
      setIsUploading(false);
    }
  };

  const toggleSkill = (type, skill) => {
    const key = type === "teach" ? "teachSkills" : "learnSkills";
    setFormData((prev) => ({
      ...prev,
      [key]: prev[key].includes(skill)
        ? prev[key].filter((s) => s !== skill)
        : [...prev[key], skill],
    }));
  };

  const addOtherSkill = (type) => {
    const val = otherSkill[type].trim();
    if (!val) return;
    const key = type === "teach" ? "teachSkills" : "learnSkills";
    const { newSelected, newCustom } = mergeAiSkills(
      type,
      formData[key],
      customSkills[type],
      [val]
    );
    setFormData((prev) => ({ ...prev, [key]: newSelected }));
    setCustomSkills((prev) => ({ ...prev, [type]: newCustom }));
    setOtherSkill((prev) => ({ ...prev, [type]: "" }));
    setShowOtherInput((prev) => ({ ...prev, [type]: false }));
  };

  const handleCvUpload = async (e) => {
    setCvError("");
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;

    const validationError = validateCvFile(file);
    if (validationError) {
      setCvError(validationError);
      inputEl.value = "";
      return;
    }

    setParsingCvName(file.name);
    setIsCvParsing(true);
    const data = new FormData();
    data.append("cv", file);
    data.append("suggestLearn", "false");

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30_000);

    try {
      const hasSignedInSession = Boolean(auth?.currentUser);
      const res = hasSignedInSession
        ? await apiClient.post("/parse-cv", data, {
            headers: { "Content-Type": "multipart/form-data" },
            signal: controller.signal,
          })
        : await axios.post(`${API_URL}/parse-cv/register`, data, {
            signal: controller.signal,
          });

      clearTimeout(timeoutId);
      const {
        teachSkills: detected = [],
        cvText: extractedText = "",
        profileDetails = {},
      } = res.data;

      const { newSelected, newCustom } = mergeAiSkills(
        "teach",
        formData.teachSkills,
        customSkills.teach,
        detected
      );
      const createdCustomCount = Math.max(0, newCustom.length - customSkills.teach.length);

      setFormData((prev) => ({
        ...prev,
        teachSkills: newSelected,
        education: prev.education || profileDetails?.education || "",
      }));
      setCustomSkills((prev) => ({ ...prev, teach: newCustom }));
      setCvText(extractedText);
      setUploadedCv({
        name: file.name,
        size: file.size,
        detectedCount: detected.length,
        customAddedCount: createdCustomCount,
      });

      if (detected.length === 0) {
        setCvError("CV uploaded, but no skills were auto-detected. You can select or add skills below.");
      } else {
        toast.success(
          `CV "${file.name}" uploaded — ${detected.length} skill${detected.length === 1 ? "" : "s"} selected${createdCustomCount > 0 ? ` (${createdCustomCount} new custom added)` : ""}.`
        );
      }
    } catch (err) {
      clearTimeout(timeoutId);
      setUploadedCv(null);
      if (err.name === "CanceledError" || err.name === "AbortError" || err.code === "ERR_CANCELED") {
        setCvError("CV upload timed out. Please try again.");
      } else if (err.response) {
        setCvError(err.response.data?.message || "CV parsing failed. Please try again.");
      } else {
        setCvError(err.message || "CV upload failed due to a network error. Please check your connection.");
      }
    } finally {
      inputEl.value = "";
      setParsingCvName("");
      setIsCvParsing(false);
    }
  };

  const handleSuggestLearn = async () => {
    setLearnError("");
    if (!cvText) {
      setLearnError("Please upload your CV first to use AI suggestions.");
      return;
    }

    setIsLearnSuggesting(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30_000);

    try {
      const hasSignedInSession = Boolean(auth?.currentUser);
      const res = hasSignedInSession
        ? await apiClient.post(
            "/parse-cv/suggest-learn",
            { cvText, teachSkills: formData.teachSkills },
            { signal: controller.signal }
          )
        : await axios.post(
            `${API_URL}/parse-cv/register/suggest-learn`,
            { cvText, teachSkills: formData.teachSkills },
            { signal: controller.signal }
          );

      clearTimeout(timeoutId);
      const { suggestedLearnSkills: suggested = [] } = res.data;

      if (suggested.length === 0) {
        setLearnError("No learning suggestions could be generated from your CV.");
      } else {
        const { newSelected, newCustom } = mergeAiSkills(
          "learn",
          formData.learnSkills,
          customSkills.learn,
          suggested
        );
        setFormData((prev) => ({ ...prev, learnSkills: newSelected }));
        setCustomSkills((prev) => ({ ...prev, learn: newCustom }));
      }
    } catch (err) {
      clearTimeout(timeoutId);
      if (err.name === "CanceledError" || err.name === "AbortError" || err.code === "ERR_CANCELED") {
        setLearnError("Suggestion request timed out. Please try again.");
      } else if (err.response) {
        setLearnError(err.response.data?.message || "Could not generate suggestions. Please try again.");
      } else {
        setLearnError(err.message || "Suggestion failed due to a network error. Please check your connection.");
      }
    } finally {
      setIsLearnSuggesting(false);
    }
  };

  const isStepValid = (checkStep = step) => {
    if (checkStep === 1)
      return (
        formData.fullName.trim() !== "" &&
        formData.email.includes("@") &&
        (isGoogleFlow || formData.password.length >= 6)
      );
    if (checkStep === 2)
      return formData.teachSkills.length > 0 && formData.learnSkills.length > 0;
    if (checkStep === 3) return formData.termsAccepted && !isUploading;
    return false;
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();

    if (step < 3) {
      if (isStepValid()) {
        setStep(step + 1);
      }
      return;
    }

    if (isSubmitting || !isStepValid(3)) return;

    setIsSubmitting(true);
    try {
      let uid = googleUid;

      if (!isGoogleFlow) {
        const userCredential = await createUser(formData.email, formData.password);
        const firebaseUser = userCredential.user;
        uid = firebaseUser.uid;

        await updateProfile(firebaseUser, {
          displayName: formData.fullName,
          photoURL: formData.profileImage || null,
        });
      }

      const payload = {
        fullName: formData.fullName,
        email: formData.email,
        teachSkills: formData.teachSkills,
        learnSkills: formData.learnSkills,
        teachLevel: formData.teachLevel,
        learnLevel: formData.learnLevel,
        education: formData.education,
        profileImage: formData.profileImage,
        ...(formData.profileImagePublicId ? { profileImagePublicId: formData.profileImagePublicId } : {}),
        uid: uid,
        role: "user",
        createdAt: new Date(),
      };

      await axios.post(`${API_URL}/users`, payload);

      toast.success(`Welcome ${formData.fullName}! Your Skill Engine profile is live.`);
      navigate(from, { replace: true });
    } catch (error) {
      toast.error(getFirebaseAuthMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 py-6 sm:py-10 flex items-center justify-center font-sans">
      <div className="w-full grid grid-cols-1 lg:grid-cols-12 rounded-3xl bg-[#0b0d19]/80 border border-slate-800/80 shadow-[0_32px_80px_-20px_rgba(0,0,0,0.8)] overflow-hidden backdrop-blur-2xl">
        {/* LEFT PANEL: Enterprise Brand Experience */}
        <div className="lg:col-span-4 hidden lg:flex flex-col justify-between p-10 bg-gradient-to-b from-[#0e1022] via-[#090b17] to-[#0d0f20] border-r border-slate-800/60 relative overflow-hidden">
          {/* Ambient Orbs */}
          <div className="absolute top-[-20%] left-[-20%] w-[250px] h-[250px] bg-indigo-600/20 rounded-full blur-[90px] pointer-events-none" />
          <div className="absolute bottom-[-10%] right-[-10%] w-[220px] h-[220px] bg-purple-600/20 rounded-full blur-[90px] pointer-events-none" />

          {/* Top Brand Header */}
          <div className="relative z-10">
            <div className="flex items-center gap-3 mb-6">
              <img src={LogoImg} alt="Logo" className="w-8 h-auto" />
              <span className="text-lg font-black text-white">
                Skill<span className="text-indigo-400">Engine</span>
              </span>
            </div>

            <h2 className="text-2xl lg:text-3xl font-extrabold text-white tracking-tight leading-tight">
              Join the Engine.{" "}
              <span className="bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent block">
                Elevate Your Skills.
              </span>
            </h2>

            <p className="text-slate-400 text-xs leading-relaxed mt-3 font-medium">
              Create your account to match with verified experts, swap skills, and build your professional portfolio.
            </p>
          </div>

          {/* Center Lottie Animation */}
          <div className="relative z-10 my-4 flex items-center justify-center">
            <div className="w-full scale-110 max-w-[260px]">
              <DotLottieReact
                src="https://lottie.host/0ec79e5f-00b0-4c44-9e2b-b74411463f29/EdvUjo1hyx.lottie"
                autoplay
                loop
              />
            </div>
          </div>

          {/* Footer Quote */}
          <div className="relative z-10 pt-4 border-t border-slate-800/60 text-center">
            <p className="text-slate-400 text-[11px] italic font-medium">
              "Your skills are your currency. Trade them wisely."
            </p>
          </div>
        </div>

        {/* RIGHT PANEL: Multi-step Form */}
        <form onSubmit={handleFormSubmit} className="lg:col-span-8 p-6 sm:p-10 lg:p-12 bg-[#090b16]/90 relative flex flex-col justify-between">
          {/* Header Step Progress */}
          <div className="mb-8 flex justify-between items-end border-b border-slate-800/60 pb-6">
            <div>
              <span className="text-indigo-400 text-[10px] font-extrabold uppercase tracking-[0.25em]">
                Phase 0{step} of 03
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white mt-1 tracking-tight">
                {step === 1 && "Create Your Identity"}
                {step === 2 && "Skill Protocol & Matrix"}
                {step === 3 && "Final Verification"}
              </h2>
            </div>
            <div className="flex gap-2 mb-1">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`h-2 rounded-full transition-all duration-500 ${step >= i ? "w-8 bg-gradient-to-r from-indigo-500 to-purple-500 shadow-md shadow-indigo-500/30" : "w-3 bg-slate-800"}`}
                />
              ))}
            </div>
          </div>

          {/* Form Step Content */}
          <AnimatePresence mode="wait">
            {step === 1 && (
              <motion.div
                key="s1"
                initial={{ opacity: 0, x: 15 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -15 }}
                transition={{ duration: 0.3 }}
                className="space-y-4"
              >
                <InputField
                  icon={<User size={18} />}
                  label="Full Name"
                  name="fullName"
                  placeholder="Enter Your Full Name"
                  value={formData.fullName}
                  onChange={handleInputChange}
                />
                <InputField
                  icon={<Mail size={18} />}
                  label="Email Address"
                  name="email"
                  type="email"
                  placeholder="Enter Your Valid Email Address"
                  value={formData.email}
                  onChange={handleInputChange}
                />
                <InputField
                  icon={<Lock size={18} />}
                  label="Password"
                  name="password"
                  type="password"
                  placeholder="At least 6 characters"
                  value={formData.password}
                  onChange={handleInputChange}
                />

                <button
                  type="button"
                  disabled={!isStepValid(1)}
                  onClick={() => setStep(2)}
                  className="w-full bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white py-4 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 mt-6 shadow-xl shadow-indigo-600/25 transition-all disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                >
                  <span>Configure Skills & CV</span> <ArrowRight size={16} />
                </button>

                <div className="flex items-center gap-4 py-4">
                  <div className="h-px flex-1 bg-slate-800" />
                  <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">
                    Quick Register With
                  </span>
                  <div className="h-px flex-1 bg-slate-800" />
                </div>

                <LoginButton
                  onClick={async () => {
                    try {
                      const authResult = await signInWithGoogle();
                      if (authResult?.redirected) return;
                      // Check if flagged as new user by signInWithGoogle in AuthProvider
                      const stored = sessionStorage.getItem("googleNewUser");
                      if (stored) {
                        sessionStorage.removeItem("googleNewUser");
                        const { fullName, email, profileImage, uid } = JSON.parse(stored);
                        setFormData((prev) => ({
                          ...prev,
                          fullName: fullName || "",
                          email: email || "",
                          password: "GOOGLE_AUTH_NO_PASSWORD",
                          profileImage: profileImage || "",
                        }));
                        setIsGoogleFlow(true);
                        setGoogleUid(uid);
                        setStep(2);
                      } else {
                        // Existing user — return to original page
                        navigate(from, { replace: true });
                      }
                    } catch (error) {
                      if (error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request") {
                        return;
                      }
                      if (error.code === "auth/popup-blocked") {
                        toast.error("Browser blocked the Google popup. Please allow popups in your browser address bar and try again.");
                        return;
                      }
                      console.error("[Google Sign-in Error]", error.code, error.message);
                      toast.error(error.message || "Could not sign in with Google.");
                    }
                  }}
                />

                <p className="text-center text-xs font-semibold text-slate-400 mt-4">
                  Already have an account?{" "}
                  <NavLink
                    to={`/login${from !== "/" ? `?returnUrl=${encodeURIComponent(from)}` : ""}`}
                    className="text-indigo-400 font-extrabold hover:text-indigo-300 hover:underline transition-colors"
                  >
                    Access Portal
                  </NavLink>
                </p>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="s2"
                initial={{ opacity: 0, x: 15 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -15 }}
                transition={{ duration: 0.3 }}
                className="space-y-6"
              >
                {/* CV Upload Zone */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider block">
                    Optionally Upload CV for AI Skill Extraction
                  </span>
                  <label
                    className={`flex items-center gap-3 p-4 rounded-2xl border-2 border-dashed transition-all cursor-pointer ${
                      isCvParsing
                        ? "border-indigo-500/50 bg-indigo-500/10 cursor-not-allowed"
                        : uploadedCv
                        ? "border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/15"
                        : "border-slate-800 hover:border-indigo-500/40 bg-slate-900/60 hover:bg-slate-900"
                    }`}
                  >
                    <div
                      className={`flex-shrink-0 w-10 h-10 rounded-xl border flex items-center justify-center ${
                        uploadedCv && !isCvParsing
                          ? "bg-emerald-500/15 border-emerald-500/30"
                          : "bg-indigo-500/10 border-indigo-500/20"
                      }`}
                    >
                      {isCvParsing ? (
                        <LoadingSpinner size="sm" showGlow={false} />
                      ) : uploadedCv ? (
                        <CheckCircle2 className="text-emerald-400" size={20} />
                      ) : (
                        <Upload className="text-indigo-400" size={18} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-slate-200 truncate">
                          {isCvParsing
                            ? `Analysing ${parsingCvName || "your CV"} with AI...`
                            : uploadedCv
                            ? uploadedCv.name
                            : "Upload CV / Resume"}
                        </p>
                        {uploadedCv && !isCvParsing && (
                          <span className="flex-shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            CV Uploaded
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] font-medium text-slate-400 truncate mt-0.5">
                        {isCvParsing
                          ? "Extracting existing and custom skills..."
                          : uploadedCv
                          ? `${uploadedCv.detectedCount} skill${uploadedCv.detectedCount === 1 ? "" : "s"} selected${uploadedCv.customAddedCount > 0 ? ` · ${uploadedCv.customAddedCount} custom created` : ""} · Click to replace CV`
                          : "PDF, DOCX, or TXT · Max 5 MB"}
                      </p>
                    </div>
                    <input
                      type="file"
                      accept=".pdf,.docx,.txt"
                      onChange={handleCvUpload}
                      disabled={isCvParsing}
                      className="hidden"
                    />
                  </label>
                  {cvError && (
                    <p
                      className={`text-[11px] font-bold px-1 ${
                        cvError.startsWith("No skills") || cvError.startsWith("CV uploaded")
                          ? "text-amber-400"
                          : "text-rose-400"
                      }`}
                    >
                      {cvError}
                    </p>
                  )}
                </div>

                <SkillSelector
                  label="Skills I Can Teach"
                  selected={formData.teachSkills}
                  custom={customSkills.teach}
                  onToggle={(s) => toggleSkill("teach", s)}
                  onOther={() =>
                    setShowOtherInput((p) => ({ ...p, teach: true }))
                  }
                  showOther={showOtherInput.teach}
                  otherVal={otherSkill.teach}
                  setOtherVal={(v) =>
                    setOtherSkill((p) => ({ ...p, teach: v }))
                  }
                  addOther={() => addOtherSkill("teach")}
                  query={searchQuery.teach}
                  setQuery={(v) => setSearchQuery((p) => ({ ...p, teach: v }))}
                  activeColor="bg-[#5D5FEF]"
                />

                <SkillSelector
                  label="Skills I Want to Learn"
                  selected={formData.learnSkills}
                  custom={customSkills.learn}
                  onToggle={(s) => toggleSkill("learn", s)}
                  onOther={() =>
                    setShowOtherInput((p) => ({ ...p, learn: true }))
                  }
                  showOther={showOtherInput.learn}
                  otherVal={otherSkill.learn}
                  setOtherVal={(v) =>
                    setOtherSkill((p) => ({ ...p, learn: v }))
                  }
                  addOther={() => addOtherSkill("learn")}
                  query={searchQuery.learn}
                  setQuery={(v) => setSearchQuery((p) => ({ ...p, learn: v }))}
                  activeColor="bg-purple-600"
                  onAiSuggest={handleSuggestLearn}
                  isAiLoading={isLearnSuggesting}
                  aiDisabled={isCvParsing || !cvText}
                />

                {learnError && (
                  <p
                    className={`text-[11px] font-bold px-1 -mt-3 ${
                      learnError.startsWith("No learning") ? "text-amber-400" : "text-rose-400"
                    }`}
                  >
                    {learnError}
                  </p>
                )}

                <div className="flex gap-4 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setStep(1);
                      if (isGoogleFlow) {
                        setIsGoogleFlow(false);
                        setGoogleUid(null);
                        setFormData((prev) => ({
                          ...prev,
                          fullName: "",
                          email: "",
                          password: "",
                          profileImage: "",
                        }));
                      }
                    }}
                    className="flex-1 py-3.5 border border-slate-800 rounded-2xl font-bold text-slate-300 hover:bg-slate-900 transition-all cursor-pointer text-xs"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={!isStepValid(2)}
                    onClick={() => setStep(3)}
                    className="flex-2 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white py-3.5 rounded-2xl font-bold text-xs shadow-lg shadow-indigo-600/25 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 transition-all"
                  >
                    Finalize Profile
                  </button>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div
                key="s3"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.3 }}
                className="space-y-6"
              >
                {/* Profile Image Avatar Upload */}
                <div className="flex flex-col items-center justify-center space-y-2">
                  <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                    Profile Avatar
                  </span>
                  <div className="relative group cursor-pointer">
                    <div className="w-28 h-28 rounded-3xl border-2 border-dashed border-slate-700 flex items-center justify-center overflow-hidden bg-slate-900 group-hover:border-indigo-500/50 transition-all shadow-xl">
                      {isUploading ? (
                        <LoadingSpinner size="md" showGlow={true} />
                      ) : formData.profileImage ? (
                        <img
                          src={formData.profileImage}
                          className="w-full h-full object-cover"
                          alt="Profile preview"
                        />
                      ) : (
                        <Upload className="text-slate-500" size={28} />
                      )}
                      <input
                        type="file"
                        onChange={handleImageUpload}
                        className="absolute inset-0 opacity-0 cursor-pointer"
                        accept="image/*"
                      />
                    </div>
                    <div className="absolute -bottom-2 -right-2 bg-indigo-600 text-white p-2 rounded-xl shadow-lg border border-indigo-400/30">
                      <Plus size={14} />
                    </div>
                  </div>
                  <span className="text-[10px] text-slate-400 font-medium">Click to upload photo</span>
                </div>

                <InputField
                  icon={<GraduationCap size={18} />}
                  label="Education / Institute"
                  name="education"
                  placeholder="University, College, or Self-Taught"
                  value={formData.education}
                  onChange={handleInputChange}
                />

                {/* Terms Checkbox */}
                <label className="flex items-start gap-3 p-4 bg-slate-900/70 border border-slate-800 rounded-2xl cursor-pointer hover:border-slate-700 transition-all">
                  <input
                    type="checkbox"
                    name="termsAccepted"
                    checked={formData.termsAccepted}
                    onChange={handleInputChange}
                    className="mt-0.5 accent-indigo-500 w-4 h-4 rounded cursor-pointer"
                  />
                  <span className="text-xs font-medium text-slate-300 leading-snug">
                    I agree to the{" "}
                    <span className="text-indigo-400 font-bold hover:underline">
                      Terms of Participation
                    </span>{" "}
                    and Platform Governance rules.
                  </span>
                </label>

                <div className="grid grid-cols-2 gap-4 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="py-3.5 border border-slate-800 rounded-2xl font-bold text-xs text-slate-300 hover:bg-slate-900 transition-all cursor-pointer"
                  >
                    Review Skills
                  </button>
                  <button
                    type="submit"
                    disabled={!isStepValid(3) || isSubmitting}
                    className="bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white py-3.5 rounded-2xl font-bold text-xs shadow-xl shadow-indigo-600/25 flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 transition-all"
                  >
                    {isSubmitting ? (
                      <ButtonSpinner size="sm" />
                    ) : (
                      "Launch Profile"
                    )}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </form>
      </div>
    </div>
  );
};

const SkillSelector = ({
  label,
  selected,
  custom,
  onToggle,
  onOther,
  showOther,
  otherVal,
  setOtherVal,
  addOther,
  query,
  setQuery,
  activeColor,
  onAiSuggest,
  isAiLoading = false,
  aiDisabled = false,
}) => (
  <div className="space-y-2.5">
    <div className="flex justify-between items-center px-0.5">
      <div className="flex items-center gap-2">
        <h3 className="text-xs font-bold text-slate-300 flex items-center gap-2">
          <Sparkles size={14} className="text-indigo-400" /> {label}
        </h3>
        {selected.length > 0 && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
            {selected.length} selected
          </span>
        )}
      </div>
      <div className="relative">
        <Search
          size={12}
          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
        />
        <input
          type="text"
          placeholder="Filter..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-7 pr-2 py-1 bg-slate-900 border border-slate-800 rounded-xl text-[11px] font-semibold text-slate-200 outline-none w-24 focus:w-32 transition-all focus:border-indigo-500/40"
        />
      </div>
    </div>

    <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto p-1.5 bg-slate-900/60 border border-slate-800/80 rounded-2xl custom-scrollbar">
      {showOther ? (
        <div className="flex gap-1.5 w-full">
          <input
            className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-xs font-medium text-slate-100 outline-none focus:border-indigo-500"
            value={otherVal}
            onChange={(e) => setOtherVal(e.target.value)}
            placeholder="New skill..."
          />
          <button
            type="button"
            onClick={addOther}
            className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer"
          >
            Add
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onOther}
            className="px-3 py-1.5 rounded-xl text-[11px] font-bold border border-dashed border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-600 transition-all cursor-pointer"
          >
            + Add Custom
          </button>
          {onAiSuggest !== undefined && (
            <button
              type="button"
              onClick={onAiSuggest}
              disabled={isAiLoading || aiDisabled}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border flex items-center gap-1.5 transition-all ${
                isAiLoading || aiDisabled
                  ? "border-slate-800 text-slate-600 cursor-not-allowed"
                  : "border-indigo-500/40 text-indigo-400 bg-indigo-500/10 hover:bg-indigo-500/20 cursor-pointer"
              }`}
            >
              {isAiLoading ? (
                <LoadingSpinner size="xs" showGlow={false} />
              ) : (
                <>
                  <Sparkles size={12} />
                  AI Suggest
                </>
              )}
            </button>
          )}
        </div>
      )}

      {[...custom, ...INITIAL_SKILLS]
        .filter((s) => s.toLowerCase().includes(query.toLowerCase()))
        .map((skill) => {
          const isSelected = selected.includes(skill);
          return (
            <button
              key={skill}
              type="button"
              onClick={() => onToggle(skill)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                isSelected
                  ? `${activeColor} text-white shadow-md shadow-indigo-500/20`
                  : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700"
              }`}
            >
              {skill}
            </button>
          );
        })}
    </div>
  </div>
);

const InputField = ({ icon, label, ...props }) => (
  <div className="space-y-1.5">
    <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider block">
      {label}
    </label>
    <div className="relative group">
      <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-indigo-400 transition-colors">
        {icon}
      </div>
      <input
        {...props}
        className="w-full pl-12 pr-4 py-3.5 bg-slate-900/90 border border-slate-800 rounded-2xl focus:bg-slate-900 focus:border-indigo-500/60 focus:ring-4 focus:ring-indigo-500/10 outline-none transition-all text-slate-100 placeholder:text-slate-500 font-medium text-sm"
      />
    </div>
  </div>
);

export default Register;
