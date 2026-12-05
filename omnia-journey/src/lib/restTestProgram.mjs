export const REST_TEST_PHASES = Object.freeze({
  READY: "ready",
  STARTING: "starting",
  POSITIONING: "positioning",
  ACTIVE: "active",
  PAUSED: "paused",
  COMPLETED: "completed",
  ENDED_EARLY: "ended_early",
  DEGRADED: "degraded",
  BASE_FAILURE: "base_failure",
});

export const REST_TEST_DURATIONS = Object.freeze({
  quick: Object.freeze({
    id: "quick",
    label: "7-Minute Guided Rest Test",
    shortLabel: "7 min",
    totalSeconds: 420,
    stageSeconds: Object.freeze([60, 60, 90, 90, 60, 60]),
  }),
  deep: Object.freeze({
    id: "deep",
    label: "15-Minute Extended Rest Test",
    shortLabel: "15 min",
    totalSeconds: 900,
    stageSeconds: Object.freeze([135, 135, 195, 195, 120, 120]),
  }),
});

// Vite owns these files so manual Amplify ZIP deployments cannot omit the
// nested public folders used by the original Rest Test implementation.
const REST_TEST_MEDIA = Object.freeze({
  jazz: new URL("../assets/rest-test/audio/rest-test-soft-jazz.mp3", import.meta.url).href,
  backFlat: new URL("../assets/rest-test/visuals/rest-test-back-flat.png", import.meta.url).href,
  sideFlat: new URL("../assets/rest-test/visuals/rest-test-side-flat.png", import.meta.url).href,
  zeroGravity: new URL("../assets/rest-test/visuals/rest-test-zero-gravity.png", import.meta.url).href,
  snore: new URL("../assets/rest-test/visuals/rest-test-snore.png", import.meta.url).href,
});

export const REST_TEST_AMBIENCE = Object.freeze({
  jazz: Object.freeze({
    id: "jazz",
    label: "Soft Jazz Instrumental",
    src: REST_TEST_MEDIA.jazz,
  }),
});

export const REST_TEST_AUDIO_CONFIG = Object.freeze({
  volume: 0.38,
  startFadeMs: 500,
});

export const REST_TEST_TRANSITION_SECONDS = Object.freeze({
  initial: 0,
  body: 10,
  adjustableBase: 20,
});

export const REST_TEST_STAGES = Object.freeze([
  Object.freeze({
    id: "back_flat",
    name: "Back, Base Flat",
    positionLabel: "Back / Flat",
    machineState: "back_flat",
    transitionState: "starting",
    visual: REST_TEST_MEDIA.backFlat,
    baseTarget: "flat",
    manualInstruction: "Use the base remote to return the mattress to flat.",
    speech: "Start on your back. Lie still and give your body time to settle into the mattress.",
    quietPrompt: "Notice how your shoulders, lower back, and hips settle into the mattress.",
    interjection: "Let your shoulders, hips, and lower back settle. Give the mattress time to respond to your body.",
    nextStageId: "side_flat",
  }),
  Object.freeze({
    id: "side_flat",
    name: "Side, Base Flat",
    positionLabel: "Side / Flat",
    machineState: "side_flat",
    transitionState: "transition_to_side",
    visual: REST_TEST_MEDIA.sideFlat,
    baseTarget: "flat",
    manualInstruction: "Keep the base flat, then turn onto your side.",
    speech: "Now, turn onto your side. Pay attention to how your shoulders and hips feel as the mattress supports you.",
    quietPrompt: "Notice whether pressure builds around your shoulder or hip.",
    interjection: "Side sleepers need pressure relief around the shoulders and hips while staying comfortably aligned.",
    nextStageId: "back_recalibration",
  }),
  Object.freeze({
    id: "back_recalibration",
    name: "Recalibrate on Back",
    positionLabel: "Back / Flat",
    machineState: "back_recalibration",
    transitionState: "transition_to_recalibration",
    visual: REST_TEST_MEDIA.backFlat,
    baseTarget: "flat",
    manualInstruction: "Keep the base flat, then return to your back.",
    speech: "Return to your back. Take a moment to recalibrate and notice the mattress again while it is completely flat.",
    quietPrompt: "Notice your alignment and whether your lower back feels evenly supported.",
    interjection: "To judge your comfort clearly, relax and give your muscles and joints time to settle back into this flat position.",
    nextStageId: "zero_gravity",
  }),
  Object.freeze({
    id: "zero_gravity",
    name: "Zero Gravity",
    positionLabel: "Back / Zero Gravity",
    machineState: "zero_gravity",
    transitionState: "transition_to_zero_gravity",
    visual: REST_TEST_MEDIA.zeroGravity,
    baseTarget: "zero_gravity",
    manualInstruction: "Use the base remote to select Zero Gravity.",
    speech: "Stay on your back. Now, let's experience Zero Gravity. Notice how the position redistributes pressure and supports your body.",
    quietPrompt: "Notice how your lower back feels compared with lying flat.",
    interjection: "Zero Gravity raises your head and legs to redistribute pressure. Notice whether your lower back feels more supported in this position.",
    nextStageId: "snore",
  }),
  Object.freeze({
    id: "snore",
    name: "Snore Preset",
    positionLabel: "Back / Head Raised",
    machineState: "snore_preset",
    transitionState: "transition_to_snore",
    visual: REST_TEST_MEDIA.snore,
    baseTarget: "snore",
    manualInstruction: "Use the base remote to raise the head while keeping the foot section flat.",
    speech: "Now, let's try the Snore preset. This gently raises your head while keeping the foot section flat. Notice whether the elevation feels natural.",
    quietPrompt: "Notice your neck, upper body, and breathing comfort in this position.",
    interjection: "Notice how it feels to rest with your head slightly raised.",
    nextStageId: "final_flat",
  }),
  Object.freeze({
    id: "final_flat",
    name: "Final Flat Comparison",
    positionLabel: "Back / Flat",
    machineState: "final_flat_comparison",
    transitionState: "transition_to_flat",
    visual: REST_TEST_MEDIA.backFlat,
    baseTarget: "flat",
    manualInstruction: "Use the base remote to return the mattress to flat.",
    speech: "Now, return the base to flat. Spend this final minute comparing the mattress against Zero Gravity and the Snore preset.",
    quietPrompt: "Which position felt most comfortable and supportive to you?",
    interjection: "Now that you're back in flat, compare how your body feels here with Zero Gravity and the Snore preset. Which position felt most natural?",
    nextStageId: null,
  }),
]);

export const REST_TEST_COMPLETION_SPEECH =
  "Your Rest Test is complete. Take a moment to rate how this mattress felt for comfort, pressure relief, and support.";

export const REST_TEST_RESUME_SPEECH = "Take your time. We'll continue when you're ready.";

export const REST_TEST_BASE_FAILURE_SPEECH =
  "The base position is unavailable right now, but you can continue evaluating the mattress while it remains flat.";

export function getRestTestDuration(durationId = "quick") {
  return REST_TEST_DURATIONS[durationId] || REST_TEST_DURATIONS.quick;
}

export function getRestTestStage(stageIndex = 0) {
  return REST_TEST_STAGES[Math.max(0, Math.min(REST_TEST_STAGES.length - 1, Number(stageIndex) || 0))];
}

const MOTION_STAGE_INDEX = 3;
const FINAL_FLAT_INDEX = REST_TEST_STAGES.length - 1;

export function getRestTestStageForState(state) {
  const stage = getRestTestStage(state.stageIndex);
  if (state.motionAvailable !== false && !state.motionSkipped) return stage;
  const noRemote = state.motionAvailable === false;
  switch (stage.id) {
    case "back_flat":
      return noRemote ? { ...stage, name: "Settle on your back", manualInstruction: "Lie on your back and get comfortable." } : stage;
    case "side_flat":
      return noRemote ? { ...stage, name: "Try lying on your side", manualInstruction: "Turn onto your side." } : stage;
    case "back_recalibration":
      return noRemote ? { ...stage, name: "Return to your back", manualInstruction: "Return to your back." } : stage;
    case "final_flat":
      return {
        ...stage,
        name: "One last feel check",
        manualInstruction: noRemote ? "Settle back into a comfortable position." : stage.manualInstruction,
        speech: noRemote
          ? "Take one more moment to notice how this mattress supports you."
          : "Return the base to flat and take one more moment to notice how the mattress supports you.",
        quietPrompt: "Notice where you feel supported and where you still feel pressure.",
        interjection: "Think about what you’d want to compare on another mattress.",
      };
    default:
      return stage;
  }
}

export function requiresRestTestPositionConfirmation(state) {
  return state.motionAvailable !== false && state.stageIndex >= MOTION_STAGE_INDEX;
}

export function getStageDuration(durationId, stageIndex) {
  const duration = getRestTestDuration(durationId);
  return duration.stageSeconds[Math.max(0, Math.min(duration.stageSeconds.length - 1, Number(stageIndex) || 0))];
}

export function getRestTestTrackForStage(stageIndex = 0) {
  void stageIndex;
  return REST_TEST_AMBIENCE.jazz;
}

export function getRestTestTransitionSeconds(stageIndex = 0) {
  const index = Math.max(0, Math.min(REST_TEST_STAGES.length - 1, Number(stageIndex) || 0));
  if (index === 0) return REST_TEST_TRANSITION_SECONDS.initial;
  if (index <= 2) return REST_TEST_TRANSITION_SECONDS.body;
  return REST_TEST_TRANSITION_SECONDS.adjustableBase;
}

export function getTotalActiveSeconds(durationId = "quick") {
  return getRestTestDuration(durationId).stageSeconds.reduce((sum, seconds) => sum + seconds, 0);
}

export function createInitialRestTestState(overrides = {}) {
  const durationId = REST_TEST_DURATIONS[overrides.durationId] ? overrides.durationId : null;
  return {
    version: 1,
    phase: REST_TEST_PHASES.READY,
    resumePhase: null,
    durationId,
    ambienceId: "jazz",
    volume: REST_TEST_AUDIO_CONFIG.volume,
    muted: false,
    activeTrackId: "jazz",
    audioPlaybackPosition: 0,
    audioPaused: true,
    musicPausedForSpeech: false,
    openingSpeechActive: false,
    transitionRemainingSeconds: 0,
    stageIndex: 0,
    stageRemainingSeconds: getStageDuration(durationId, 0),
    overallActiveElapsedSeconds: 0,
    stageActiveElapsedSeconds: 0,
    interjectionFiredStageIds: [],
    completedStageIds: [],
    motionAvailable: true,
    motionSkipped: false,
    pauseCount: 0,
    degraded: false,
    completionStatus: "not_started",
    earlyExit: false,
    ratings: { comfort: 0, pressureRelief: 0, support: 0 },
    preferredPosition: "",
    testAgain: "",
    startedAt: null,
    completedAt: null,
    ...overrides,
  };
}

export function restoreRestTestState(value, motionAvailable = true) {
  if (!value || value.version !== 1) return createInitialRestTestState({ motionAvailable });
  const durationId = REST_TEST_DURATIONS[value.durationId] ? value.durationId : null;
  const stageIndex = Math.max(0, Math.min(REST_TEST_STAGES.length - 1, Number(value.stageIndex) || 0));
  const unfinishedPhases = new Set([
    REST_TEST_PHASES.STARTING,
    REST_TEST_PHASES.POSITIONING,
    REST_TEST_PHASES.ACTIVE,
    REST_TEST_PHASES.PAUSED,
    REST_TEST_PHASES.DEGRADED,
    REST_TEST_PHASES.BASE_FAILURE,
  ]);
  const terminalPhases = new Set([
    REST_TEST_PHASES.READY,
    REST_TEST_PHASES.COMPLETED,
    REST_TEST_PHASES.ENDED_EARLY,
  ]);
  const originalPhase = unfinishedPhases.has(value.phase) ? value.phase : null;
  const restoredPhase = originalPhase
    ? REST_TEST_PHASES.PAUSED
    : terminalPhases.has(value.phase)
      ? value.phase
      : REST_TEST_PHASES.PAUSED;
  const moveToFlat = originalPhase && !motionAvailable &&
    stageIndex >= MOTION_STAGE_INDEX && stageIndex < FINAL_FLAT_INDEX;
  return createInitialRestTestState({
    ...value,
    motionAvailable,
    openingSpeechActive: false,
    preferredPosition: !motionAvailable ? "" : value.preferredPosition,
    durationId,
    ambienceId: "jazz",
    activeTrackId: "jazz",
    stageIndex: moveToFlat ? FINAL_FLAT_INDEX : stageIndex,
    stageRemainingSeconds: moveToFlat
      ? Math.max(1, getTotalActiveSeconds(durationId) - (Number(value.overallActiveElapsedSeconds) || 0))
      : Number.isFinite(value.stageRemainingSeconds) ? Math.max(0, value.stageRemainingSeconds) : getStageDuration(durationId, stageIndex),
    transitionRemainingSeconds: Math.max(0, Number(value.transitionRemainingSeconds) || 0),
    overallActiveElapsedSeconds: Math.max(0, Number(value.overallActiveElapsedSeconds) || 0),
    stageActiveElapsedSeconds: Math.max(0, Number(value.stageActiveElapsedSeconds) || 0),
    interjectionFiredStageIds: Array.isArray(value.interjectionFiredStageIds)
      ? value.interjectionFiredStageIds.filter((id) => REST_TEST_STAGES.some((stage) => stage.id === id))
      : [],
    completedStageIds: Array.isArray(value.completedStageIds)
      ? value.completedStageIds.filter((id) => REST_TEST_STAGES.some((stage) => stage.id === id && (motionAvailable || stage.baseTarget === "flat")))
      : [],
    phase: restoredPhase,
    resumePhase:
      originalPhase === REST_TEST_PHASES.ACTIVE && !moveToFlat
        ? REST_TEST_PHASES.ACTIVE
        : originalPhase
          ? REST_TEST_PHASES.POSITIONING
          : value.resumePhase || null,
  });
}

export function isRestTestUnfinished(state) {
  return Boolean(
    state?.startedAt &&
      ![REST_TEST_PHASES.READY, REST_TEST_PHASES.COMPLETED, REST_TEST_PHASES.ENDED_EARLY].includes(state.phase)
  );
}

function enterFinalFlat(state, { skipped = false } = {}) {
  const remaining = getTotalActiveSeconds(state.durationId) - state.overallActiveElapsedSeconds;
  return {
    ...state,
    phase: REST_TEST_PHASES.POSITIONING,
    resumePhase: null,
    stageIndex: FINAL_FLAT_INDEX,
    openingSpeechActive: false,
    stageRemainingSeconds: Math.max(getStageDuration(state.durationId, FINAL_FLAT_INDEX), remaining),
    stageActiveElapsedSeconds: 0,
    transitionRemainingSeconds: getRestTestTransitionSeconds(FINAL_FLAT_INDEX),
    motionSkipped: state.motionSkipped || skipped,
  };
}

export function restTestReducer(state, action = {}) {
  switch (action.type) {
    case "SET_DURATION": {
      if (!REST_TEST_DURATIONS[action.durationId]) return state;
      if (isRestTestUnfinished(state)) return state;
      return {
        ...state,
        durationId: action.durationId,
        stageRemainingSeconds: getStageDuration(action.durationId, 0),
      };
    }
    case "BEGIN": {
      if (!REST_TEST_DURATIONS[action.durationId]) return state;
      if (isRestTestUnfinished(state)) return state;
      const durationId = action.durationId;
      return {
        ...createInitialRestTestState({ durationId, motionAvailable: state.motionAvailable }),
        phase: REST_TEST_PHASES.POSITIONING,
        completionStatus: "in_progress",
        startedAt: action.startedAt || new Date().toISOString(),
        audioPaused: false,
        activeTrackId: "jazz",
        audioPlaybackPosition: Math.max(0, Number(action.audioSnapshot?.currentTime) || 0),
        transitionRemainingSeconds: getRestTestTransitionSeconds(0),
      };
    }
    case "OPENING_SPEECH_COMPLETE":
      if (state.phase !== REST_TEST_PHASES.POSITIONING) return state;
      if (requiresRestTestPositionConfirmation(state) || state.transitionRemainingSeconds > 0) {
        return { ...state, openingSpeechActive: false };
      }
      return { ...state, phase: REST_TEST_PHASES.ACTIVE, resumePhase: null, openingSpeechActive: false };
    case "TRANSITION_TICK":
      if (state.phase !== REST_TEST_PHASES.POSITIONING || state.openingSpeechActive || requiresRestTestPositionConfirmation(state)) return state;
      if (state.transitionRemainingSeconds > 1) {
        return { ...state, transitionRemainingSeconds: state.transitionRemainingSeconds - 1 };
      }
      return {
        ...state,
        phase: REST_TEST_PHASES.ACTIVE,
        resumePhase: null,
        transitionRemainingSeconds: 0,
      };
    case "CONFIRM_POSITION":
      if (state.phase !== REST_TEST_PHASES.POSITIONING || !requiresRestTestPositionConfirmation(state)) return state;
      return { ...state, phase: REST_TEST_PHASES.ACTIVE, openingSpeechActive: false, transitionRemainingSeconds: 0 };
    case "SKIP_MOTION":
      if (!isRestTestUnfinished(state) || !state.motionAvailable ||
        state.stageIndex < MOTION_STAGE_INDEX || state.stageIndex >= FINAL_FLAT_INDEX) return state;
      return enterFinalFlat(state, { skipped: true });
    case "TICK": {
      if (state.phase !== REST_TEST_PHASES.ACTIVE) return state;
      const elapsed = state.overallActiveElapsedSeconds + 1;
      const stageElapsed = state.stageActiveElapsedSeconds + 1;
      if (state.stageRemainingSeconds > 1) {
        return {
          ...state,
          stageRemainingSeconds: state.stageRemainingSeconds - 1,
          overallActiveElapsedSeconds: elapsed,
          stageActiveElapsedSeconds: stageElapsed,
          audioPlaybackPosition: Math.max(0, Number(action.audioSnapshot?.currentTime) || state.audioPlaybackPosition || 0),
          activeTrackId: action.audioSnapshot?.trackId || state.activeTrackId,
          audioPaused: Boolean(action.audioSnapshot?.paused),
        };
      }
      const stage = getRestTestStage(state.stageIndex);
      const completedStageIds = Array.from(new Set([...state.completedStageIds, stage.id]));
      if (state.stageIndex >= REST_TEST_STAGES.length - 1) {
        return {
          ...state,
          phase: REST_TEST_PHASES.COMPLETED,
          stageRemainingSeconds: 0,
          overallActiveElapsedSeconds: elapsed,
          stageActiveElapsedSeconds: stageElapsed,
          completedStageIds,
          completionStatus: "completed",
          completedAt: action.completedAt || new Date().toISOString(),
        };
      }
      const stageIndex = state.stageIndex + 1;
      if (!state.motionAvailable && stageIndex === MOTION_STAGE_INDEX) {
        return enterFinalFlat({ ...state, overallActiveElapsedSeconds: elapsed, completedStageIds });
      }
      return {
        ...state,
        phase: REST_TEST_PHASES.POSITIONING,
        stageIndex,
        stageRemainingSeconds: getStageDuration(state.durationId, stageIndex),
        overallActiveElapsedSeconds: elapsed,
        stageActiveElapsedSeconds: 0,
        transitionRemainingSeconds: getRestTestTransitionSeconds(stageIndex),
        activeTrackId: "jazz",
        completedStageIds,
      };
    }
    case "PAUSE":
      if (![REST_TEST_PHASES.ACTIVE, REST_TEST_PHASES.POSITIONING, REST_TEST_PHASES.DEGRADED, REST_TEST_PHASES.BASE_FAILURE].includes(state.phase)) return state;
      return {
        ...state,
        phase: REST_TEST_PHASES.PAUSED,
        resumePhase: state.phase === REST_TEST_PHASES.ACTIVE ? REST_TEST_PHASES.ACTIVE : REST_TEST_PHASES.POSITIONING,
        pauseCount: state.pauseCount + 1,
        audioPaused: true,
        openingSpeechActive: false,
      };
    case "RESUME":
      if (state.phase !== REST_TEST_PHASES.PAUSED) return state;
      return { ...state, phase: state.resumePhase || REST_TEST_PHASES.POSITIONING, resumePhase: null, audioPaused: false };
    case "MARK_INTERJECTION_FIRED":
      if (!REST_TEST_STAGES.some((stage) => stage.id === action.stageId)) return state;
      return {
        ...state,
        interjectionFiredStageIds: Array.from(new Set([...state.interjectionFiredStageIds, action.stageId])),
      };
    case "SET_OPENING_SPEECH_ACTIVE":
      return { ...state, openingSpeechActive: Boolean(action.active) };
    case "SET_MUSIC_PAUSED_FOR_SPEECH":
      return { ...state, musicPausedForSpeech: Boolean(action.paused) };
    case "SYNC_AUDIO":
      return {
        ...state,
        activeTrackId: action.snapshot?.trackId || state.activeTrackId,
        audioPlaybackPosition: Math.max(0, Number(action.snapshot?.currentTime) || state.audioPlaybackPosition || 0),
        audioPaused: action.snapshot ? Boolean(action.snapshot.paused) : state.audioPaused,
      };
    case "RESTART":
      return createInitialRestTestState({ motionAvailable: state.motionAvailable });
    case "END_EARLY":
      return {
        ...state,
        phase: REST_TEST_PHASES.ENDED_EARLY,
        completionStatus: "incomplete",
        earlyExit: true,
        completedAt: action.completedAt || new Date().toISOString(),
      };
    case "BASE_FAILURE":
      if (!isRestTestUnfinished(state) || !state.motionAvailable ||
        state.stageIndex < MOTION_STAGE_INDEX || state.stageIndex >= FINAL_FLAT_INDEX) return state;
      return { ...state, phase: REST_TEST_PHASES.BASE_FAILURE, degraded: true };
    case "TRY_BASE_AGAIN":
      if (state.phase !== REST_TEST_PHASES.BASE_FAILURE) return state;
      return { ...state, phase: REST_TEST_PHASES.POSITIONING };
    case "CONTINUE_FLAT":
      if (state.phase !== REST_TEST_PHASES.BASE_FAILURE) return state;
      return enterFinalFlat({ ...state, degraded: true }, { skipped: true });
    case "RATE":
      return {
        ...state,
        ratings: {
          ...state.ratings,
          [action.field]: Math.max(1, Math.min(5, Number(action.value) || 1)),
        },
      };
    case "SET_PREFERRED_POSITION":
      return { ...state, preferredPosition: String(action.value || "") };
    case "SET_TEST_AGAIN":
      return { ...state, testAgain: String(action.value || "") };
    case "LOAD_LAB_STATE": {
      const stageByName = { back: 0, side: 1, "back-recalibration": 2, zero: 3, snore: 4, final: 5 };
      if (action.state === "completion") {
        return {
          ...createInitialRestTestState(state),
          phase: REST_TEST_PHASES.COMPLETED,
          completionStatus: "completed",
          completedStageIds: REST_TEST_STAGES.filter((stage) => state.motionAvailable || stage.baseTarget === "flat").map((stage) => stage.id),
          overallActiveElapsedSeconds: getTotalActiveSeconds(state.durationId),
          stageIndex: REST_TEST_STAGES.length - 1,
          stageRemainingSeconds: 0,
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        };
      }
      const requestedStage = stageByName[action.state] ?? 0;
      const stageIndex = !state.motionAvailable && requestedStage >= MOTION_STAGE_INDEX ? FINAL_FLAT_INDEX : requestedStage;
      return {
        ...createInitialRestTestState(state),
        phase: action.state === "paused" ? REST_TEST_PHASES.PAUSED : REST_TEST_PHASES.ACTIVE,
        resumePhase: action.state === "paused" ? REST_TEST_PHASES.ACTIVE : null,
        stageIndex,
        stageRemainingSeconds: Math.max(1, getStageDuration(state.durationId, stageIndex) - 8),
        completionStatus: "in_progress",
        startedAt: new Date().toISOString(),
      };
    }
    default:
      return state;
  }
}

export function buildRestTestRecord(state, identity = {}) {
  const stage = getRestTestStage(state.stageIndex);
  return {
    eventType: state.completionStatus === "completed" ? "rest_test.completed" : "rest_test.incomplete",
    eventVersion: 1,
    shopperId: identity.shopperId || null,
    sessionId: identity.sessionId || null,
    snoozeCode: identity.snoozeCode || identity.accessCode || null,
    podId: identity.podId || null,
    mattressId: identity.mattressId || null,
    durationId: state.durationId,
    durationSeconds: getTotalActiveSeconds(state.durationId),
    completedStageIds: state.completedStageIds,
    currentStageId: stage?.id || null,
    overallActiveElapsedSeconds: state.overallActiveElapsedSeconds,
    completionStatus: state.completionStatus,
    earlyExit: Boolean(state.earlyExit),
    pauseCount: state.pauseCount,
    ambientSound: state.activeTrackId,
    preferredPosition: state.preferredPosition || null,
    comfortRating: state.ratings.comfort || null,
    pressureReliefRating: state.ratings.pressureRelief || null,
    supportRating: state.ratings.support || null,
    testAgain: state.testAgain || null,
    degraded: Boolean(state.degraded),
    startedAt: state.startedAt,
    completionTimestamp: state.completedAt || new Date().toISOString(),
  };
}

export function preloadRestTestVisuals(ImageCtor = globalThis.Image) {
  const sources = Array.from(new Set(REST_TEST_STAGES.map((stage) => stage.visual)));
  if (typeof ImageCtor !== "function") return Promise.resolve({ ok: false, skipped: true });
  return Promise.all(
    sources.map(
      (src) =>
        new Promise((resolve) => {
          const image = new ImageCtor();
          image.onload = () => resolve({ src, ok: true });
          image.onerror = () => resolve({ src, ok: false });
          image.src = src;
        })
    )
  ).then((results) => ({ ok: results.every((result) => result.ok), results }));
}
