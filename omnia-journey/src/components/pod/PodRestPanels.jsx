import { FEEDBACK_SYNC_EVENT, getPendingRestTestFeedback } from "@/lib/restTestFeedbackSave";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Home,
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
} from "@/lib/restTestProgram.mjs";
import { getRestTestPositioningCopy } from "@/lib/restTestPresentation.mjs";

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
      <h1>Ready to try this bed?</h1>
      <p>Lie down in your usual sleep position. I’ll guide you from there.</p>
      {controller.state.motionAvailable && (
        <small>You’ll try the mattress flat, then see how it feels with the base raised.</small>
      )}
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

function RestTestProgress({ motionAvailable, current }) {
  const steps = motionAvailable ? ["Mattress", "Motion base", "Feedback"] : ["Mattress", "Feedback"];
  const currentIndex = steps.indexOf(current);
  return (
    <ol className="pod-trial-progress" aria-label="Rest Test progress">
      {steps.map((step, index) => (
        <li key={step} aria-current={index === currentIndex ? "step" : undefined}>
          {index < currentIndex && <Check size={16} aria-hidden="true" />}
          {step}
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

function ActiveRestTest({ controller, physicalControl, focused }) {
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
  const title = stage.id === "zero_gravity" ? "Try Zero Gravity"
    : stage.id === "snore" ? "Try the head-raised position" : stage.name;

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
      <RestTestProgress motionAvailable={state.motionAvailable && !state.motionSkipped} current={inMotionStep ? "Motion base" : "Mattress"} />
      <div className="pod-trial-stage">
        <RestVisual stage={stage} paused={isPaused} />
        <div className="pod-trial-stage-copy">
          <h2>{isPaused ? "Rest Test paused" : title}</h2>
          {isBaseFailure ? (
            <p role="alert">This base position is unavailable. You can finish the mattress trial flat.</p>
          ) : isPositioning ? (
            <>
              <p data-rest-test-control-mode={state.motionAvailable ? positioningCopy.mode : undefined}>
                {positioningCopy.instruction}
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
              <p>{isPaused ? "Continue whenever you’re ready." : stage.quietPrompt}</p>
              <small className="pod-trial-time"><strong>{time}</strong> remaining in this position</small>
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
                    I’m in position
                  </button>
                )}
                <button
                  type="button"
                  data-testid="rest-pause-test"
                  onClick={controller.pause}
                  className={isPositioning && controller.requiresPositionConfirmation ? undefined : "pod-trial-action"}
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
            <button type="button" data-testid="rest-end-test" onClick={() => setConfirmAction("end")}>
              <Square size={15} aria-hidden="true" /> End Test
            </button>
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
            aria-pressed={value === option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={[
              "min-h-[44px] rounded-[10px] border px-2.5 text-xs font-black",
              value === option.value ? "border-[#355ff1] bg-[#eef3ff] text-[#234ee8]" : "border-[#dbe5ff] bg-white text-slate-600",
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

function RestTestCompletion({ controller, onBackHome, onTryAnotherMattress, onReviewSetup, onAskStation, focused }) {
  const [saveStatus, setSaveStatus] = useState({ state: "idle", favorite: false });
  const [favoriteSaved, setFavoriteSaved] = useState(false);
  const saving = saveStatus.state === "saving";
  const saved = saveStatus.state === "saved";
  const failed = saveStatus.state === "failed";
  const pending = saveStatus.state === "pending";
  useEffect(() => {
    const startedAt = controller.state.startedAt;
    const restore = (status, favorite) => {
      setSaveStatus({ state: status, favorite });
      if (status === "saved" && favorite) setFavoriteSaved(true);
    };
    const savedLocally = getPendingRestTestFeedback(startedAt);
    if (savedLocally?.startedAt === startedAt && savedLocally) restore("pending", savedLocally.favorite);
    const onProgress = ({ detail }) => {
      if (detail.startedAt === startedAt && detail.status !== "pending") restore(detail.status, detail.favorite);
    };
    window.addEventListener(FEEDBACK_SYNC_EVENT, onProgress);
    return () => window.removeEventListener(FEEDBACK_SYNC_EVENT, onProgress);
  }, [controller.state.startedAt]);
  const hasRatings = Object.values(controller.state.ratings || {}).some((value) => Number(value) >= 1);
  async function save(favorite) {
    setSaveStatus({ state: "saving", favorite });
    try {
      await (favorite ? controller.saveFavorite() : controller.saveFeedback());
      setSaveStatus({ state: "saved", favorite });
      if (favorite) setFavoriteSaved(true);
    } catch (error) {
      setSaveStatus({ state: error?.pending ? "pending" : "failed", favorite });
    }
  }

  function changeRating(field, value) {
    controller.rate(field, value);
    if (saved) setSaveStatus({ state: "idle", favorite: false });
  }
  const completed = controller.state.completedStageIds;
  const positionOptions = controller.state.motionAvailable ? [
    { value: "flat", label: "Flat" },
    ...(completed.includes("zero_gravity") ? [{ value: "zero_gravity", label: "Zero Gravity" }] : []),
    ...(completed.includes("snore") ? [{ value: "snore", label: "Head raised" }] : []),
  ] : [];
  const triedMotion = positionOptions.length > 1;
  const { comfort, pressureRelief } = controller.state.ratings;
  const nextAction = comfort > 0 && comfort <= 2 || pressureRelief > 0 && pressureRelief <= 2
    ? "Compare another mattress in the same sleep position and notice what feels different."
    : "Use this feel as a reference if you try another mattress.";

  return (
    <ShowroomPanel
      tone="frost"
      data-testid="rest-test-completion"
      data-rest-test-state="completed"
      className="pod-trial-feedback h-full min-h-0 overflow-y-auto p-[9px]"
    >
      {focused && <RestTestProgress motionAvailable={triedMotion} current="Feedback" />}
      <div className="grid min-h-0 gap-2 lg:grid-cols-[minmax(230px,0.6fr)_minmax(0,1.4fr)]">
        <section className="flex min-h-0 flex-col justify-center px-3 py-2">
          <h2 className="mt-1 text-[clamp(1.5rem,2.65vw,2.3rem)] font-black leading-none text-slate-950">How did this bed feel?</h2>
          <p className="mt-1 text-[0.73rem] leading-snug text-slate-600">Rate how the mattress felt while you were lying flat.</p>
        </section>

        <section className="grid min-h-0 gap-2 lg:grid-cols-2">
          <div className="grid content-center gap-1.5">
            <FivePointRating label="Overall comfort" value={controller.state.ratings.comfort} onChange={(value) => changeRating("comfort", value)} testId="rest-rating-comfort" disabled={saving} />
            <FivePointRating label="Pressure relief" value={controller.state.ratings.pressureRelief} onChange={(value) => changeRating("pressureRelief", value)} testId="rest-rating-pressure" disabled={saving} />
            <FivePointRating label="Support" value={controller.state.ratings.support} onChange={(value) => changeRating("support", value)} testId="rest-rating-support" disabled={saving} />
          </div>
          <div className="grid content-center gap-1.5">
            {triedMotion && <CompactOptionGroup label="Which position would you use again?" options={positionOptions} value={controller.state.preferredPosition} onChange={(value) => {
              controller.setPreferredPosition(value);
              if (saved) setSaveStatus({ state: "idle", favorite: false });
            }} testId="rest-best-position" disabled={saving} />}
            {saving ? <p role="status" className="text-[0.7rem] font-bold text-slate-700">Saving feedback…</p> : null}
            {pending ? <p role="status" className="text-[0.7rem] font-bold text-amber-900">Feedback is on this device and waiting to sync.</p> : null}
            {saved ? <p role="status" className="rounded-[11px] bg-emerald-50 px-2.5 py-2 text-[0.7rem] font-bold text-emerald-800">{saveStatus.favorite ? "Feedback and favorite saved." : "Feedback saved."} Snoozer can use it for your next step.</p> : null}
            {failed ? <p role="alert" className="text-[0.7rem] font-bold text-amber-900">Couldn’t save feedback. Your ratings are still here.</p> : null}
            {saved && <p className="text-sm text-slate-700">{nextAction}</p>}
            {saved && focused && (
              <button type="button" aria-haspopup="dialog" onClick={onAskStation}
                className="min-h-11 rounded-xl bg-[#2f57e8] px-3 text-sm font-bold text-white focus-visible:ring-4 focus-visible:ring-indigo-200"
              >Continue at Ask Snoozer</button>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="rest-save-feedback"
                disabled={!hasRatings || saving}
                onClick={() => void save(false)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[11px] bg-[#355ff1] px-2 text-[0.66rem] font-black text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                {saved ? <Check className="h-3.5 w-3.5" /> : null} {saved ? "Saved" : failed && !saveStatus.favorite ? "Retry Feedback" : "Save Feedback"}
              </button>
              <button
                type="button"
                data-testid="rest-save-favorite"
                disabled={!hasRatings || saving}
                onClick={() => void save(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[11px] border border-[#dbe5ff] bg-white px-2 text-[0.66rem] font-black text-[#355ff1] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {favoriteSaved ? <Check className="h-3.5 w-3.5" /> : <Star className="h-3.5 w-3.5" />} {failed && saveStatus.favorite ? "Retry Favorite" : favoriteSaved ? "Saved" : "Favorite"}
              </button>
              <button type="button" onClick={focused ? onReviewSetup : onBackHome} disabled={saving} className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[11px] border border-[#dbe5ff] bg-white px-2 text-[0.66rem] font-black text-slate-800">
                {focused ? "Review this setup" : <><Home className="h-3.5 w-3.5" /> Pod Home</>}
              </button>
              <button type="button" onClick={onTryAnotherMattress} disabled={saving} className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[11px] border border-[#dbe5ff] bg-white px-2 text-[0.66rem] font-black text-[#2340b8]">
                Compare another mattress <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </ShowroomPanel>
  );
}

export function GuidedRestTest({ controller, podLabel = "this pod", mattressTitle, onBackHome, onTryAnotherMattress, onReviewSetup, onAskStation, physicalControl, focused }) {
  if (!controller) return null;
  if (controller.state.phase === REST_TEST_PHASES.COMPLETED) {
    return <RestTestCompletion controller={controller} onBackHome={onBackHome} onTryAnotherMattress={onTryAnotherMattress} onReviewSetup={onReviewSetup} onAskStation={onAskStation} focused={focused} />;
  }
  if (controller.state.phase === REST_TEST_PHASES.READY || controller.state.phase === REST_TEST_PHASES.ENDED_EARLY) {
    return <RestTestEntry controller={controller} podLabel={podLabel} mattressTitle={mattressTitle} focused={focused} />;
  }
  return <ActiveRestTest controller={controller} physicalControl={physicalControl} focused={focused} />;
}

export default GuidedRestTest;
