import { FEEDBACK_SYNC_EVENT, REST_TEST_VISIT_REQUIRED, getPendingRestTestFeedback } from "@/lib/restTestFeedbackSave";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Home,
  Plus,
  Pause,
  Play,
  RotateCcw,
  Square,
  Star,
} from "lucide-react";

import { ShowroomPanel } from "@/components/showroom/ShowroomPrimitives";
import snoozerRestChoiceImg from "@/assets/avatars/snoozer-rest-choice.png";
import {
  REST_TEST_DURATIONS,
  REST_TEST_PHASES,
  getRestTestPreferenceRecap,
} from "@/lib/restTestProgram.mjs";
import { getRestTestPositioningCopy } from "@/lib/restTestPresentation.mjs";
import { RestMotionVisual } from "./RestMotionVisual";
import { RestTestNext } from "./RestTestNext";
import "./rest-motion-visual.css";

export function PodRestStartSection({ podLabel, flowOptions = [], onChooseMode }) {
  const ids = flowOptions.length ? flowOptions.map((flow) => flow.id).slice(0, 2) : ["quick", "deep"];
  const cards = ids.map((id) => {
    const duration = REST_TEST_DURATIONS[id] || REST_TEST_DURATIONS.quick;
    return {
      ...duration,
      subtitle: id === "deep" ? "More time to settle in" : "Quick feel check",
      accent: id === "deep" ? "blue" : "orange",
    };
  });

  return (
    <ShowroomPanel data-pod-text-card="pod-home" className="h-full overflow-hidden p-[12px]" tone="frost">
      <div className="flex items-center gap-3">
        <img src={snoozerRestChoiceImg} alt="Snoozer, your Rest Test guide" className="h-[68px] w-[86px] shrink-0 object-contain" />
        <div>
          <h2 className="text-[clamp(1.55rem,2.4vw,2rem)] font-black leading-none tracking-tight text-slate-950">Start Your Rest Test</h2>
          <p className="mt-1 text-[clamp(0.82rem,1.2vw,1rem)] leading-snug text-slate-600">
            Try {podLabel} your way. Choose 7 or 15 minutes to begin.
          </p>
        </div>
      </div>
      <div className="mt-2 grid gap-3 md:grid-cols-2">
        {cards.map((card) => (
          <button
            type="button"
            key={card.id}
            onClick={() => onChooseMode?.(card.id)}
            className={[
              "flex min-h-[88px] items-center justify-between gap-4 rounded-[16px] border bg-white px-4 py-3 text-left shadow-[0_12px_26px_rgba(35,58,117,0.08)]",
              card.accent === "orange" ? "border-orange-200" : "border-blue-200",
            ].join(" ")}
          >
            <span>
              <span className="block text-[clamp(1rem,1.45vw,1.2rem)] font-black text-slate-950">{card.label}</span>
              <span className="mt-0.5 block text-[0.78rem] font-semibold text-slate-600">{card.subtitle}</span>
            </span>
            <span className={card.accent === "orange" ? "text-[#ff8f1f]" : "text-[#355ff1]"}><ArrowRight className="h-5 w-5" /></span>
          </button>
        ))}
      </div>
    </ShowroomPanel>
  );
}

function ConfirmBar({ action, onCancel, onConfirm }) {
  if (!action) return null;
  const isRestart = action === "restart";
  return (
    <div className="absolute inset-x-2 bottom-2 z-20 flex min-h-[52px] items-center justify-between gap-3 rounded-[14px] border border-amber-200 bg-white px-3 py-2 shadow-[0_14px_34px_rgba(15,23,42,0.18)]">
      <p className="min-w-0 text-[0.74rem] font-bold leading-tight text-slate-700">
        {isRestart
          ? "Restart this Rest Test from the beginning?"
          : "End this Rest Test? Your progress on this mattress will be saved as incomplete."}
      </p>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={onCancel} className="min-h-[44px] rounded-[12px] border px-3 text-xs font-black">
          Cancel
        </button>
        <button
          type="button"
          data-testid={`rest-confirm-${action}`}
          onClick={onConfirm}
          className="min-h-[44px] rounded-[12px] bg-slate-900 px-3 text-xs font-black text-white"
        >
          {isRestart ? "Restart" : "End Test"}
        </button>
      </div>
    </div>
  );
}

function RestTestEntry({ controller, podLabel, mattressTitle, focused }) {
  const [choosing, setChoosing] = useState(false);
  const [selected, setSelected] = useState("quick");
  const start = () => controller.start(selected);

  return (
    <section
      data-testid="rest-test-entry"
      data-rest-test-state="entry"
      className={focused ? "pod-trial-entry" : "pod-trial-entry pod-trial-entry--lab"}
    >
      <img
        src={focused ? "/snoozer-avatar.png" : snoozerRestChoiceImg}
        alt="Snoozer"
        data-testid="rest-test-entry-snoozer"
      />
      <div className="pod-trial-display">{podLabel}{mattressTitle && " · " + mattressTitle}</div>
      <h1>See how this bed feels.</h1>
      <p>Lie down in your usual sleep position. I’ll guide you from there.</p>
      <button
        type="button"
        className="welcome-arrival__start pod-trial-start"
        data-testid={"rest-duration-" + selected}
        onClick={start}
      >
        Start Rest Test <ArrowRight aria-hidden="true" size={21} />
      </button>
      <div className="pod-trial-duration">
        <span>{selected === "quick" ? "7 minutes" : "15 minutes"}</span>
        <button type="button" aria-expanded={choosing} aria-controls="rest-test-duration-options" onClick={() => setChoosing(!choosing)}>
          Change duration
        </button>
      </div>
      <div id="rest-test-duration-options" className="pod-trial-duration-options" hidden={!choosing}>
        {Object.values(REST_TEST_DURATIONS).map((option) => (
          <button type="button" key={option.id} aria-pressed={selected === option.id} onClick={() => {
            setSelected(option.id);
            setChoosing(false);
          }}>{option.id === "quick" ? "7 minutes" : "15 minutes"}</button>
        ))}
      </div>
    </section>
  );
}

function RestTestProgress({ motionAvailable, current, controls }) {
  const steps = motionAvailable ? ["Mattress", "Motion base", "Preferences"] : ["Mattress", "Preferences"];
  const currentIndex = steps.indexOf(current);
  return (
    <ol className="pod-trial-progress" aria-label="Rest Test progress">
      {steps.map((step, index) => (
        <li key={step} aria-current={index === currentIndex ? "step" : undefined}>
          {index !== currentIndex && controls?.[step] ? (
            <button type="button" onClick={controls[step]}>{step}</button>
          ) : (
            <>{index < currentIndex && <Check size={16} aria-hidden="true" />}{step}</>
          )}
        </li>
      ))}
    </ol>
  );
}

function RestVisual({ stage, paused }) {
  const [failedSrc, setFailedSrc] = useState("");

  useEffect(() => {
    setFailedSrc("");
  }, [stage.visual]);

  return (
    <div className="pod-trial-pose">
      {failedSrc !== stage.visual ? (
        <img
          key={stage.id}
          src={stage.visual}
          alt={`Snoozer demonstrating ${stage.positionLabel}`}
          data-testid="rest-test-pose"
          data-rest-test-pose-stage={stage.id}
          onError={() => setFailedSrc(stage.visual)}
          className={[
            "rest-test-visual-enter",
            paused ? "rest-test-visual-paused" : "rest-test-visual-breathe",
          ].join(" ")}
        />
      ) : (
        <div className="px-4 text-center text-sm font-bold text-slate-600">{stage.positionLabel}</div>
      )}
    </div>
  );
}

function ActiveRestTest({ controller, physicalControl, focused, sleepPosition }) {
  const [confirmAction, setConfirmAction] = useState("");
  const { state, stage } = controller;
  const isPaused = state.phase === REST_TEST_PHASES.PAUSED;
  const isPositioning = [REST_TEST_PHASES.POSITIONING, REST_TEST_PHASES.STARTING].includes(state.phase);
  const isBaseFailure = state.phase === REST_TEST_PHASES.BASE_FAILURE;
  const motionPosition = state.motionAvailable && stage.baseTarget !== "flat";
  const inMotionStep = state.motionAvailable && !state.motionSkipped && (motionPosition || stage.id === "final_flat");
  const seconds = state.stageRemainingSeconds;
  const time = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  const positioningCopy = getRestTestPositioningCopy({ stage, physicalControl });
  const positionInstruction = stage.id === "zero_gravity"
    ? "The head rises first, then the legs. Try Zero Gravity with the handheld remote."
    : stage.id === "back_flat" && state.returningToFlat
      ? "Use the handheld remote to bring the bed back to flat. Then settle onto your back."
      : positioningCopy.instruction;
  const isActive = state.phase === REST_TEST_PHASES.ACTIVE;
  const title = stage.id === "zero_gravity" ? (isPositioning ? "See Zero Gravity in motion" : "Now it’s your turn")
    : stage.id === "snore" ? "Try the Snore preset"
    : stage.id === "final_flat" && state.motionAvailable ? "Bring the bed back to flat"
    : stage.name;
  const quietPrompt = stage.id === "side_flat" && String(sleepPosition).toLowerCase() === "side"
    ? "As you settle on your side, notice any pressure at your shoulder or hip."
    : stage.id === "zero_gravity"
      ? "Make small adjustments with the remote. Notice how your lower back feels compared with lying flat."
      : stage.quietPrompt;

  return (
    <ShowroomPanel
      tone="frost"
      data-testid="rest-test-active"
      data-rest-test-state={state.phase}
      data-rest-test-stage={stage.id}
      data-rest-test-audio-status={controller.audioSnapshot?.status || "idle"}
      data-rest-test-audio-track={controller.audioSnapshot?.trackId || state.activeTrackId}
      data-rest-test-audio-volume={controller.audioSnapshot?.volume ?? state.volume}
      data-rest-test-audio-time={controller.audioSnapshot?.currentTime || state.audioPlaybackPosition || 0}
      data-rest-test-audio-paused={controller.audioSnapshot?.paused ? "true" : "false"}
      data-rest-test-audio-present={controller.audioSnapshot?.hasAudio ? "true" : "false"}
      className={focused ? "pod-trial-active" : "pod-trial-active pod-trial-active--lab"}
    >
      <RestTestProgress motionAvailable={state.motionAvailable} current={inMotionStep ? "Motion base" : "Mattress"}
        controls={focused && !isBaseFailure && !state.finishRequested ? {
          Mattress: () => controller.changeSection("mattress"),
          "Motion base": () => controller.changeSection("motion"),
          Preferences: controller.finishGuide,
        } : undefined} />
      <div className="pod-trial-stage">
        {state.motionAvailable && (motionPosition || stage.id === "final_flat")
          ? <RestMotionVisual key={stage.id} stageId={stage.id} paused={isPaused} />
          : <RestVisual stage={stage} paused={isPaused} />}
        <div className="pod-trial-stage-copy">
          <h2>{isPaused ? "Rest Test paused" : title}</h2>
          {isBaseFailure ? (
            <p role="alert">This base position is unavailable. You can finish the mattress trial flat.</p>
          ) : isPositioning ? (
            <>
              <p data-rest-test-control-mode={state.motionAvailable ? positioningCopy.mode : undefined}>
                {positionInstruction}
              </p>
              <small>
                {controller.requiresPositionConfirmation ? "When you’re settled, tap I’m in position."
                  : state.transitionRemainingSeconds > 0 && !state.openingSpeechActive
                    ? "The timer starts in " + state.transitionRemainingSeconds + " seconds."
                    : "The test will begin shortly."}
              </small>
            </>
          ) : (
            <>
              <p>{isPaused ? "Continue whenever you’re ready." : quietPrompt}</p>
              <small className="pod-trial-time">{seconds === 0
                ? "Ready for the next position when you are."
                : <><strong>{time}</strong> remaining in this position</>}</small>
            </>
          )}

          <div className="pod-trial-controls">
            {isPaused ? (
              <button type="button" data-testid="rest-resume-active" onClick={controller.resume} className="pod-trial-action">
                <Play size={19} aria-hidden="true" /> Resume Test
              </button>
            ) : isBaseFailure ? (
              <>
                <button type="button" onClick={controller.continueFlat} className="pod-trial-action">Continue flat</button>
                <button type="button" onClick={controller.tryBaseAgain}>Try again</button>
              </>
            ) : (
              <>
                {isPositioning && controller.requiresPositionConfirmation && (
                  <button type="button" onClick={controller.confirmPosition} data-testid="rest-position-ready" className="pod-trial-action">
                    {state.finishRequested ? "I’m flat" : "I’m in position"}
                  </button>
                )}
                {isActive && (
                  <>
                    <button type="button" onClick={controller.nextStage} className="pod-trial-action">
                      {stage.id === "final_flat" ? "Save my preferences" : "Next"} <ArrowRight size={18} aria-hidden="true" />
                    </button>
                    <button type="button" onClick={controller.moreTime} title="Add 30 seconds"><Plus size={17} aria-hidden="true" /> More time</button>
                  </>
                )}
                <button
                  type="button"
                  data-testid="rest-pause-test"
                  onClick={controller.pause}
                  className={isPositioning && !controller.requiresPositionConfirmation ? "pod-trial-action" : undefined}
                >
                  <Pause size={19} aria-hidden="true" /> {focused ? "Pause Rest Test" : "Pause"}
                </button>
                {motionPosition && <button type="button" onClick={controller.skipMotion}>Skip motion</button>}
              </>
            )}
            {isPaused && (
              <button type="button" data-testid="rest-restart-test" onClick={() => setConfirmAction("restart")}>
                <RotateCcw size={16} aria-hidden="true" /> Restart Test
              </button>
            )}
            {focused ? (
              !state.finishRequested && !(isActive && stage.id === "final_flat") &&
                <button type="button" data-testid="rest-end-test" onClick={controller.finishGuide}>Finish &amp; save preferences</button>
            ) : (
              <button type="button" data-testid="rest-end-test" onClick={() => setConfirmAction("end")}>
                <Square size={15} aria-hidden="true" /> End Test
              </button>
            )}
          </div>
        </div>
      </div>

      <ConfirmBar
        action={confirmAction}
        onCancel={() => setConfirmAction("")}
        onConfirm={() => {
          if (confirmAction === "restart") controller.restart();
          else controller.endEarly();
          setConfirmAction("");
        }}
      />
    </ShowroomPanel>
  );
}

function FivePointRating({ label, value, onChange, testId, disabled }) {
  return (
    <fieldset className="min-w-0 rounded-[14px] border border-[#dbe5ff] bg-white px-2.5 py-2">
      <legend className="sr-only">{label}</legend>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[0.76rem] font-black text-slate-900">{label}</span>
        <div className="flex gap-1" data-testid={testId}>
          {[1, 2, 3, 4, 5].map((score) => (
            <button
              type="button"
              key={score}
              aria-label={`${label}: ${score} out of 5`}
              aria-pressed={value === score}
              disabled={disabled}
              onClick={() => onChange(score)}
              className={[
                "flex h-11 w-11 items-center justify-center rounded-full border text-xs font-black transition",
                value === score ? "border-[#355ff1] bg-[#355ff1] text-white" : "border-[#dbe5ff] bg-[#f8faff] text-slate-600",
              ].join(" ")}
            >
              {score}
            </button>
          ))}
        </div>
      </div>
    </fieldset>
  );
}

function CompactOptionGroup({ label, options, value, onChange, testId, disabled }) {
  const isSelected = (optionValue) => Array.isArray(value) ? value.includes(optionValue) : value === optionValue;
  return (
    <fieldset className="min-w-0 rounded-[14px] border border-[#dbe5ff] bg-white px-2.5 py-2">
      <legend className="sr-only">{label}</legend>
      <div className="grid min-w-0 gap-1.5" data-testid={testId}>
        <span className="text-sm font-bold text-slate-900">{label}</span>
        <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            aria-pressed={isSelected(option.value)}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={[
              "min-h-[44px] rounded-[10px] border px-2.5 text-xs font-black",
              isSelected(option.value) ? "border-[#355ff1] bg-[#eef3ff] text-[#234ee8]" : "border-[#dbe5ff] bg-white text-slate-600",
            ].join(" ")}
          >
            {option.label}
          </button>
        ))}
        </div>
      </div>
    </fieldset>
  );
}

const OBSERVATION_OPTIONS = [
  { value: "liked_mattress", label: "Liked the feel" },
  { value: "too_firm", label: "Too firm" },
  { value: "too_soft", label: "Too soft" },
  { value: "uncomfortable", label: "Felt pressure" },
];

function RestTestCompletion({
  controller, onBackHome, onTryAnotherMattress, onAskStation, onSavePreference, focused,
  assessment, firstName, mattressTitle, nextPod, savedPreference, speak,
}) {
  const [saveStatus, setSaveStatus] = useState("idle");
  const [favorite, setFavorite] = useState(false);
  const saving = saveStatus === "saving";
  const saved = saveStatus === "saved";
  const failed = saveStatus === "failed";
  const pending = saveStatus === "pending";
  const needsVisit = saveStatus === "visit-required";
  const { startedAt, completedAt, completedStageIds, motionAvailable, observations, ratings } = controller.state;

  useEffect(() => {
    if (savedPreference?.completedAt && savedPreference.completedAt === completedAt) {
      setSaveStatus("saved");
      setFavorite(savedPreference.favorite === true);
    }
    const waiting = getPendingRestTestFeedback(startedAt);
    if (waiting?.startedAt === startedAt && waiting) {
      setSaveStatus("pending");
      setFavorite(waiting.favorite === true);
    }
    const onProgress = ({ detail }) => {
      if (detail.startedAt === startedAt && detail.status !== "pending") {
        setSaveStatus(detail.status);
        if (detail.status === "saved") setFavorite(detail.favorite === true);
      }
    };
    window.addEventListener(FEEDBACK_SYNC_EVENT, onProgress);
    return () => window.removeEventListener(FEEDBACK_SYNC_EVENT, onProgress);
  }, [completedAt, savedPreference?.completedAt, savedPreference?.favorite, startedAt]);

  const hasPreferences = favorite || observations.length > 0 || controller.state.preferredPosition ||
    Object.values(ratings).some((value) => Number(value) >= 1);
  async function save() {
    if (saving || !hasPreferences) return;
    setSaveStatus("saving");
    try {
      await controller.saveFeedback({ favorite, narrate: !focused });
      setSaveStatus("saved");
    } catch (error) {
      setSaveStatus(error?.code === REST_TEST_VISIT_REQUIRED ? "visit-required" : error?.pending ? "pending" : "failed");
    }
  }

  const positionOptions = motionAvailable ? [
    { value: "flat", label: "Flat" },
    ...(completedStageIds.includes("zero_gravity") ? [{ value: "zero_gravity", label: "Zero Gravity" }] : []),
    ...(completedStageIds.includes("snore") ? [{ value: "snore", label: "Head raised" }] : []),
    ...(completedStageIds.includes("side_sleep") ? [{ value: "side_sleep", label: "Custom side-sleep" }] : []),
  ] : [];
  const triedMotion = positionOptions.length > 1;
  const sleepPosition = assessment?.answers?.sleepPosition || assessment?.sleepPosition;

  return (
    <ShowroomPanel
      tone="frost"
      data-testid="rest-test-completion"
      data-rest-test-state="completed"
      className="pod-trial-feedback h-full min-h-0 overflow-y-auto"
    >
      {focused && <RestTestProgress motionAvailable={triedMotion} current="Preferences" />}
      {saved && focused ? (
        <RestTestNext controller={controller} assessment={assessment} firstName={firstName} mattressTitle={mattressTitle}
          nextPod={nextPod} onAskStation={onAskStation} onTryAnotherMattress={onTryAnotherMattress}
          onSavePreference={onSavePreference} speak={speak} />
      ) : (
        <div className="pod-rest-preferences">
          <section className="pod-rest-preferences__intro">
            <h2>How did this bed feel?</h2>
            <p>{getRestTestPreferenceRecap(controller.state, sleepPosition)}</p>
          </section>
          <div className="pod-rest-preferences__form">
            <div className="pod-rest-preferences__ratings">
              <FivePointRating label="Overall comfort" value={ratings.comfort} onChange={(value) => controller.rate("comfort", value)} testId="rest-rating-comfort" disabled={saving} />
              <FivePointRating label="Pressure relief" value={ratings.pressureRelief} onChange={(value) => controller.rate("pressureRelief", value)} testId="rest-rating-pressure" disabled={saving} />
              <FivePointRating label="Support" value={ratings.support} onChange={(value) => controller.rate("support", value)} testId="rest-rating-support" disabled={saving} />
            </div>
            <div className="pod-rest-preferences__options">
              <CompactOptionGroup label="Anything you noticed? (optional)" options={OBSERVATION_OPTIONS} value={observations}
                onChange={controller.toggleObservation} testId="rest-observations" disabled={saving} />
              {triedMotion && <CompactOptionGroup label="Which position would you use again?" options={positionOptions}
                value={controller.state.preferredPosition} onChange={controller.setPreferredPosition} testId="rest-best-position" disabled={saving} />}
            </div>
            {saving && <p role="status">Saving your preferences…</p>}
            {pending && <p role="status">Your preferences are on this iPad and waiting to sync.</p>}
            {failed && <p role="alert">Couldn’t save your preferences. Your choices are still here.</p>}
            {needsVisit && <p role="alert">Choose Continue with Snooze Code at the top to connect your visit. Your choices are still here.</p>}
            {saved && <p role="status">Preferences saved.</p>}
            <div className="pod-rest-preferences__actions">
              <button type="button" data-testid="rest-save-feedback" disabled={!hasPreferences || saving} onClick={() => void save()}>
                {failed || pending || needsVisit ? "Try saving again" : "Save my preferences"}
              </button>
              <button type="button" data-testid="rest-save-favorite" aria-pressed={favorite} disabled={saving} onClick={() => setFavorite(!favorite)}>
                <Star size={17} aria-hidden="true" /> {favorite ? "Favorite selected" : "Mark as favorite"}
              </button>
              {!focused && <button type="button" onClick={onBackHome} disabled={saving}><Home size={17} aria-hidden="true" /> Pod Home</button>}
            </div>
          </div>
        </div>
      )}
    </ShowroomPanel>
  );
}

export function GuidedRestTest({ controller, podLabel = "this pod", mattressTitle, physicalControl, focused, assessment, ...completionProps }) {
  if (!controller) return null;
  if (controller.state.phase === REST_TEST_PHASES.COMPLETED) {
    return <RestTestCompletion controller={controller} focused={focused} assessment={assessment} mattressTitle={mattressTitle} {...completionProps} />;
  }
  if (controller.state.phase === REST_TEST_PHASES.READY || controller.state.phase === REST_TEST_PHASES.ENDED_EARLY) {
    return <RestTestEntry controller={controller} podLabel={podLabel} mattressTitle={mattressTitle} focused={focused} />;
  }
  return <ActiveRestTest controller={controller} physicalControl={physicalControl} focused={focused} sleepPosition={assessment?.answers?.sleepPosition || assessment?.sleepPosition} />;
}

export default GuidedRestTest;
