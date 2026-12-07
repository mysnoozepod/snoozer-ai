import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { createAmbientAudioController } from "@/iot/ambientAudioController";
import {
  completeRewardRestTest,
  recordRewardRestTestStage,
  startRewardRestTest,
} from "@/lib/api";
import {
  REST_TEST_AMBIENCE,
  REST_TEST_AUDIO_CONFIG,
  REST_TEST_BASE_FAILURE_SPEECH,
  REST_TEST_COMPLETION_SPEECH,
  REST_TEST_DURATIONS,
  REST_TEST_PHASES,
  REST_TEST_RESUME_SPEECH,
  buildRestTestRecord,
  createInitialRestTestState,
  getRestTestDuration,
  getRestTestPreferenceRecap,
  getRestTestStageForState,
  requiresRestTestPositionConfirmation,
  isRestTestUnfinished,
  preloadRestTestVisuals,
  restTestReducer,
  restoreRestTestState,
} from "@/lib/restTestProgram.mjs";
import { buildRestTestFeedbackPayload } from "@/lib/restTestFeedback.mjs";
import { saveRestTestFeedback } from "@/lib/restTestFeedbackSave";
import { refreshRewardsState } from "@/state/rewardsStore";

const EVENT_STORAGE_KEY = "snooze.restTestEvents.v1";

function readJson(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Rest Test remains available when storage is blocked.
  }
}

function upsertRestTestRecord(record) {
  if (!record?.startedAt) return;
  const records = readJson(EVENT_STORAGE_KEY);
  const list = Array.isArray(records) ? records : [];
  const eventId = `${record.podId || "pod"}::${record.startedAt}`;
  const nextRecord = { ...record, eventId };
  const index = list.findIndex((item) => item?.eventId === eventId);
  const next = index >= 0
    ? list.map((item, itemIndex) => (itemIndex === index ? nextRecord : item))
    : [...list, nextRecord];
  writeJson(EVENT_STORAGE_KEY, next.slice(-20));
}

function loadInitialState({ storageKey, motionAvailable }) {
  const persisted = readJson(storageKey);
  return persisted ? restoreRestTestState(persisted, motionAvailable) : createInitialRestTestState({ motionAvailable });
}

function hudPayload(speech, { state = "speaking", priority = "normal", ttlMs = 6500 } = {}) {
  return {
    speech,
    captions: speech,
    state,
    priority,
    ttlMs,
    actions: [],
  };
}

export function useGuidedRestTest({
  storageKey,
  motionAvailable = true,
  identity,
  speakPod,
  cancelPodVoice,
  voiceState,
  onEarlyExit,
  sleepPosition,
} = {}) {
  const [state, dispatch] = useReducer(restTestReducer, { storageKey, motionAvailable }, loadInitialState);
  const [visualsReady, setVisualsReady] = useState(false);
  const [visualAvailability, setVisualAvailability] = useState({});
  const audioRef = useRef(null);
  const spokenStageKeyRef = useRef("");
  const completionSpokenRef = useRef(false);
  const earlyExitHandledRef = useRef(false);
  const interjectionSpokenRef = useRef(new Set());
  const startLockRef = useRef(false);
  const musicPausedForSpeechRef = useRef(false);
  const stageSpeechObservedRef = useRef(false);
  const reportedRewardStagesRef = useRef(new Set());
  const completedRewardJourneyRef = useRef("");
  const mountedRef = useRef(false);
  const timedCueRef = useRef("");

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  if (!audioRef.current) {
    audioRef.current = createAmbientAudioController({
      track: REST_TEST_AMBIENCE.jazz.src,
      volume: REST_TEST_AUDIO_CONFIG.volume,
    });
  }

  const stage = useMemo(
    () => getRestTestStageForState({ stageIndex: state.stageIndex, motionAvailable: state.motionAvailable, motionSkipped: state.motionSkipped }),
    [state.stageIndex, state.motionAvailable, state.motionSkipped]
  );
  const stageSpeech = stage.id === "back_flat" && state.motionAvailable
    ? "Use the remote to bring the bed to flat. Lie on your back and tell me when you’re comfortable."
    : stage.id === "side_flat" && String(sleepPosition).toLowerCase() === "side"
      ? "Turn onto your side, the way you usually sleep. Give your shoulder and hip a moment to settle, and notice any pressure."
      : stage.speech;
  const requiresPositionConfirmation = requiresRestTestPositionConfirmation(state);
  const duration = useMemo(() => getRestTestDuration(state.durationId), [state.durationId]);
  const unfinished = isRestTestUnfinished(state);
  const isActive = [
    REST_TEST_PHASES.STARTING,
    REST_TEST_PHASES.POSITIONING,
    REST_TEST_PHASES.ACTIVE,
    REST_TEST_PHASES.PAUSED,
    REST_TEST_PHASES.DEGRADED,
    REST_TEST_PHASES.BASE_FAILURE,
  ].includes(state.phase);

  useEffect(() => {
    let mounted = true;
    preloadRestTestVisuals().then((result) => {
      if (!mounted) return;
      setVisualsReady(true);
      setVisualAvailability(
        Object.fromEntries((result.results || []).map((item) => [item.src, Boolean(item.ok)]))
      );
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    writeJson(storageKey, state);
    if ([REST_TEST_PHASES.COMPLETED, REST_TEST_PHASES.ENDED_EARLY].includes(state.phase)) {
      const record = buildRestTestRecord(state, identity);
      upsertRestTestRecord(record);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("mysnoozepod:rest-test-recorded", { detail: record })
        );
      }
    }
  }, [identity, state, storageKey]);

  useEffect(() => {
    const journeyId = String(state.startedAt || "").trim();
    const podId = String(identity?.podId || "").trim();
    if (!journeyId || !podId) return;

    for (const stageId of state.completedStageIds || []) {
      if (stageId === "side_sleep") continue;
      if (reportedRewardStagesRef.current.has(stageId)) continue;
      reportedRewardStagesRef.current.add(stageId);
      void recordRewardRestTestStage({ journeyId, podId, stageId }).catch((error) => {
        reportedRewardStagesRef.current.delete(stageId);
        console.warn("[rewards] Rest Test stage was not recorded", {
          stageId,
          code: error?.code || "REWARD_STAGE_RECORD_FAILED",
        });
      });
    }
  }, [identity?.podId, state.completedStageIds, state.startedAt]);

  useEffect(() => {
    if (state.phase !== REST_TEST_PHASES.COMPLETED || state.completionStatus !== "completed") return;
    const journeyId = String(state.startedAt || "").trim();
    const podId = String(identity?.podId || "").trim();
    if (!journeyId || !podId || completedRewardJourneyRef.current === journeyId) return;
    completedRewardJourneyRef.current = journeyId;

    void (async () => {
      await Promise.all(
        (state.completedStageIds || []).filter((stageId) => stageId !== "side_sleep").map((stageId) =>
          recordRewardRestTestStage({ journeyId, podId, stageId })
        )
      );
      await completeRewardRestTest({ journeyId, podId });
      await refreshRewardsState({ force: true });
    })().catch((error) => {
      completedRewardJourneyRef.current = "";
      console.warn("[rewards] Rest Test completion was not recorded", {
        code: error?.code || "REWARD_REST_TEST_COMPLETION_FAILED",
      });
    });
  }, [identity?.podId, state.completedStageIds, state.completionStatus, state.phase, state.startedAt]);

  useEffect(() => {
    const voicePlaying = Boolean(voiceState?.playing);
    const voiceBusy = Boolean(voiceState?.playing || voiceState?.loading);

    if (voicePlaying && !musicPausedForSpeechRef.current) {
      audioRef.current?.pause({ fadeMs: 0 });
      musicPausedForSpeechRef.current = true;
      dispatch({ type: "SET_MUSIC_PAUSED_FOR_SPEECH", paused: true });
      return;
    }

    if (!voiceBusy && musicPausedForSpeechRef.current) {
      musicPausedForSpeechRef.current = false;
      const mayResume = [
        REST_TEST_PHASES.POSITIONING,
        REST_TEST_PHASES.ACTIVE,
        REST_TEST_PHASES.DEGRADED,
        REST_TEST_PHASES.BASE_FAILURE,
      ].includes(state.phase);
      if (mayResume) audioRef.current?.resume();
      dispatch({ type: "SET_MUSIC_PAUSED_FOR_SPEECH", paused: false });
    }
  }, [state.phase, voiceState?.loading, voiceState?.playing]);

  const stageTimerFinished = state.stageRemainingSeconds === 0;
  useEffect(() => {
    if (state.phase !== REST_TEST_PHASES.ACTIVE || stageTimerFinished) return undefined;
    const timerId = window.setInterval(() => {
      dispatch({ type: "TICK", audioSnapshot: audioRef.current?.getSnapshot() });
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [state.phase, stageTimerFinished]);

  useEffect(() => {
    if (state.phase !== REST_TEST_PHASES.POSITIONING) return;
    const key = `${state.startedAt || "new"}::${stage.id}`;
    if (spokenStageKeyRef.current === key) return;
    spokenStageKeyRef.current = key;
    stageSpeechObservedRef.current = false;
    let cancelled = false;
    dispatch({ type: "SET_OPENING_SPEECH_ACTIVE", active: true });
    void (async () => {
      await cancelPodVoice?.({ resetKeys: true });
      if (cancelled) return;
      const line = state.finishRequested ? "Use the remote to bring the base back to flat. Tell me when you’re there." : stageSpeech;
      await speakPod?.(line, {
        ...hudPayload(line, { priority: "high" }),
        actionType: "start_rest_test",
        force: true,
        calm: true,
        preservePriority: true,
        key: `guided-rest-stage::${key}`,
      });
    })()
      .catch(() => null);

    const fallbackId = window.setTimeout(() => {
      if (!cancelled && !stageSpeechObservedRef.current) {
        dispatch({ type: "OPENING_SPEECH_COMPLETE" });
      }
    }, 9000);

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackId);
    };
  }, [cancelPodVoice, speakPod, stage, stageSpeech, state.finishRequested, state.phase, state.stageIndex, state.startedAt]);

  useEffect(() => {
    if (state.phase !== REST_TEST_PHASES.POSITIONING || !state.openingSpeechActive) return;
    const isCurrentStageSpeech = String(voiceState?.lastText || "").trim() === stageSpeech;
    const voiceBusy = Boolean(voiceState?.loading || voiceState?.playing);
    if (isCurrentStageSpeech && voiceBusy) {
      stageSpeechObservedRef.current = true;
      return;
    }
    if (isCurrentStageSpeech && stageSpeechObservedRef.current && !voiceBusy) {
      dispatch({ type: "OPENING_SPEECH_COMPLETE" });
    }
  }, [stageSpeech, state.openingSpeechActive, state.phase, voiceState?.lastText, voiceState?.loading, voiceState?.playing]);

  useEffect(() => {
    if (
      state.phase !== REST_TEST_PHASES.POSITIONING ||
      state.openingSpeechActive ||
      requiresPositionConfirmation ||
      state.transitionRemainingSeconds <= 0 ||
      voiceState?.loading ||
      voiceState?.playing
    ) return undefined;
    const timerId = window.setInterval(() => dispatch({ type: "TRANSITION_TICK" }), 1000);
    return () => window.clearInterval(timerId);
  }, [requiresPositionConfirmation, state.openingSpeechActive, state.phase, state.transitionRemainingSeconds, voiceState?.loading, voiceState?.playing]);

  useEffect(() => {
    if (state.phase !== REST_TEST_PHASES.ACTIVE || state.stageActiveElapsedSeconds < 30) return;
    if (state.openingSpeechActive || voiceState?.playing || voiceState?.loading) return;
    if (state.interjectionFiredStageIds.includes(stage.id) || interjectionSpokenRef.current.has(stage.id)) return;
    interjectionSpokenRef.current.add(stage.id);
    dispatch({ type: "MARK_INTERJECTION_FIRED", stageId: stage.id });
    void speakPod?.(stage.interjection, {
      ...hudPayload(stage.interjection, { state: "speaking", priority: "high", ttlMs: 6500 }),
      actionType: "rest_test_interjection",
      force: true,
      calm: true,
      preservePriority: true,
      key: `guided-rest-interjection::${state.startedAt}::${stage.id}`,
    });
  }, [speakPod, stage, state.interjectionFiredStageIds, state.openingSpeechActive, state.phase, state.stageActiveElapsedSeconds, state.startedAt, voiceState?.loading, voiceState?.playing]);

  useEffect(() => {
    if (state.phase !== REST_TEST_PHASES.ACTIVE || !stageTimerFinished ||
      stage.baseTarget === "flat" || voiceState?.loading || voiceState?.playing) return;
    const key = state.startedAt + "::" + stage.id;
    if (timedCueRef.current === key) return;
    timedCueRef.current = key;
    const cue = "Ready to move on? Tap Next when you’re ready, or take a little longer.";
    void speakPod?.(cue, { ...hudPayload(cue, { priority: "normal" }), calm: true, key: "guided-rest-timer::" + key });
  }, [speakPod, stage, stageTimerFinished, state.phase, state.startedAt, voiceState?.loading, voiceState?.playing]);

  useEffect(() => {
    if (state.phase === REST_TEST_PHASES.PAUSED) {
      audioRef.current?.pause({ fadeMs: 0 });
      void cancelPodVoice?.({ resetKeys: false });
    }
    if (state.phase === REST_TEST_PHASES.COMPLETED) {
      audioRef.current?.stop({ fadeMs: 1000 });
      if (!completionSpokenRef.current) {
        completionSpokenRef.current = true;
        void (async () => {
          await cancelPodVoice?.({ resetKeys: true });
          const recap = getRestTestPreferenceRecap(state, sleepPosition) + " " + REST_TEST_COMPLETION_SPEECH;
          await speakPod?.(recap, {
            ...hudPayload(recap, { state: "celebrate", priority: "high" }),
            force: true,
            calm: true,
            preservePriority: true,
            key: `guided-rest-complete::${state.startedAt}`,
          });
        })().catch(() => null);
      }
    }
    if (state.phase === REST_TEST_PHASES.ENDED_EARLY) {
      audioRef.current?.stop({ fadeMs: 650 });
      void cancelPodVoice?.({ resetKeys: true });
      if (!earlyExitHandledRef.current) {
        earlyExitHandledRef.current = true;
        window.setTimeout(() => onEarlyExit?.(), 100);
      }
    }
    if (state.phase === REST_TEST_PHASES.READY) {
      completionSpokenRef.current = false;
      earlyExitHandledRef.current = false;
      spokenStageKeyRef.current = "";
      stageSpeechObservedRef.current = false;
      interjectionSpokenRef.current.clear();
      startLockRef.current = false;
      musicPausedForSpeechRef.current = false;
      reportedRewardStagesRef.current.clear();
      completedRewardJourneyRef.current = "";
      audioRef.current?.stop({ fadeMs: 350 });
    }
  }, [cancelPodVoice, onEarlyExit, sleepPosition, speakPod, state.completedStageIds, state.phase, state.startedAt]);

  useEffect(() => () => audioRef.current?.stop(), []);

  const start = useCallback((durationId, { startWithMotion = false } = {}) => {
    if (!REST_TEST_DURATIONS[durationId] || (startWithMotion && !state.motionAvailable)) return false;
    if (startLockRef.current || isRestTestUnfinished(state)) return false;
    if (![REST_TEST_PHASES.READY, REST_TEST_PHASES.ENDED_EARLY].includes(state.phase)) return false;
    startLockRef.current = true;
    const startedAt = new Date().toISOString();
    reportedRewardStagesRef.current.clear();
    completedRewardJourneyRef.current = "";
    // Keep play() in the direct click call stack so browser autoplay policy is satisfied.
    audioRef.current?.start(REST_TEST_AMBIENCE.jazz.src, { fadeMs: REST_TEST_AUDIO_CONFIG.startFadeMs });
    dispatch({
      type: "BEGIN",
      durationId,
      startWithMotion,
      startedAt,
      audioSnapshot: audioRef.current?.getSnapshot(),
    });
    const podId = String(identity?.podId || "").trim();
    if (podId) {
      void startRewardRestTest({
        journeyId: startedAt,
        podId,
        mattressId: identity?.mattressId || null,
        durationId,
      }).catch((error) => {
        console.warn("[rewards] Rest Test start was not recorded", {
          code: error?.code || "REWARD_REST_TEST_START_FAILED",
        });
      });
    }
    return true;
  }, [identity?.mattressId, identity?.podId, state]);
  const selectDuration = start;
  const pause = useCallback(() => {
    if (state.phase === REST_TEST_PHASES.POSITIONING) {
      spokenStageKeyRef.current = "";
      stageSpeechObservedRef.current = false;
    }
    audioRef.current?.pause({ fadeMs: 0 });
    dispatch({ type: "PAUSE" });
  }, [state.phase]);
  useEffect(() => {
    const pauseInBackground = () => {
      if (document.hidden && [REST_TEST_PHASES.ACTIVE, REST_TEST_PHASES.POSITIONING].includes(state.phase)) pause();
    };
    document.addEventListener("visibilitychange", pauseInBackground);
    return () => document.removeEventListener("visibilitychange", pauseInBackground);
  }, [pause, state.phase]);
  const resume = useCallback(() => {
    if (!voiceState?.loading && !voiceState?.playing) audioRef.current?.resume();
    dispatch({ type: "RESUME" });
    void speakPod?.(REST_TEST_RESUME_SPEECH, {
      ...hudPayload(REST_TEST_RESUME_SPEECH, { priority: "low", ttlMs: 4200 }),
      calm: true,
      key: `guided-rest-resume::${state.startedAt}::${state.pauseCount}`,
    });
  }, [speakPod, state.pauseCount, state.startedAt, voiceState?.loading, voiceState?.playing]);
  const restart = useCallback(() => {
    void cancelPodVoice?.({ resetKeys: true });
    audioRef.current?.stop({ fadeMs: 350 });
    spokenStageKeyRef.current = "";
    stageSpeechObservedRef.current = false;
    startLockRef.current = false;
    musicPausedForSpeechRef.current = false;
    interjectionSpokenRef.current.clear();
    reportedRewardStagesRef.current.clear();
    completedRewardJourneyRef.current = "";
    completionSpokenRef.current = false;
    dispatch({ type: "RESTART" });
  }, [cancelPodVoice]);
  const endEarly = useCallback(() => {
    audioRef.current?.stop({ fadeMs: 650 });
    dispatch({ type: "END_EARLY", completedAt: new Date().toISOString() });
  }, []);
  const reportBaseFailure = useCallback(() => {
    dispatch({ type: "BASE_FAILURE" });
    void speakPod?.(REST_TEST_BASE_FAILURE_SPEECH, {
      ...hudPayload(REST_TEST_BASE_FAILURE_SPEECH, { state: "warning", priority: "high" }),
      force: true,
      key: `guided-rest-base-failure::${state.startedAt}::${state.stageIndex}`,
    });
  }, [speakPod, state.stageIndex, state.startedAt]);
  const moreTime = useCallback(() => dispatch({ type: "MORE_TIME" }), []);
  const nextStage = useCallback(() => dispatch({ type: "NEXT_STAGE" }), []);
  const changeSection = useCallback((section) => {
    if ([REST_TEST_PHASES.PAUSED, REST_TEST_PHASES.BASE_FAILURE].includes(state.phase)) audioRef.current?.resume();
    dispatch({ type: "CHANGE_SECTION", section });
  }, [state.phase]);
  const finishGuide = useCallback(() => dispatch({ type: "FINISH_GUIDE" }), []);
  const toggleObservation = useCallback((value) => dispatch({ type: "TOGGLE_OBSERVATION", value }), []);
  const confirmPosition = useCallback(() => dispatch({ type: "CONFIRM_POSITION" }), []);
  const skipMotion = useCallback(() => dispatch({ type: "SKIP_MOTION" }), []);
  const continueFlat = useCallback(() => dispatch({ type: "CONTINUE_FLAT" }), []);
  const tryBaseAgain = useCallback(() => dispatch({ type: "TRY_BASE_AGAIN" }), []);
  const rate = useCallback((field, value) => dispatch({ type: "RATE", field, value }), []);
  const setPreferredPosition = useCallback((value) => dispatch({ type: "SET_PREFERRED_POSITION", value }), []);
  const setTestAgain = useCallback((value) => dispatch({ type: "SET_TEST_AGAIN", value }), []);
  const setLabState = useCallback((labState) => dispatch({ type: "LOAD_LAB_STATE", state: labState }), []);
  const saveFeedback = useCallback(async ({ favorite = false, narrate = true } = {}) => {
    const record = { ...buildRestTestRecord(state, identity), favorite: favorite === true };
    upsertRestTestRecord(record);
    const feedback = buildRestTestFeedbackPayload({ state, identity, favorite });
    await saveRestTestFeedback(feedback, state.startedAt);
    if (favorite) {
      writeJson(`snooze.restTestFavorite.${identity?.mattressId || identity?.podId || "current"}`, record);
    }
    if (!mountedRef.current || !narrate) return record;
    const confirmation = favorite
      ? "I saved your preferences and marked this mattress as a favorite."
      : "I saved your preferences. Let’s decide what you’d like to do next.";
    void speakPod?.(confirmation, {
      ...hudPayload(confirmation, { state: "celebrate", priority: "normal", ttlMs: 5200 }),
      calm: true,
      key: `guided-rest-feedback-saved::${state.startedAt}::${favorite ? "favorite" : "ratings"}`,
    });
    return record;
  }, [identity, speakPod, state]);
  const saveFavorite = useCallback(() => saveFeedback({ favorite: true }), [saveFeedback]);

  return {
    state,
    stage,
    duration,
    unfinished,
    isActive,
    visualsReady,
    visualAvailability,
    audioSnapshot: audioRef.current?.getSnapshot(),
    start,
    selectDuration,
    pause,
    resume,
    restart,
    endEarly,
    moreTime,
    nextStage,
    changeSection,
    finishGuide,
    toggleObservation,
    reportBaseFailure,
    requiresPositionConfirmation,
    confirmPosition,
    skipMotion,
    continueFlat,
    tryBaseAgain,
    rate,
    setPreferredPosition,
    setTestAgain,
    saveFeedback,
    saveFavorite,
    setLabState,
    stageTotalSeconds: state.stageRemainingSeconds + state.stageActiveElapsedSeconds,
    overallRemainingSeconds: Math.max(0, duration.totalSeconds - state.overallActiveElapsedSeconds),
  };
}

export default useGuidedRestTest;
