import SessionGuide from "@/components/JourneySessionGuide";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { ArrowLeft, Check } from "lucide-react";
import { getAssessmentQuestions, saveAssessment } from "@/lib/api";
import { emitDeviceAssessmentSubmission } from "@/device/deviceActivityTracker";
import { refreshRewardsState } from "@/state/rewardsStore";
import { useStore } from "@/lib/useStore";
import { useShowroomHud } from "@/lib/snoozer/hud/useShowroomHud";
import { getShopperId } from "@/state/sessionStore";
import { ShowroomPageShell } from "@/components/showroom/ShowroomPrimitives";

const SIZE_OPTIONS = ["Twin", "Full", "Queen", "King"];
const BASE_OPTIONS = ["Mattress Only", "Platform Base", "Adjustable Base"];

const MOTION_OPTIONS = [
  {
    label: "Standard Motion",
    image: "/standard-motion.png",
    description: "The whole bed moves together.",
  },
  {
    label: "Half Split Motion",
    image: "/half-split-motion.png",
    description: "Each side’s head adjusts separately. The foot moves together.",
  },
  {
    label: "Full Split Motion",
    image: "/full-split-motion.png",
    description: "Each side adjusts independently from head to foot.",
  },
];

const CANONICAL_SIZE_QUESTION = {
  id: "size",
  text: "What mattress size are you shopping for?",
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
  text: "How would you like your bed to move?",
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

function MotionOptionCard({ option, selected, onClick }) {
  return (
    <button type="button" disabled={option.disabled} aria-pressed={selected}
      data-assessment-motion-choice="true" data-selected={selected ? "true" : "false"}
      className="assessment-motion-choice" onClick={onClick}>
      <img src={option.image} alt="" width="87" height="52" decoding="async" />
      <span className="assessment-motion-copy">
        <strong>{option.label}</strong>
        <span>{option.description}</span>
      </span>
      {option.disabled
        ? <span className="assessment-motion-eligibility">{option.disabledReason}</span>
        : <span className="assessment-choice-mark" aria-hidden="true">
            {selected ? <Check size={16} strokeWidth={3} /> : null}
          </span>}
    </button>
  );
}


function buildQuestionSpeech(question, size) {
  if (!question) return "";
  if (question.id === "size") return "Let’s start with bed size. " + question.text;
  if (question.id !== "motionMode") return question.text;

  if (isFullSplitAllowed(size)) {
    return "How would you like your bed to move? With King, you can move the whole bed together, adjust each side’s head separately, or move each side independently.";
  }
  if (isHalfSplitAllowed(size)) {
    return "How would you like your bed to move? With Queen, you can move the bed together or adjust each side’s head separately. Full Split Motion is available in King.";
  }
  return "How would you like your bed to move? With " + size + ", the whole bed moves together. Half Split Motion requires Queen or King.";
}

function AssessmentCoachRail({ caption, muted, onMute, onReplay, canReplay, voiceBlocked }) {
  return (
    <figure className="orientation-host assessment-host" data-assessment-coach="true">
      <div className="orientation-host__art assessment-host__art" data-assessment-snoozer="true">
        <img src="/snoozer-avatar.png" alt="Snoozer" width="1676" height="1676" decoding="async" />
      </div>
      <figcaption className="orientation-caption assessment-caption">
        <div className="orientation-caption__bar">
          <span>Snoozer</span>
          <div className="orientation-caption__controls">
            <button type="button" aria-label="Mute Snoozer" aria-pressed={muted} onClick={onMute}>
              {muted ? "Unmute" : "Mute"}
            </button>
            <button type="button" aria-label="Replay question" disabled={!canReplay} onClick={onReplay}>Replay</button>
          </div>
        </div>
        <p aria-live="polite" aria-atomic="true">{caption}</p>
        {voiceBlocked && canReplay ? <small>Tap Replay to hear Snoozer.</small> : null}
      </figcaption>
    </figure>
  );
}


export default function Assessment() {
  const shouldReduceMotion = useReducedMotion();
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
    currentJob,
    clearAll,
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

  const submitTriggeredRef = useRef(false);
  const mountedRef = useRef(true);
  const questionsLoadedRef = useRef(false);
  const lastQuestionVoiceKeyRef = useRef("");
  const advanceTimerRef = useRef(null);
  const questionTimerRef = useRef(null);
  const progressTimerRef = useRef(null);
  const submitTimerRef = useRef(null);
  const resultsTransitionTimerRef = useRef(null);
  const focusQuestion = useCallback((node) => node?.focus({ preventScroll: true }), []);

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
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer(advanceTimerRef);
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
        assessmentQuestion,
      } = {}
    ) => {
      const phrase = String(text || "").trim();
      if (!phrase) return null;

      const payload = {
        speech: phrase,
        captions: phrase,
        state,
        priority,
        ttlMs: ttlMs || (calm ? 6500 : 5000),
        voiceStyle: calm ? "calm" : "default",
        actions: [],
        replaceCurrent: force,
        metadata: { assessmentQuestion },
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
    [say, sayScript, shopperId]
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

  const questionSpeech = buildQuestionSpeech(current, answers.size);
  const questionId = current?.id;
  useEffect(() => {
    if (!questionSpeech || loading || submitting || !questionsLoadedRef.current) return;
    const voiceKey = questionId + "::" + questionSpeech;
    if (lastQuestionVoiceKeyRef.current === voiceKey) return;
    questionTimerRef.current = window.setTimeout(() => {
      lastQuestionVoiceKeyRef.current = voiceKey;
      void speak(questionSpeech, { force: true, assessmentQuestion: questionId,
        calm: questionId === "motionMode", ttlMs: questionId === "motionMode" ? 10500 : 5000 });
    }, 210);
    return () => clearTimer(questionTimerRef);
  }, [loading, questionId, questionSpeech, speak, submitting]);
  useEffect(() => {
    let cancelled = false;

    async function loadQuestions() {
      setLoading(true);
      setFetchError("");

      try {
        const data = await getAssessmentQuestions();
        if (cancelled || !mountedRef.current) return;


        let list = [];
        if (Array.isArray(data?.questions)) list = data.questions;
        else if (Array.isArray(data)) list = data;

        const filteredList = Array.isArray(list) ? list.filter((q) => !isBudgetQuestion(q)) : [];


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
          submitTimerRef.current = null;
          handleSubmit();
        }, 220);
      }
      return;
    }

    clearTimer(advanceTimerRef);
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      setStep(clamp(questionIndex + 1, 0, lastIndex));
    }, 180);
  };

  const handleSingleSelect = (qid, value) => {
    if (advanceTimerRef.current || submitTimerRef.current || submitting) return;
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
    clearTimer(submitTimerRef);
    clearTimer(advanceTimerRef);
    clearTimer(resultsTransitionTimerRef);
    setStep((s) => clamp(s - 1, 0, Math.max(0, visibleQuestions.length - 1)));
  };

  const currentIsMultiQuestion = isMultiQuestion(current);
  const currentCanAdvance = isDoneOrSkipped(current);
  const showNextButton =
    Boolean(current) && (currentIsMultiQuestion || !current.options?.length) && step < visibleQuestions.length - 1;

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
    if (!questionSpeech) return;
    clearTimer(questionTimerRef);
    lastQuestionVoiceKeyRef.current = questionId + "::" + questionSpeech;
    await clearAll?.();
    if (!mountedRef.current) return;
    noteUserInteraction?.();
    await speak(questionSpeech, { force: true, assessmentQuestion: questionId, calm: questionId === "motionMode" });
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

  const currentIsMotionQuestion = current?.id === "motionMode";
  const support = current?.id === "size"
    ? "We’ll use this to match mattress and base options."
    : currentIsMotionQuestion
      ? "You chose a " + answers.size + " mattress and an adjustable base."
      : "";
  const caption = loading ? "I’m getting your assessment ready."
    : fetchError ? "Try again when you’re ready."
      : submitting ? "Saving your results."
        : currentJob && currentJob.metadata?.assessmentQuestion === questionId
          ? currentJob.captions
          : questionSpeech;

  return (
    <ShowroomPageShell
      data-assessment-shell="true"
      data-assessment-loading={loading ? "true" : undefined}
      data-assessment-error={fetchError ? "true" : undefined}
      className="assessment-shell orientation-page assessment-page"
    >
      <div className="orientation-hero assessment-hero" data-assessment-layout="true">
        <AssessmentCoachRail caption={caption} muted={muted} onMute={() => setMuted(!muted)}
          onReplay={replayCurrentQuestion} canReplay={!loading && !fetchError && !submitting && !!current}
          voiceBlocked={voiceState?.blocked} />

        <section className="assessment-content" data-assessment-question-panel="true" aria-busy={loading || submitting}>
          <div className="assessment-meta">
            <strong>Sleep Assessment</strong>
            {!fetchError && <span data-assessment-question-count="true">
              {loading ? "Preparing" : <>Question {Math.min(step + 1, visibleQuestions.length || 1)} of {visibleQuestions.length || 1}</>}
            </span>}
          </div>

          {!fetchError && (
            <div role="progressbar" aria-label="Assessment progress" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={progress} className="assessment-progress">
              <div style={{ width: `${progress}%` }} aria-hidden="true" />
            </div>
          )}

          {loading ? (
            <div role="status" aria-live="polite" className="assessment-message">
              <h1>Preparing your first question…</h1>
            </div>
          ) : fetchError ? (
            <div role="alert" className="assessment-message">
              <h1>We couldn’t load the assessment right now.</h1>
              <p>{fetchError}</p>
              <button type="button" className="welcome-arrival__start" onClick={() => window.location.reload()}>Try Again</button>
            </div>
          ) : current ? (
            <>
              <AnimatePresence mode="wait">
                <motion.div key={current.id} data-assessment-question-id={current.id}
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={shouldReduceMotion ? undefined : { opacity: 0 }}
                  transition={{ duration: shouldReduceMotion ? 0 : 0.14 }}>
                  <h1 tabIndex={-1} ref={focusQuestion}>{current.text}</h1>
                  {support && <p className="assessment-support">{support}</p>}
                  {currentIsMultiQuestion && <p className="assessment-support">Select all that apply.</p>}

                  {currentIsMotionQuestion ? (
                    <div className="assessment-options assessment-options--motion">
                      {motionCards.map((option) => (
                        <MotionOptionCard key={option.label} option={option} selected={answers[current.id] === option.label}
                          onClick={() => handleSingleSelect(current.id, option.label)} />
                      ))}
                    </div>
                  ) : Array.isArray(current.options) && current.options.length > 0 ? (
                    <div className={"assessment-options" + (current.options.length > 4 ? " assessment-options--many" : "")}>
                      {current.options.map((option) => {
                        const label = normalizeOptionText(option);
                        const answer = answers[current.id];
                        const selected = currentIsMultiQuestion ? Array.isArray(answer) && answer.includes(label) : answer === label;
                        return <QuestionChoice key={label} label={label} selected={selected}
                          onClick={() => currentIsMultiQuestion ? handleMultiToggle(current.id, label) : handleSingleSelect(current.id, label)} />;
                      })}
                    </div>
                  ) : (
                    <input type="text" name={current.id} value={answers[current.id] || ""}
                      aria-label={current.text} placeholder="Type your answer" className="assessment-input"
                      onChange={(event) => setAnswers((previous) => ({ ...previous, [current.id]: event.target.value }))} />
                  )}
                </motion.div>
              </AnimatePresence>

              <div className="assessment-actions">
                {step > 0 && <button type="button" className="assessment-secondary" disabled={submitting} onClick={handleBack}>
                  <ArrowLeft size={17} aria-hidden="true" /> Back
                </button>}
                {current.id === "firmness" && <SessionGuide surface="assessment" linkLabel="Help with firmness" />}
                {!isRequired(current) && <button type="button" className="assessment-secondary assessment-skip"
                  disabled={submitting} onClick={handleSkipCurrent}>Skip this</button>}
                {step === visibleQuestions.length - 1 ? (
                  <button type="button" className="welcome-arrival__start assessment-advance"
                    onClick={handleSubmit} disabled={!canFinish || submitting}>
                    {submitting ? "Saving your results…" : "Finish & View Results"}
                  </button>
                ) : showNextButton ? (
                  <button type="button" className="welcome-arrival__start assessment-advance"
                    onClick={handleAdvanceCurrent} disabled={!currentCanAdvance || submitting}>Next</button>
                ) : null}
              </div>
            </>
          ) : null}
        </section>
      </div>
    </ShowroomPageShell>
  );
}

