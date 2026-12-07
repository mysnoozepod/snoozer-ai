import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";

import {
  REST_TEST_AMBIENCE,
  REST_TEST_AUDIO_CONFIG,
  REST_TEST_BASE_FAILURE_SPEECH,
  REST_TEST_DURATIONS,
  REST_TEST_PHASES,
  REST_TEST_STAGES,
  buildRestTestRecord,
  createInitialRestTestState,
  getRestTestTrackForStage,
  getRestTestStageForState,
  requiresRestTestPositionConfirmation,
  getRestTestTransitionSeconds,
  getTotalActiveSeconds,
  restTestReducer,
  restoreRestTestState,
} from "../src/lib/restTestProgram.mjs";
import { getRestTestPositioningCopy } from "../src/lib/restTestPresentation.mjs";
import { buildRestTestFeedbackPayload, normalizeRestTestRatings } from "../src/lib/restTestFeedback.mjs";

const EXPECTED_STAGE_IDS = [
  "back_flat",
  "side_flat",
  "back_recalibration",
  "zero_gravity",
  "snore",
  "side_sleep",
  "final_flat",
];
const EXPECTED_VISUALS = [
  "rest-test-back-flat.png",
  "rest-test-side-flat.png",
  "rest-test-back-flat.png",
  "rest-test-zero-gravity.png",
  "rest-test-snore.png",
  "rest-test-side-flat.png",
  "rest-test-back-flat.png",
];
const EXPECTED_BASE_TARGETS = ["flat", "flat", "flat", "zero_gravity", "snore", "side_sleep", "flat"];

function reduce(state, type, extra = {}) {
  return restTestReducer(state, { type, ...extra });
}

function finishAutomaticTransition(state) {
  let next = reduce(state, "SET_OPENING_SPEECH_ACTIVE", { active: true });
  next = reduce(next, "OPENING_SPEECH_COMPLETE");
  if (requiresRestTestPositionConfirmation(next)) return reduce(next, "CONFIRM_POSITION");
  for (let tick = 0; tick <= 20 && next.phase === REST_TEST_PHASES.POSITIONING; tick += 1) {
    next = reduce(next, "TRANSITION_TICK");
  }
  return next;
}

function runActiveStage(state) {
  let next = state;
  const seconds = next.stageRemainingSeconds;
  for (let index = 0; index < seconds; index += 1) {
    next = reduce(next, "TICK", { completedAt: "2026-07-22T00:15:00.000Z" });
  }
  return next;
}

function testProgramContract() {
  assert.equal(getTotalActiveSeconds("quick"), 420, "quick program must total exactly seven minutes");
  assert.equal(getTotalActiveSeconds("deep"), 900, "extended program must total exactly fifteen minutes");
  assert.deepEqual(REST_TEST_DURATIONS.quick.stageSeconds, [60, 60, 65, 75, 55, 45, 60]);
  assert.deepEqual(REST_TEST_DURATIONS.deep.stageSeconds, [135, 135, 150, 165, 105, 90, 120]);
  assert.deepEqual(REST_TEST_STAGES.map((stage) => stage.id), EXPECTED_STAGE_IDS);
  assert.deepEqual(REST_TEST_STAGES.map((stage) => stage.baseTarget), EXPECTED_BASE_TARGETS);
  assert.deepEqual(REST_TEST_STAGES.map((stage) => stage.visual.split("/").pop()), EXPECTED_VISUALS);
  assert.deepEqual(REST_TEST_STAGES.map((_, index) => getRestTestTransitionSeconds(index)), [0, 10, 10, 20, 20, 20, 20]);
  assert.deepEqual(REST_TEST_STAGES.map((_, index) => getRestTestTrackForStage(index).id), EXPECTED_STAGE_IDS.map(() => "jazz"));
  assert.equal(REST_TEST_AUDIO_CONFIG.volume, 0.38);
  assert.equal(createInitialRestTestState().durationId, null, "duration must not be preselected");
  REST_TEST_STAGES.forEach((stage) => {
    assert.ok(stage.speech.length > 30, `${stage.id} must own deterministic speech`);
    assert.ok(stage.quietPrompt.length > 20, `${stage.id} must own a quiet-period prompt`);
    assert.ok(stage.interjection.length > 30, `${stage.id} must retain its 30-second interjection`);
  });
  assert.equal(REST_TEST_STAGES[4].speech.includes("treat"), false, "Snore guidance must not make a treatment claim");
}

function testFeedbackContract() {
  assert.deepEqual(normalizeRestTestRatings({ comfort: 2, pressureRelief: 4, support: 9, injected: 5 }), {
    comfort: 2,
    pressureRelief: 4,
  });
  const payload = buildRestTestFeedbackPayload({
    state: {
      ratings: { comfort: 2, pressureRelief: 4, support: 5 },
      preferredPosition: "zero_gravity",
      completedAt: "2026-11-27T20:00:00.000Z",
    },
    identity: { mattressId: "12-all-foam-mattress", podId: "pod-4" },
  });
  assert.deepEqual(payload.observations, [], "the rating controls do not fabricate observations");
  assert.deepEqual(buildRestTestFeedbackPayload({
    state: { observations: ["uncomfortable"], ratings: { comfort: 5 } },
    identity: { mattressId: "12-all-foam-mattress" },
  }).observations, ["uncomfortable"]);
  assert.equal(payload.favorite, false, "feedback must not silently become a favorite");
  assert.equal(payload.preferredPosition, "zero_gravity");
  assert.equal(buildRestTestFeedbackPayload({ state: {}, identity: {} }), null, "product identity is required");
}

function testDirectStartAndAutomaticTransitions() {
  let state = createInitialRestTestState();
  state = reduce(state, "BEGIN", { startedAt: "2026-07-22T00:00:00.000Z" });
  assert.equal(state.phase, REST_TEST_PHASES.READY, "a duration is required to start");

  state = reduce(state, "BEGIN", {
    durationId: "quick",
    startedAt: "2026-07-22T00:00:00.000Z",
    audioSnapshot: { trackId: "jazz", currentTime: 0, paused: false },
  });
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);
  assert.equal(state.durationId, "quick");
  assert.equal(state.activeTrackId, "jazz");
  assert.equal(state.transitionRemainingSeconds, 0);

  const before = state.stageRemainingSeconds;
  state = reduce(state, "TICK");
  assert.equal(state.stageRemainingSeconds, before, "positioning time must not consume active time");
  state = finishAutomaticTransition(state);
  assert.equal(state.phase, REST_TEST_PHASES.ACTIVE, "the first stage begins after its announcement");

  state = runActiveStage(state);
  assert.equal(state.stageIndex, 1);
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);
  assert.equal(state.transitionRemainingSeconds, 10);
  const sideRemaining = state.stageRemainingSeconds;
  state = reduce(state, "TICK");
  assert.equal(state.stageRemainingSeconds, sideRemaining, "transition time must stay outside active timing");

  state = reduce(state, "SET_OPENING_SPEECH_ACTIVE", { active: true });
  state = reduce(state, "OPENING_SPEECH_COMPLETE");
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);
  for (let index = 0; index < 9; index += 1) state = reduce(state, "TRANSITION_TICK");
  assert.equal(state.transitionRemainingSeconds, 1);
  state = reduce(state, "TRANSITION_TICK");
  assert.equal(state.phase, REST_TEST_PHASES.ACTIVE, "body transition must advance automatically after ten seconds");
}

function testPauseResumeRestartAndEarlyExit() {
  let state = createInitialRestTestState();
  state = reduce(state, "BEGIN", { durationId: "deep", startedAt: "2026-07-22T00:00:00.000Z" });
  state = finishAutomaticTransition(state);
  state = reduce(state, "TICK");
  const remaining = state.stageRemainingSeconds;
  state = reduce(state, "PAUSE");
  assert.equal(state.phase, REST_TEST_PHASES.PAUSED);
  assert.equal(state.pauseCount, 1);
  state = reduce(state, "TICK");
  assert.equal(state.stageRemainingSeconds, remaining);
  state = reduce(state, "RESUME");
  assert.equal(state.phase, REST_TEST_PHASES.ACTIVE);

  const partial = reduce(state, "END_EARLY", { completedAt: "2026-07-22T00:04:00.000Z" });
  const record = buildRestTestRecord(partial, { shopperId: "589424", podId: "pod-4" });
  assert.equal(record.eventType, "rest_test.incomplete");
  assert.equal(record.ambientSound, "jazz");

  const restarted = reduce(state, "RESTART");
  assert.equal(restarted.phase, REST_TEST_PHASES.READY);
  assert.equal(restarted.durationId, null);
  assert.equal(restarted.ambienceId, "jazz");
  assert.equal(restarted.startedAt, null);
}

function testInterjectionAndCompletion() {
  let state = createInitialRestTestState();
  state = reduce(state, "BEGIN", { durationId: "quick", startedAt: "2026-07-22T00:00:00.000Z" });
  state = finishAutomaticTransition(state);
  for (let index = 0; index < 30; index += 1) state = reduce(state, "TICK");
  assert.equal(state.stageActiveElapsedSeconds, 30);
  state = reduce(state, "MARK_INTERJECTION_FIRED", { stageId: "back_flat" });
  state = reduce(state, "MARK_INTERJECTION_FIRED", { stageId: "back_flat" });
  assert.deepEqual(state.interjectionFiredStageIds, ["back_flat"]);

  while (state.phase !== REST_TEST_PHASES.COMPLETED) {
    if (state.phase === REST_TEST_PHASES.POSITIONING) state = finishAutomaticTransition(state);
    else if (state.stageRemainingSeconds === 0) {
      const hold = reduce(state, "TICK");
      assert.equal(hold, state, "motion waits for the shopper after the countdown");
      state = reduce(state, "NEXT_STAGE");
    } else state = reduce(state, "TICK", { completedAt: "2026-07-22T00:07:00.000Z" });
  }
  assert.equal(state.overallActiveElapsedSeconds, 420);
  assert.deepEqual(state.completedStageIds, EXPECTED_STAGE_IDS);
}

function testDirectMotionAndSectionNavigation() {
  let state = createInitialRestTestState();
  state = reduce(state, "BEGIN", { durationId: "quick" });
  assert.equal(getRestTestStageForState(state).id, "back_flat");
  assert.equal(requiresRestTestPositionConfirmation(state), false);
  state = reduce(state, "CHANGE_SECTION", { section: "motion" });
  assert.equal(getRestTestStageForState(state).id, "zero_gravity");
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);
  assert.equal(requiresRestTestPositionConfirmation(state), true);
  assert.deepEqual(state.completedStageIds, []);
  state = reduce(state, "CONFIRM_POSITION");
  state = reduce(state, "CHANGE_SECTION", { section: "mattress" });
  assert.equal(getRestTestStageForState(state).id, "back_flat");
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);
  assert.equal(requiresRestTestPositionConfirmation(state), true);
  assert.deepEqual(state.completedStageIds, ["zero_gravity"]);
  const finishing = reduce(state, "FINISH_GUIDE");
  assert.equal(getRestTestStageForState(finishing).id, "final_flat");
  assert.equal(requiresRestTestPositionConfirmation(finishing), true);
  state = reduce(state, "CHANGE_SECTION", { section: "motion" });
  assert.equal(getRestTestStageForState(state).id, "zero_gravity");
  assert.deepEqual(state.completedStageIds, ["zero_gravity"]);

  const mattressOnly = reduce(createInitialRestTestState({ motionAvailable: false }), "BEGIN", { durationId: "quick" });
  assert.equal(reduce(mattressOnly, "CHANGE_SECTION", { section: "motion" }), mattressOnly);
  let motionOnly = reduce(reduce(createInitialRestTestState(), "BEGIN", { durationId: "quick" }), "CHANGE_SECTION", { section: "motion" });
  while (motionOnly.phase !== REST_TEST_PHASES.COMPLETED) {
    motionOnly = reduce(motionOnly, motionOnly.phase === REST_TEST_PHASES.POSITIONING ? "CONFIRM_POSITION" : "NEXT_STAGE");
  }
  assert.equal(motionOnly.completionStatus, "incomplete");
  assert.equal(motionOnly.completedStageIds.includes("back_flat"), false);
}

function testShopperControlsAndLegacyRestore() {
  let state = createInitialRestTestState({
    durationId: "quick", startedAt: "2026-11-27T10:00:00.000Z",
    phase: REST_TEST_PHASES.ACTIVE, stageIndex: 3, stageRemainingSeconds: 1,
  });
  state = reduce(state, "TICK");
  assert.equal(getRestTestStageForState(state).id, "zero_gravity");
  assert.equal(state.stageRemainingSeconds, 0);
  state = reduce(state, "MORE_TIME");
  assert.equal(state.stageRemainingSeconds, 30);
  state = reduce(state, "FINISH_GUIDE");
  assert.equal(getRestTestStageForState(state).id, "final_flat");
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);
  assert.equal(state.finishRequested, true);
  state = reduce(state, "CONFIRM_POSITION");
  assert.equal(state.phase, REST_TEST_PHASES.COMPLETED);
  assert.equal(state.completionStatus, "incomplete");
  assert.deepEqual(state.completedStageIds, ["zero_gravity"]);
  const v1 = restoreRestTestState({ ...state, version: 1, stageIndex: 5 });
  assert.equal(getRestTestStageForState(v1).id, "final_flat");
  assert.equal(v1.version, 2);
  const observations = reduce(state, "TOGGLE_OBSERVATION", { value: "too_firm" });
  assert.deepEqual(observations.observations, ["too_firm"]);
  assert.deepEqual(reduce(observations, "TOGGLE_OBSERVATION", { value: "too_firm" }).observations, []);
}

function testFailuresAndSafeRestore() {
  let state = createInitialRestTestState();
  state = reduce(state, "BEGIN", { durationId: "quick" });
  state = { ...state, stageIndex: 3 };
  state = reduce(state, "BASE_FAILURE");
  assert.equal(state.phase, REST_TEST_PHASES.BASE_FAILURE);
  assert.ok(REST_TEST_BASE_FAILURE_SPEECH.includes("continue evaluating"));
  state = reduce(state, "CONTINUE_FLAT");
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);

  const restored = restoreRestTestState({
    ...createInitialRestTestState({ durationId: "quick" }),
    phase: REST_TEST_PHASES.ACTIVE,
    startedAt: "2026-07-22T00:00:00.000Z",
    stageRemainingSeconds: 41,
  });
  assert.equal(restored.phase, REST_TEST_PHASES.PAUSED);
  assert.equal(restored.resumePhase, REST_TEST_PHASES.ACTIVE);
  assert.equal(restored.stageRemainingSeconds, 41);
}

function testPhysicalControlCopyUsesActualCapability() {
  const stage = REST_TEST_STAGES.find((item) => item.id === "zero_gravity");
  const automated = getRestTestPositioningCopy({
    stage,
    physicalControl: { baseAutomationAvailable: true, status: "applied", fault: null },
  });
  assert.equal(automated.mode, "automated");
  assert.equal(automated.instruction, "I’m moving the base to Zero Gravity.");
  assert.match(automated.supporting, /controlling the base/);

  const manual = getRestTestPositioningCopy({
    stage,
    physicalControl: { baseAutomationAvailable: false, status: "idle", fault: null },
  });
  assert.equal(manual.mode, "manual");
  assert.equal(manual.instruction, stage.manualInstruction);
  assert.doesNotMatch(manual.supporting, /controlling the base|guiding this change/);

  const failed = getRestTestPositioningCopy({
    stage,
    physicalControl: { baseAutomationAvailable: true, status: "failed", fault: "COMMAND_ACK_TIMEOUT" },
  });
  assert.equal(failed.mode, "failed");
  assert.equal(failed.instruction, stage.manualInstruction);
  assert.match(failed.supporting, /isn’t available/);
}

function testMotionVariants() {
  const flatIds = ["back_flat", "side_flat", "back_recalibration", "final_flat"];
  for (const durationId of ["quick", "deep"]) {
    let state = reduce(createInitialRestTestState({ motionAvailable: false }), "BEGIN", { durationId });
    for (const id of flatIds) {
      assert.equal(getRestTestStageForState(state).id, id);
      assert.doesNotMatch(getRestTestStageForState(state).manualInstruction, /remote/i);
      state = runActiveStage(finishAutomaticTransition(state));
    }
    assert.equal(state.phase, REST_TEST_PHASES.COMPLETED);
    assert.deepEqual(state.completedStageIds, flatIds);
    assert.equal(state.overallActiveElapsedSeconds, REST_TEST_DURATIONS[durationId].totalSeconds);
    assert.equal(reduce(state, "RESTART").motionAvailable, false);
  }

  let state = reduce(createInitialRestTestState(), "BEGIN", { durationId: "quick" });
  for (let stage = 0; stage < 3; stage += 1) state = runActiveStage(finishAutomaticTransition(state));
  assert.equal(getRestTestStageForState(state).id, "zero_gravity");
  state = reduce(state, "OPENING_SPEECH_COMPLETE");
  for (let tick = 0; tick < 60; tick += 1) state = reduce(state, "TRANSITION_TICK");
  assert.equal(state.phase, REST_TEST_PHASES.POSITIONING);
  assert.equal(state.stageRemainingSeconds, 75);
  const restoredOnPod6 = restoreRestTestState(state, false);
  assert.equal(getRestTestStageForState(restoredOnPod6).id, "final_flat");
  assert.equal(restoredOnPod6.motionAvailable, false);
  state = reduce(state, "CONFIRM_POSITION");
  assert.equal(state.phase, REST_TEST_PHASES.ACTIVE);
  state = reduce(state, "TICK");
  state = reduce(state, "SKIP_MOTION");
  assert.equal(state.motionSkipped, true);
  assert.equal(getRestTestStageForState(state).id, "final_flat");
  assert.equal(state.stageRemainingSeconds, 234);
  assert.equal(reduce(state, "TRANSITION_TICK"), state);
  state = runActiveStage(finishAutomaticTransition(state));
  assert.deepEqual(state.completedStageIds, [...flatIds.slice(0, -1), "zero_gravity", "final_flat"]);
  assert.equal(state.overallActiveElapsedSeconds, 420);
}

async function loadAudioController() {
  const source = await readFile(new URL("../src/iot/ambientAudioController.js", import.meta.url), "utf8");
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
}

async function testPersistentJazzController() {
  const instances = [];
  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.loop = false;
      this.preload = "";
      this.volume = 1;
      this.currentTime = 0;
      this.paused = true;
      instances.push(this);
    }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  globalThis.Audio = FakeAudio;
  globalThis.window = globalThis;
  const { createAmbientAudioController } = await loadAudioController();
  const controller = createAmbientAudioController({ track: REST_TEST_AMBIENCE.jazz.src, volume: 0.38 });

  controller.start(undefined, { fadeMs: 0 });
  const jazz = instances.at(-1);
  assert.equal(jazz.loop, true);
  assert.equal(jazz.volume, 0.38);
  assert.equal(controller.getSnapshot().trackId, "jazz");
  jazz.currentTime = 12.5;
  controller.pause({ fadeMs: 0 });
  assert.equal(jazz.paused, true, "speech pause must fully pause jazz");
  assert.equal(jazz.currentTime, 12.5, "speech pause must preserve playback position");
  controller.resume();
  assert.equal(instances.length, 1, "resume must reuse the persistent audio instance");
  assert.equal(jazz.currentTime, 12.5);
  controller.stop();
  assert.equal(controller.getSnapshot().hasAudio, false);
  delete globalThis.Audio;
}

async function testAssetsAndCustomerSurface() {
  for (const source of [REST_TEST_AMBIENCE.jazz.src, ...new Set(REST_TEST_STAGES.map((stage) => stage.visual))]) {
    await access(new URL(source));
  }
  const panelSource = await readFile(new URL("../src/components/pod/PodRestPanels.jsx", import.meta.url), "utf8");
  const hookSource = await readFile(new URL("../src/hooks/useGuidedRestTest.js", import.meta.url), "utf8");
  for (const removedText of ["Begin Rest Test", "Position Ready", "rest-begin-test"]) {
    assert.equal(panelSource.includes(removedText), false, `${removedText} must be removed`);
  }
  assert.match(panelSource, /controller\.start\(selected\)/, "the Start button starts the chosen duration");
  assert.match(panelSource, /controller\.confirmPosition/, "the base timer requires confirmation");
  assert.equal(hookSource.includes(".duck()"), false, "jazz must pause rather than duck for TTS");
  assert.equal(hookSource.includes("REST_TEST_AMBIENCE.jazz.src"), true);
}

testProgramContract();
testFeedbackContract();
testDirectStartAndAutomaticTransitions();
testPauseResumeRestartAndEarlyExit();
testInterjectionAndCompletion();
testDirectMotionAndSectionNavigation();
testShopperControlsAndLegacyRestore();
testFailuresAndSafeRestore();
testPhysicalControlCopyUsesActualCapability();
testMotionVariants();
await testPersistentJazzController();
await testAssetsAndCustomerSurface();

console.log("Rest Test program tests passed: feedback contract, automatic flow, exact timing, persistent jazz, pause/resume, and assets.");
