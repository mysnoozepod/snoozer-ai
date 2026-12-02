import SessionGuide from "@/components/JourneySessionGuide";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  Check,
  ClipboardList,
  LockKeyhole,
} from "lucide-react";
import welcomeBrandMarkSrc from "@/assets/mysnoozepod-logo-welcome.png";
import { getAssessmentQuestions, saveAssessment } from "@/lib/api";
import { emitDeviceAssessmentSubmission } from "@/device/deviceActivityTracker";
import { refreshRewardsState } from "@/state/rewardsStore";
import { useStore } from "@/lib/useStore";
import { useShowroomHud } from "@/lib/snoozer/hud/useShowroomHud";
import { getShopperId } from "@/state/sessionStore";
import {
  ShowroomBrandMark,
  ShowroomEyebrow,
  ShowroomFrame,
  ShowroomPageShell,
  ShowroomTopRail,
} from "@/components/showroom/ShowroomPrimitives";

const BRAND = {
  primary: "var(--showroom-color-brand-primary)",
};

const SIZE_OPTIONS = ["Twin", "Full", "Queen", "King"];
const BASE_OPTIONS = ["Mattress Only", "Platform Base", "Adjustable Base"];

const MOTION_OPTIONS = [
  {
    label: "Standard Motion",
    image: "/standard-motion.png",
    description: "Whole bed moves together",
  },
  {
    label: "Half Split Motion",
    image: "/half-split-motion.png",
    description: "Head moves separately, foot stays together",
  },
  {
    label: "Full Split Motion",
    image: "/full-split-motion.png",
    description: "Each side moves separately",
  },
];

const CANONICAL_SIZE_QUESTION = {
  id: "size",
  text: "What size are you shopping for?",
  options: SIZE_OPTIONS,
  required: true,
};

const CANONICAL_BASE_QUESTION = {
  id: "baseType",
  text: "What kind of base setup do you want?",
  options: BASE_OPTIONS,
  required: true,
};

const CANONICAL_MOTION_QUESTION = {
  id: "motionMode",
  text: "Choose your motion style.",
  options: MOTION_OPTIONS.map((opt) => opt.label),
  required: true,
  dependsOn: { question: "baseType", value: "Adjustable Base" },
};

function buildAssessmentSummary(answers = {}, questions = []) {
  if (!answers || !Object.keys(answers).length) return "";

  const get = (id) => answers[id];
  const parts = [];

  const size = get("size");
  if (size) parts.push(`Size target: ${String(size)}.`);

  const baseType = get("baseType");
  if (baseType) parts.push(`Base preference: ${String(baseType)}.`);

  const motionMode = get("motionMode");
  if (motionMode) parts.push(`Motion preference: ${String(motionMode)}.`);

  const partner = get("sleepPartner");
  if (partner) parts.push(`Shares the bed: ${String(partner)}.`);

  const position = get("sleepPosition") || get("position");
  if (position) parts.push(`Sleeps mostly on their ${String(position).toLowerCase()}.`);

  const feel = get("firmness") || get("comfort") || get("feel");
  if (feel) parts.push(`Prefers a ${String(feel).toLowerCase()} feel.`);

  const temp = get("temperature") || get("heat") || get("sleepTemp");
  if (temp) parts.push(`Sleeps ${String(temp).toLowerCase()}.`);

  const painRaw = get("painPoints") || get("pain") || get("pressurePoints");
  if (Array.isArray(painRaw) && painRaw.length) {
    parts.push(`Pain/pressure points: ${painRaw.join(", ")}.`);
  } else if (typeof painRaw === "string" && painRaw.trim()) {
    parts.push(`Pain/discomfort: ${painRaw.trim()}.`);
  }

  const motionSens = get("motionSensitivity");
  if (motionSens) parts.push(`Motion sensitivity: ${String(motionSens)}.`);

  if (parts.length) return parts.join(" ");

  const answered = questions
    .filter((q) => answers[q.id] != null && answers[q.id] !== "")
    .slice(0, 6)
    .map((q) => {
      const val = answers[q.id];
      const valStr = Array.isArray(val) ? val.join(", ") : String(val);
      return `${q.text}: ${valStr}`;
    });

  if (!answered.length) return "";
  return `Snooze Assessment summary: ${answered.join(" | ")}`;
}

function isMultiQuestion(q) {
  return q?.multi === true || String(q?.zohoType || "").toLowerCase() === "multiselect";
}

function isAnswered(q, value) {
  if (isMultiQuestion(q)) return Array.isArray(value) && value.length > 0;
  return value != null && value !== "";
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(n, max));
}

function isHalfSplitAllowed(size) {
  const s = String(size || "").toLowerCase();
  return s === "queen" || s === "king";
}

function isFullSplitAllowed(size) {
  const s = String(size || "").toLowerCase();
  return s === "king";
}

function normalizeTitle(t) {
  const s = String(t || "Snooze Assessment");
  return s.replace(/\s*(?:\u2013|-)\s*3\s*simple\s*decisions\s*$/i, "").trim();
}

function isBudgetQuestion(q) {
  const id = String(q?.id || "").toLowerCase();
  const text = String(q?.text || "").toLowerCase();
  return (
    id === "budget" ||
    id === "budgetmax" ||
    id === "priceceiling" ||
    text.includes("budget") ||
    text.includes("price range") ||
    text.includes("price ceiling")
  );
}

function isSizeQuestion(q) {
  const id = String(q?.id || "").toLowerCase();
  const text = String(q?.text || "").toLowerCase();
  return id === "size" || text.includes("what size") || text.includes("mattress size");
}

function isBaseQuestion(q) {
  const id = String(q?.id || "").toLowerCase();
  const text = String(q?.text || "").toLowerCase();

  return (
    id === "basetype" ||
    id === "base" ||
    id === "baseselection" ||
    id === "foundation" ||
    text.includes("base setup") ||
    text.includes("platform base") ||
    text.includes("adjustable base") ||
    text.includes("mattress only") ||
    text.includes("no base")
  );
}

function isMotionQuestion(q) {
  const id = String(q?.id || "").toLowerCase();
  const text = String(q?.text || "").toLowerCase();

  return (
    id === "motionmode" ||
    id === "motion" ||
    text.includes("motion style") ||
    text.includes("standard motion") ||
    text.includes("half split motion") ||
    text.includes("full split motion") ||
    text.includes("for motion")
  );
}

function normalizeOptionText(option) {
  return String(option || "")
    .trim()
    .replace(/\s+/g, " ");
}

function canonicalizeQuestion(q) {
  if (!q) return null;

  if (isSizeQuestion(q)) {
    return {
      ...q,
      ...CANONICAL_SIZE_QUESTION,
    };
  }

  if (isBaseQuestion(q)) {
    return {
      ...q,
      ...CANONICAL_BASE_QUESTION,
    };
  }

  if (isMotionQuestion(q)) {
    return {
      ...q,
      ...CANONICAL_MOTION_QUESTION,
    };
  }

  return q;
}

function buildQuestionFlow(list = []) {
  const source = Array.isArray(list) ? list.map(canonicalizeQuestion).filter(Boolean) : [];

  let sizeQuestion = null;
  let baseQuestion = null;
  let motionQuestion = null;
  const rest = [];

  for (const q of source) {
    if (!sizeQuestion && q.id === "size") {
      sizeQuestion = { ...CANONICAL_SIZE_QUESTION, ...q };
      continue;
    }

    if (!baseQuestion && q.id === "baseType") {
      baseQuestion = { ...CANONICAL_BASE_QUESTION, ...q };
      continue;
    }

    if (!motionQuestion && q.id === "motionMode") {
      motionQuestion = { ...CANONICAL_MOTION_QUESTION, ...q };
      continue;
    }

    if (q.id === "size" || q.id === "baseType" || q.id === "motionMode") {
      continue;
    }

    rest.push(q);
  }

  const cleanedRest = rest.filter(
    (q) => !isSizeQuestion(q) && !isBaseQuestion(q) && !isMotionQuestion(q)
  );

  return [
    sizeQuestion || CANONICAL_SIZE_QUESTION,
    baseQuestion || CANONICAL_BASE_QUESTION,
    motionQuestion || CANONICAL_MOTION_QUESTION,
    ...cleanedRest,
  ];
}

function QuestionChoice({ label, selected, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      data-assessment-choice="true"
      data-selected={selected ? "true" : "false"}
      className="assessment-choice"
    >
      <span className="min-w-0 font-bold text-slate-900">{label}</span>
      <span className="assessment-choice-mark" aria-hidden="true">
        {selected ? <Check className="h-4 w-4" strokeWidth={3} /> : null}
      </span>
    </button>
  );
}

function MotionOptionCard({ option, selected, disabled, disabledReason, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      data-assessment-motion-choice="true"
      data-selected={selected ? "true" : "false"}
      className="assessment-motion-choice"
    >
      <div className="aspect-[16/6] w-full overflow-hidden bg-slate-50">
        <img
          src={option.image}
          alt={option.label}
          className="h-full w-full object-contain"
          loading="lazy"
          decoding="async"
        />
      </div>

      <div className="p-2.5">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[0.92rem] font-bold text-slate-900">{option.label}</span>
          <span className="assessment-choice-mark" aria-hidden="true">
            {selected ? <Check className="h-4 w-4" strokeWidth={3} /> : null}
          </span>
        </div>

        <p className="text-xs leading-5 text-gray-600">{option.description}</p>

        {disabled && disabledReason ? (
          <p className="mt-2 text-xs font-medium text-amber-700">{disabledReason}</p>
        ) : null}
      </div>
    </button>
  );
}

function buildQuestionSpeech(question) {
  if (!question) return "";

  if (question.id === "size") return "What size are you shopping for?";
  if (question.id === "baseType") return "What kind of base setup do you want?";
  if (question.id === "motionMode") return "Choose your motion style.";

  return String(question.text || "").trim();
}

function questionSectionLabel(question) {
  if (!question) return "Snooze Assessment";

  switch (question.id) {
    case "size":
      return "Sleep setup";
    case "baseType":
    case "motionMode":
      return "Base and motion";
    case "sleepPartner":
      return "Sleep profile";
    case "sleepPosition":
      return "Body support";
    case "temperature":
      return "Cooling and comfort";
    case "firmness":
      return "Feel preference";
    default:
      return "Assessment";
  }
}

function AssessmentCoachRail({ displayTitle, shouldReduceMotion, voiceBlocked = false }) {
  return (
    <aside
      data-assessment-coach="true"
      className="assessment-coach flex min-h-0 flex-col overflow-hidden rounded-[28px] p-5"
    >
      <ShowroomEyebrow className="text-[0.72rem]">{displayTitle}</ShowroomEyebrow>
      <h1 className="mt-2 text-[2.25rem] font-black leading-[0.94] tracking-tight text-slate-900 xl:text-[2.55rem]">
        One question at a time.
      </h1>
      <div className="mt-3 text-[0.98rem] font-semibold leading-6 text-slate-600">
        <p>Answer what feels most like you.</p>
        <SessionGuide surface="assessment" linkLabel="Help with firmness" />
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center pb-14 pt-3 lg:pb-16">
        <div className="relative flex max-h-full items-center justify-center">
          <div
            className="absolute inset-0 rounded-full opacity-25 blur-3xl"
            style={{ background: BRAND.primary }}
            aria-hidden="true"
          />
          <motion.img
            data-assessment-snoozer="true"
            src="/snoozer-avatar.png"
            alt="Snoozer"
            className="relative aspect-square w-[clamp(204px,26vh,236px)] rounded-full object-cover shadow-xl"
            animate={shouldReduceMotion ? undefined : { y: [0, -4, 0] }}
            transition={shouldReduceMotion ? undefined : { duration: 3, repeat: Infinity }}
            loading="eager"
            decoding="async"
          />
        </div>
      </div>

      {voiceBlocked ? (
        <div className="mt-2.5 text-xs font-semibold text-amber-700">
          Tap again to enable Snoozer voice.
        </div>
      ) : null}
    </aside>
  );
}

export default function Assessment() {
  const shouldReduceMotion = useReducedMotion();
  const [title, setTitle] = useState("Snooze Assessment");
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [skipped, setSkipped] = useState({});
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [halfwayAwarded, setHalfwayAwarded] = useState(false);
  const [completeAwarded, setCompleteAwarded] = useState(false);

  const [step, setStep] = useState(0);

  const navigate = useNavigate();
  const {
    muted,
    replay,
    noteUserInteraction,
    say,
    sayScript,
    interruptCurrent,
    setMuted,
    voiceState,
  } = useShowroomHud();

  const shopperId = useMemo(() => {
    return getShopperId() || "guest";
  }, []);

  const { setAssessment, setAssessmentSummary } = useStore();

  const introSpokenRef = useRef(false);
  const submitTriggeredRef = useRef(false);
  const mountedRef = useRef(true);
  const questionsLoadedRef = useRef(false);
  const lastQuestionVoiceKeyRef = useRef("");
  const introTimerRef = useRef(null);
  const questionTimerRef = useRef(null);
  const progressTimerRef = useRef(null);
  const submitTimerRef = useRef(null);
  const resultsTransitionTimerRef = useRef(null);
  const introCompletedAtRef = useRef(0);

  const REQUIRED_IDS = useMemo(
    () =>
      new Set([
        "size",
        "baseType",
        "motionMode",
        "sleepPartner",
        "sleepPosition",
        "temperature",
        "firmness",
      ]),
    []
  );

  const clearTimer = (ref) => {
    if (ref.current) {
      window.clearTimeout(ref.current);
      ref.current = null;
    }
  };

  const cancelAssessmentVoice = useCallback(() => {
    clearTimer(questionTimerRef);
    return interruptCurrent?.({
      preserveQueue: false,
      reason: "assessment-question-change",
      fadeMs: 0,
    });
  }, [interruptCurrent]);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      clearTimer(introTimerRef);
      clearTimer(questionTimerRef);
      clearTimer(progressTimerRef);
      clearTimer(submitTimerRef);
      clearTimer(resultsTransitionTimerRef);
    };
  }, []);

  const speak = useCallback(
    async (
      text,
      {
        force = false,
        calm = false,
        ttlMs,
        state = "speaking",
        priority = force ? "high" : "normal",
        scriptKey = "",
      } = {}
    ) => {
      const phrase = String(text || "").trim();
      if (!phrase || muted) return null;

      const payload = {
        speech: phrase,
        captions: phrase,
        state,
        priority,
        ttlMs: ttlMs || (calm ? 6500 : 5000),
        voiceStyle: calm ? "calm" : "default",
        actions: [],
        replaceCurrent: force,
      };

      if (scriptKey) {
        return sayScript({
          scriptKey,
          shopperId,
          fallback: payload,
          overrides: payload,
        });
      }

      return say(payload);
    },
    [muted, say, sayScript, shopperId]
  );

  const isRequired = (q) => {
    if (!q) return false;
    if (q.required === true) return true;
    return REQUIRED_IDS.has(q.id);
  };

  const shouldShowQuestion = (q) => {
    if (!q) return false;

    if (q.id === "motionMode") {
      return answers.baseType === "Adjustable Base";
    }

    if (!q.dependsOn) return true;

    const { question, value } = q.dependsOn;
    return answers[question] === value;
  };

  const visibleQuestions = useMemo(
    () => (Array.isArray(questions) ? questions.filter(shouldShowQuestion) : []),
    [questions, answers]
  );

  useEffect(() => {
    if (!visibleQuestions.length) return;
    setStep((s) => clamp(s, 0, visibleQuestions.length - 1));
  }, [visibleQuestions.length]);

  const current = visibleQuestions[step] || null;

  const isDoneOrSkipped = (q) => {
    if (!q) return true;
    if (skipped[q.id]) return true;
    return isAnswered(q, answers[q.id]);
  };

  const progress = useMemo(() => {
    const vis = visibleQuestions.length || 1;
    const done = visibleQuestions.reduce((n, q) => (isDoneOrSkipped(q) ? n + 1 : n), 0);
    return Math.round((done / vis) * 100);
  }, [visibleQuestions, answers, skipped]);

  const doneCount = useMemo(() => {
    return visibleQuestions.reduce((n, q) => (isDoneOrSkipped(q) ? n + 1 : n), 0);
  }, [visibleQuestions, answers, skipped]);

  const halfwayMark = Math.max(1, Math.floor((visibleQuestions.length || 1) / 2));

  useEffect(() => {
    if (answers.baseType !== "Adjustable Base" && answers.motionMode) {
      setAnswers((prev) => {
        const next = { ...prev };
        delete next.motionMode;
        return next;
      });
    }
  }, [answers.baseType, answers.motionMode]);

  useEffect(() => {
    const size = answers.size;
    const motion = answers.motionMode;

    if (!motion) return;

    const m = String(motion).toLowerCase();

    if (m.includes("half split") && !isHalfSplitAllowed(size)) {
      setAnswers((prev) => {
        const next = { ...prev };
        delete next.motionMode;
        return next;
      });
      clearTimer(questionTimerRef);
      speak("Half split is only available in Queen or King.", {
        force: true,
        calm: true,
        priority: "normal",
        state: "warning",
        scriptKey: "assessment.motion.half_split_invalid",
      });
    }

    if (m.includes("full split") && !isFullSplitAllowed(size)) {
      setAnswers((prev) => {
        const next = { ...prev };
        delete next.motionMode;
        return next;
      });
      clearTimer(questionTimerRef);
      speak("Full split is only available in King.", {
        force: true,
        calm: true,
        priority: "normal",
        state: "warning",
        scriptKey: "assessment.motion.full_split_invalid",
      });
    }
  }, [answers.size, answers.motionMode, speak]);

  useEffect(() => {
    if (!current?.text) return;
    if (loading) return;
    if (submitting) return;
    if (!questionsLoadedRef.current) return;

    const speechText = buildQuestionSpeech(current);
    const voiceKey = `${current.id}::${step}::${speechText}`;

    if (lastQuestionVoiceKeyRef.current === voiceKey) return;

    const now = Date.now();
    const sinceIntro = introCompletedAtRef.current
      ? now - introCompletedAtRef.current
      : Number.POSITIVE_INFINITY;

    const delayMs =
      step === 0 && introCompletedAtRef.current
        ? Math.max(900, 1400 - sinceIntro)
        : 500;

    clearTimer(questionTimerRef);
    questionTimerRef.current = window.setTimeout(() => {
      lastQuestionVoiceKeyRef.current = voiceKey;
      speak(speechText, {
        force: true,
        calm: current.id === "motionMode",
        ttlMs: current.id === "motionMode" ? 6000 : 5000,
      });
    }, delayMs);

    return () => clearTimer(questionTimerRef);
  }, [current?.id, current?.text, step, loading, submitting, speak]);

  useEffect(() => {
    let cancelled = false;

    async function loadQuestions() {
      setLoading(true);
      setFetchError("");

      try {
        const data = await getAssessmentQuestions();
        if (cancelled || !mountedRef.current) return;

        const incomingTitle =
          data && typeof data === "object" && data.title ? String(data.title) : null;

        let list = [];
        if (Array.isArray(data?.questions)) list = data.questions;
        else if (Array.isArray(data)) list = data;

        const filteredList = Array.isArray(list) ? list.filter((q) => !isBudgetQuestion(q)) : [];

        if (incomingTitle) {
          setTitle(incomingTitle || "Snooze Assessment");
        }

        if (!filteredList.length) {
          setQuestions(
            buildQuestionFlow([
              CANONICAL_SIZE_QUESTION,
              CANONICAL_BASE_QUESTION,
              CANONICAL_MOTION_QUESTION,
              {
                id: "sleepPartner",
                text: "Do you share the bed with a partner?",
                options: ["Yes", "No"],
                required: true,
              },
              {
                id: "sleepPosition",
                text: "What position do you sleep in most?",
                options: ["Side", "Back", "Stomach", "Combination"],
                required: true,
              },
              {
                id: "temperature",
                text: "Do you sleep hot, cool, or somewhere in the middle?",
                options: ["Hot", "Neutral", "Cool"],
                required: true,
              },
              {
                id: "firmness",
                text: "What feel sounds best to you?",
                options: ["Soft", "Medium", "Firm"],
                required: true,
              },
            ])
          );
        } else {
          setQuestions(buildQuestionFlow(filteredList));
        }

        questionsLoadedRef.current = true;
      } catch (err) {
        console.error("Failed to load assessment questions:", err);
        if (cancelled || !mountedRef.current) return;
        setFetchError(
          String(err?.message || "The assessment questions could not be loaded. Please try again.")
        );
        questionsLoadedRef.current = false;
      } finally {
        if (!cancelled && mountedRef.current) {
          setLoading(false);
        }
      }
    }

    loadQuestions();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    if (fetchError) return;
    if (!questionsLoadedRef.current) return;
    if (introSpokenRef.current) return;

    introSpokenRef.current = true;
    lastQuestionVoiceKeyRef.current = "";

    clearTimer(introTimerRef);
    clearTimer(questionTimerRef);

    introTimerRef.current = window.setTimeout(async () => {
      await speak("Let's begin.", {
        force: true,
        calm: true,
        ttlMs: 4000,
        scriptKey: "assessment.intro",
      });
      introCompletedAtRef.current = Date.now();
    }, 900);

    return () => clearTimer(introTimerRef);
  }, [loading, fetchError, speak]);

  useEffect(() => {
    if (!visibleQuestions.length) return;
    if (submitTriggeredRef.current || submitting) return;

    if (!halfwayAwarded && doneCount >= halfwayMark) {
      setHalfwayAwarded(true);
      clearTimer(progressTimerRef);
      progressTimerRef.current = window.setTimeout(() => {
        speak("Nice progress.", {
          calm: true,
          ttlMs: 3500,
          state: "celebrate",
          scriptKey: "assessment.progress.halfway",
        });
      }, 350);
    }

    if (!completeAwarded && doneCount === visibleQuestions.length) {
      setCompleteAwarded(true);
      clearTimer(progressTimerRef);
      progressTimerRef.current = window.setTimeout(() => {
        speak("Assessment complete.", {
          calm: true,
          ttlMs: 3500,
          state: "celebrate",
          scriptKey: "assessment.complete",
        });
      }, 350);
    }
  }, [
    doneCount,
    halfwayMark,
    visibleQuestions.length,
    halfwayAwarded,
    completeAwarded,
    speak,
    submitting,
  ]);

  const setSkip = (qid, val) => {
    setSkipped((prev) => {
      const next = { ...prev };
      if (val) next[qid] = true;
      else delete next[qid];
      return next;
    });
  };

  const goToNextOrSubmit = (questionIndex) => {
    const lastIndex = Math.max(0, visibleQuestions.length - 1);

    if (questionIndex >= lastIndex) {
      if (!submitTriggeredRef.current) {
        submitTriggeredRef.current = true;
        clearTimer(submitTimerRef);
        submitTimerRef.current = window.setTimeout(() => {
          handleSubmit();
        }, 220);
      }
      return;
    }

    window.setTimeout(() => {
      setStep((s) => clamp(Math.max(s, questionIndex) + 1, 0, lastIndex));
    }, 180);
  };

  const handleSingleSelect = (qid, value) => {
    noteUserInteraction?.();
    cancelAssessmentVoice();

    const questionIndex = visibleQuestions.findIndex((q) => q.id === qid);

    setAnswers((prev) => {
      const next = { ...prev, [qid]: value };

      if (qid === "baseType" && value !== "Adjustable Base") {
        delete next.motionMode;
      }

      return next;
    });

    setSkip(qid, false);
    goToNextOrSubmit(questionIndex);
  };

  const handleMultiToggle = (qid, option) => {
    noteUserInteraction?.();
    clearTimer(questionTimerRef);

    setAnswers((prev) => {
      const currentArr = Array.isArray(prev[qid]) ? prev[qid] : [];
      const normalized = normalizeOptionText(option);
      const exists = currentArr.includes(normalized);
      const nextArr = exists
        ? currentArr.filter((x) => x !== normalized)
        : [...currentArr, normalized];
      return { ...prev, [qid]: nextArr };
    });
    setSkip(qid, false);
  };

  const handleSkipCurrent = () => {
    noteUserInteraction?.();
    cancelAssessmentVoice();

    if (!current) return;
    if (isRequired(current)) return;

    setSkip(current.id, true);
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[current.id];
      return next;
    });

    goToNextOrSubmit(step);
  };

  const handleBack = () => {
    noteUserInteraction?.();
    cancelAssessmentVoice();
    submitTriggeredRef.current = false;
    clearTimer(resultsTransitionTimerRef);
    setStep((s) => clamp(s - 1, 0, Math.max(0, visibleQuestions.length - 1)));
  };

  const currentIsMultiQuestion = isMultiQuestion(current);
  const currentCanAdvance = isDoneOrSkipped(current);
  const showNextButton =
    Boolean(current) && currentIsMultiQuestion && step < visibleQuestions.length - 1;

  const handleAdvanceCurrent = () => {
    noteUserInteraction?.();
    if (!current || !currentCanAdvance || !showNextButton) return;
    cancelAssessmentVoice();
    goToNextOrSubmit(step);
  };

  const canFinish = useMemo(() => {
    if (!visibleQuestions.length) return false;
    return visibleQuestions.every((q) => isDoneOrSkipped(q));
  }, [visibleQuestions, answers, skipped]);

  const buildCleanAnswers = () => {
    const out = {};
    for (const [k, v] of Object.entries(answers || {})) {
      if (skipped[k]) continue;
      if (v == null) continue;
      if (typeof v === "string" && v.trim() === "") continue;
      if (Array.isArray(v) && v.length === 0) continue;
      out[k] = v;
    }

    if (out.baseType !== "Adjustable Base") {
      delete out.motionMode;
    }

    return out;
  };

  const handleSubmit = async () => {
    if (submitting) return;
    let shouldResetSubmitting = true;

    try {
      emitDeviceAssessmentSubmission(true, { reason: "assessmentSubmission" });
      submitTriggeredRef.current = true;
      setSubmitting(true);
      clearTimer(progressTimerRef);
      clearTimer(resultsTransitionTimerRef);
      await cancelAssessmentVoice();

      const cleaned = buildCleanAnswers();
      const savingJob = await speak("Saving your results.", {
        force: true,
        calm: true,
        state: "thinking",
        priority: "normal",
        ttlMs: 2600,
        scriptKey: "assessment.saving",
      });

      await saveAssessment(shopperId || "guest", cleaned);
      void refreshRewardsState({ force: true });

      const summary = buildAssessmentSummary(cleaned, visibleQuestions);

      if (typeof setAssessment === "function") setAssessment(cleaned);
      if (typeof setAssessmentSummary === "function") setAssessmentSummary(summary);

      const transitionMs = Math.max(
        2200,
        Math.min((Number(savingJob?.ttlMs) || 2600) + 500, 3800)
      );

      resultsTransitionTimerRef.current = window.setTimeout(() => {
        navigate("/results", {
          state: {
            results: cleaned,
            assessment: cleaned,
            assessmentSummary: summary,
          },
        });
      }, transitionMs);
      shouldResetSubmitting = false;
    } catch (err) {
      console.error("Submit failed:", err);
      submitTriggeredRef.current = false;
      alert("We couldn't save your assessment. Please try again.");
    } finally {
      if (shouldResetSubmitting && mountedRef.current) {
        setSubmitting(false);
      }
      emitDeviceAssessmentSubmission(false, { reason: "assessmentSubmission" });
    }
  };

  const replayCurrentQuestion = async () => {
    noteUserInteraction?.();
    if (!current?.text) return;
    lastQuestionVoiceKeyRef.current = "";
    await cancelAssessmentVoice();
    await replay?.();
    await speak(buildQuestionSpeech(current), { force: true, calm: current.id === "motionMode" });
  };

  const motionCards = useMemo(() => {
    const size = String(answers.size || "").toLowerCase();

    return MOTION_OPTIONS.map((opt) => {
      const labelLower = opt.label.toLowerCase();

      if (labelLower.includes("half split") && !isHalfSplitAllowed(size)) {
        return {
          ...opt,
          disabled: true,
          disabledReason: "Available in Queen or King",
        };
      }

      if (labelLower.includes("full split") && !isFullSplitAllowed(size)) {
        return {
          ...opt,
          disabled: true,
          disabledReason: "Available in King",
        };
      }

      return {
        ...opt,
        disabled: false,
        disabledReason: "",
      };
    });
  }, [answers.size]);

  const displayTitle = normalizeTitle(title);
  const currentIsMotionQuestion = current?.id === "motionMode";
  const currentSection = questionSectionLabel(current);

  if (loading) {
    return (
      <ShowroomPageShell
        data-assessment-shell="true"
        data-assessment-loading="true"
        className="assessment-shell h-[100dvh] min-h-0 overflow-hidden pb-2 pt-1 md:pb-3 md:pt-1.5"
      >
        <ShowroomTopRail className="assessment-top-rail flex-none justify-center !pt-0">
          <ShowroomBrandMark
            imageSrc={welcomeBrandMarkSrc}
            imageClassName="w-[148px] md:w-[166px]"
          />
        </ShowroomTopRail>

        <div className="mx-auto flex min-h-0 w-full max-w-[1340px] flex-1 px-3 pt-1 md:px-5 md:pt-1.5">
          <ShowroomFrame className="h-full min-h-0 w-full p-3 md:p-3.5">
            <div
              data-assessment-layout="true"
              className="grid h-full min-h-0 gap-3 lg:grid-cols-[276px_minmax(0,1fr)] xl:grid-cols-[296px_minmax(0,1fr)]"
            >
              <AssessmentCoachRail
                displayTitle="Snooze Assessment"
                shouldReduceMotion={shouldReduceMotion}
              />

              <section
                data-assessment-question-panel="true"
                aria-busy="true"
                className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-[28px] border border-white/80 bg-white/96 p-4 shadow-[0_18px_44px_rgba(45,71,136,0.08)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#d9e4ff] bg-[#eef3ff] px-3 py-1.5 text-xs font-black uppercase tracking-[0.18em] text-[#2f57e8]">
                    <ClipboardList className="h-3.5 w-3.5" />
                    Snooze Assessment
                  </div>
                  <div
                    data-assessment-question-count="true"
                    className="rounded-full border border-[#d9e4ff] bg-[#f7faff] px-3 py-2 text-xs font-black uppercase tracking-[0.14em] text-[#2f57e8]"
                  >
                    Preparing
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-label="Assessment progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={0}
                  className="mt-4 h-2 w-full rounded-full bg-[#dfe8fb]"
                >
                  <div
                    className="h-2 w-0 rounded-full"
                    style={{ background: BRAND.primary }}
                    aria-hidden="true"
                  />
                </div>

                <div className="mt-3 min-h-0 flex-1">
                  <div className="assessment-question-card flex h-full min-h-0 flex-col rounded-[26px] p-4 shadow-sm">
                    <span className="w-fit rounded-full bg-white px-3 py-1.5 text-xs font-extrabold uppercase tracking-[0.16em] text-slate-500">
                      Getting ready
                    </span>
                    <div className="flex min-h-0 flex-1 flex-col justify-center">
                      <div role="status" aria-live="polite">
                        <h2 className="text-[1.78rem] font-black leading-tight text-slate-900">
                          Preparing your first question…
                        </h2>
                        <p className="mt-3 max-w-xl text-base font-semibold leading-7 text-slate-600">
                          Snoozer is loading your guided assessment. Your answers will appear here in a moment.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between border-t border-slate-200 pt-2.5">
                  <Button type="button" variant="outline" disabled className="rounded-[18px] px-5 py-4 text-base font-extrabold">
                    Back
                  </Button>
                </div>
              </section>
            </div>
          </ShowroomFrame>
        </div>
      </ShowroomPageShell>
    );
  }

  if (fetchError) {
    return (
      <ShowroomPageShell
        data-assessment-shell="true"
        data-assessment-error="true"
        className="assessment-shell h-[100dvh] min-h-0 overflow-hidden pb-2 pt-1 md:pb-3 md:pt-1.5"
      >
        <ShowroomTopRail className="assessment-top-rail flex-none justify-center !pt-0">
          <ShowroomBrandMark
            imageSrc={welcomeBrandMarkSrc}
            imageClassName="w-[148px] md:w-[166px]"
          />
        </ShowroomTopRail>

        <div className="mx-auto flex min-h-0 w-full max-w-[1340px] flex-1 px-3 pt-1 md:px-5 md:pt-1.5">
          <ShowroomFrame className="h-full min-h-0 w-full p-3 md:p-3.5">
            <div
              data-assessment-layout="true"
              className="grid h-full min-h-0 gap-3 lg:grid-cols-[276px_minmax(0,1fr)] xl:grid-cols-[296px_minmax(0,1fr)]"
            >
              <AssessmentCoachRail
                displayTitle="Snooze Assessment"
                shouldReduceMotion={shouldReduceMotion}
              />

              <section
                data-assessment-question-panel="true"
                className="flex h-full min-h-0 min-w-0 flex-col justify-center overflow-hidden rounded-[28px] border border-white/80 bg-white/96 p-6 shadow-[0_18px_44px_rgba(45,71,136,0.08)] md:p-8"
              >
                <div role="alert" className="mx-auto w-full max-w-2xl">
                  <ShowroomEyebrow>Snooze Assessment</ShowroomEyebrow>
                  <h2 className="mt-3 text-4xl font-black tracking-tight text-slate-900">
                    We couldn’t load the assessment right now.
                  </h2>
                  <div className="mt-5 rounded-[24px] border border-red-200 bg-red-50 p-5 font-semibold text-red-700">
                    {fetchError}
                  </div>
                  <div className="mt-5">
                    <Button onClick={() => window.location.reload()}>Try Again</Button>
                  </div>
                </div>
              </section>
            </div>
          </ShowroomFrame>
        </div>
      </ShowroomPageShell>
    );
  }

  return (
    <ShowroomPageShell
      data-assessment-shell="true"
      className="assessment-shell h-[100dvh] min-h-0 overflow-hidden pb-2 pt-1 md:pb-3 md:pt-1.5"
    >
      <ShowroomTopRail className="assessment-top-rail flex-none justify-center !pt-0">
        <ShowroomBrandMark
          imageSrc={welcomeBrandMarkSrc}
          imageClassName="w-[148px] md:w-[166px]"
        />
      </ShowroomTopRail>

      <div className="mx-auto flex min-h-0 w-full max-w-[1340px] flex-1 px-3 pt-1 md:px-5 md:pt-1.5">
        <ShowroomFrame className="h-full min-h-0 w-full p-3 md:p-3.5">
          <div
            data-assessment-layout="true"
            className="grid h-full min-h-0 gap-3 lg:grid-cols-[276px_minmax(0,1fr)] xl:grid-cols-[296px_minmax(0,1fr)]"
          >
            <AssessmentCoachRail
              displayTitle={displayTitle}
              shouldReduceMotion={shouldReduceMotion}
              voiceBlocked={voiceState?.blocked}
            />

            <section
              data-assessment-question-panel="true"
              className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-[28px] border border-white/80 bg-white/96 p-4 shadow-[0_18px_44px_rgba(45,71,136,0.08)] md:p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#d9e4ff] bg-[#eef3ff] px-3 py-1.5 text-xs font-black uppercase tracking-[0.18em] text-[#2f57e8]">
                    <ClipboardList className="h-3.5 w-3.5" />
                    {currentSection}
                  </div>
                </div>

                <div
                  data-assessment-question-count="true"
                  className="rounded-full border border-[#d9e4ff] bg-[#f7faff] px-3 py-2 text-xs font-black uppercase tracking-[0.14em] text-[#2f57e8]"
                >
                  Question {Math.min(step + 1, visibleQuestions.length || 1)} of {visibleQuestions.length || 1}
                </div>
              </div>

              <div
                role="progressbar"
                aria-label="Assessment progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                className="mt-4 h-2 w-full rounded-full bg-[#dfe8fb]"
              >
                <div
                  className="h-2 rounded-full transition-all motion-reduce:transition-none"
                  style={{ width: `${progress}%`, background: BRAND.primary }}
                  aria-hidden="true"
                />
              </div>

              <div className="mt-3 min-h-0 flex-1">
                <AnimatePresence mode="wait">
                  {current ? (
                    <motion.div
                      key={current.id}
                      data-assessment-question-id={current.id}
                      initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: -10 }}
                      transition={{ duration: shouldReduceMotion ? 0 : 0.25 }}
                      className="flex h-full min-h-0 flex-col"
                    >
                      <div className="assessment-question-card min-h-0 flex-1 overflow-hidden rounded-[26px] p-4 shadow-sm md:p-4">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="rounded-full bg-white px-3 py-1.5 text-xs font-extrabold uppercase tracking-[0.16em] text-slate-500">
                            {isRequired(current) ? "Required" : "Optional"}
                          </span>
                          {!isRequired(current) ? (
                            <button
                              type="button"
                              onClick={handleSkipCurrent}
                              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-50"
                            >
                              Skip this
                            </button>
                          ) : null}
                        </div>

                        <h2 className="mt-2 text-[1.6rem] font-black leading-tight text-slate-900 md:text-[1.78rem]">
                          {current.text}
                        </h2>

                        <div className="mt-3">
                          {currentIsMotionQuestion ? (
                            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                              {motionCards.map((opt) => {
                                const selected = answers[current.id] === opt.label;

                                return (
                                  <MotionOptionCard
                                    key={opt.label}
                                    option={opt}
                                    selected={selected}
                                    disabled={opt.disabled}
                                    disabledReason={opt.disabledReason}
                                    onClick={() => {
                                      if (opt.disabled) return;
                                      handleSingleSelect(current.id, opt.label);
                                    }}
                                  />
                                );
                              })}
                            </div>
                          ) : Array.isArray(current.options) && current.options.length > 0 ? (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {isMultiQuestion(current)
                                ? current.options.map((opt) => {
                                    const normalizedOpt = normalizeOptionText(opt);
                                    const selected = Array.isArray(answers[current.id])
                                      ? answers[current.id].includes(normalizedOpt)
                                      : false;

                                    return (
                                      <QuestionChoice
                                        key={normalizedOpt}
                                        label={normalizedOpt}
                                        selected={selected}
                                        onClick={() =>
                                          handleMultiToggle(current.id, normalizedOpt)
                                        }
                                      />
                                    );
                                  })
                                : current.options.map((opt) => {
                                    const normalizedOpt = normalizeOptionText(opt);
                                    const selected = answers[current.id] === normalizedOpt;

                                    return (
                                      <QuestionChoice
                                        key={normalizedOpt}
                                        label={normalizedOpt}
                                        selected={selected}
                                        onClick={() =>
                                          handleSingleSelect(current.id, normalizedOpt)
                                        }
                                      />
                                    );
                                  })}
                            </div>
                          ) : (
                            <label className="flex items-center gap-3 rounded-[22px] border border-[#b8cbff] bg-white px-5 py-3.5 shadow-sm">
                              <LockKeyhole className="h-5 w-5 text-slate-400" />
                              <input
                                type="text"
                                name={current.id}
                                value={answers[current.id] || ""}
                                onChange={(e) =>
                                  setAnswers((prev) => ({
                                    ...prev,
                                    [current.id]: e.target.value,
                                  }))
                                }
                                placeholder="Type your answer"
                                className="w-full bg-transparent text-lg font-semibold text-slate-900 outline-none placeholder:text-slate-400"
                              />
                            </label>
                          )}
                        </div>
                      </div>

                      {isRequired(current) &&
                      !isAnswered(current, answers[current.id]) &&
                      !skipped[current.id] ? (
                        <p className="mt-2 text-sm font-medium text-slate-500">
                          Choose an option to continue.
                        </p>
                      ) : null}
                    </motion.div>
                  ) : (
                    <motion.div
                      key="empty"
                      initial={shouldReduceMotion ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="rounded-[28px] border border-slate-200 bg-slate-50 p-6 text-gray-600"
                    >
                      We are getting your Snooze Assessment ready.
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-2.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBack}
                  disabled={step === 0 || submitting}
                  className="rounded-[18px] px-5 py-4 text-base font-extrabold"
                >
                  Back
                </Button>

                {step === visibleQuestions.length - 1 ? (
                  <Button
                    type="button"
                    onClick={handleSubmit}
                    disabled={!canFinish || submitting}
                    className="rounded-[18px] px-6 py-4 text-base font-extrabold text-white"
                    style={{
                      background: canFinish ? BRAND.primary : "#D1D5DB",
                      cursor: canFinish ? "pointer" : "not-allowed",
                    }}
                  >
                    {submitting ? "Saving your results..." : "Finish & View Results"}
                  </Button>
                ) : showNextButton ? (
                  <Button
                    type="button"
                    onClick={handleAdvanceCurrent}
                    disabled={!currentCanAdvance || submitting}
                    className="rounded-[18px] px-6 py-4 text-base font-extrabold text-white"
                    style={{
                      background: currentCanAdvance ? BRAND.primary : "#D1D5DB",
                      cursor: currentCanAdvance ? "pointer" : "not-allowed",
                    }}
                  >
                    Next
                  </Button>
                ) : (
                  <div className="w-[168px]" aria-hidden="true" />
                )}
              </div>
            </section>
          </div>
        </ShowroomFrame>
      </div>
    </ShowroomPageShell>
  );
}


