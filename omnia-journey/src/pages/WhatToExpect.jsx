import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Check, RotateCcw, Volume2, VolumeX } from "lucide-react";

import { getAssessment, getRewardAccessoriesProgress } from "@/lib/api";
import { useActiveJourney } from "@/journey/ActiveJourneyContext";
import { useShowroomHud } from "@/lib/snoozer/hud/useShowroomHud";
import { getWhatToExpectNarration, WHAT_TO_EXPECT_STEPS } from "@/lib/snoozer/hud/whatToExpectFallbacks";
import { useSessionStore } from "@/state/sessionStore";
import { DEVICE_HUMAN_HELP_EVENT } from "@/device/deviceActivityTracker";
import SessionGuide from "@/components/JourneySessionGuide";
import { ShowroomPageShell } from "@/components/showroom/ShowroomPrimitives";

function readAssessment(shopperId) {
  try {
    const saved = JSON.parse(sessionStorage.getItem("snooze.snapshot") || "null");
    return saved?.shopperId === shopperId ? saved : null;
  } catch { return null; }
}

function saveAssessment(snapshot) {
  try {
    sessionStorage.setItem("snooze.snapshot", JSON.stringify(snapshot));
    sessionStorage.setItem("snooze.shopperState", snapshot.shopperState || "NEW");
  } catch { /* Assessment routing can use the in-memory response. */ }
}

function completedRestTest(journey) {
  return Boolean(journey?.restTestState?.completedAt ||
    Object.values(journey?.podFeedback || {}).some((feedback) => feedback?.completedAt) ||
    Object.values(journey?.productFeedback || {}).some((feedback) => feedback?.source === "rest_test" && feedback.completedAt));
}

function Step({ index, title, description, complete, current, speaking }) {
  return (
    <li className="orientation-step" data-testid={"what-step-" + index}
      data-journey-state={complete ? "completed" : current ? "current" : "upcoming"}
      data-narrating={speaking ? "true" : undefined} aria-current={current ? "step" : undefined}>
      <span className="orientation-step__number" aria-hidden="true">
        {complete ? <Check size={16} strokeWidth={2.5} /> : index}
      </span>
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {complete || current ? <span className="orientation-step__status" data-journey-state-label="true">
        {complete ? "Completed" : "You’re here"}
      </span> : null}
    </li>
  );
}

export default function WhatToExpect() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { activeJourney } = useActiveJourney();
  const shopperId = useSessionStore((session) => session.shopperId || "");
  const [snapshot, setSnapshot] = useState(() => readAssessment(shopperId));
  const [accessories, setAccessories] = useState(null);
  const {
    currentJob, queue, say, voiceState, clearAll, noteUserInteraction, muted, setMuted,
  } = useShowroomHud();

  const heading = useRef(null);
  const started = useRef(false);
  const leaving = useRef(false);
  const replaying = useRef(false);

  const arrivalJobId = state?.verifiedArrival ? state.greetingJobId : null;
  const [greeting] = useState(() => arrivalJobId
    ? [currentJob, ...queue].find((job) => job?.id === arrivalJobId)?.captions || voiceState?.lastText || ""
    : "");
  const greetingInQueue = Boolean(arrivalJobId &&
    (currentJob?.id === arrivalJobId || queue.some((job) => job.id === arrivalJobId)));

  const assessment = Boolean(activeJourney?.canonicalRecommendation || activeJourney?.assessmentContext ||
    snapshot?.assessment || ["ASSESSED", "PROFILED"].includes(snapshot?.shopperState));
  const checking = Boolean(shopperId && !assessment && !snapshot);
  const restTest = completedRestTest(activeJourney);
  const journeyId = activeJourney?.journeyId;
  const essentials = Boolean(accessories?.journeyId === journeyId && accessories?.completed);
  const setup = Boolean(activeJourney?.visitStatus === "completed" || activeJourney?.cartReference?.checkoutUrl);
  const progress = { assessment, restTest, essentials, setup };
  const completed = [assessment, restTest, essentials, setup];
  const nextStep = checking ? -1 : completed.findIndex((step) => !step);
  const [caption, setCaption] = useState(greeting);
  const segment = currentJob?.metadata?.presentationSource === "what-to-expect" ? currentJob : null;
  const spoken = segment?.status === "playing" || segment?.status === "captions-only" ? segment : null;
  const narrating = spoken?.metadata?.orientationStep;
  const lead = !assessment
    ? "I’ll ask a few questions about how you sleep, then show you which SnoozePods to try first."
    : setup ? "Your sleep setup is ready. You can review your recommended SnoozePods."
      : essentials ? "You’ve explored Sleep Essentials. I’ll reopen your matches so you can pick up with your setup."
        : restTest ? "You’ve completed a Rest Test. I’ll reopen your matches so you can continue to Sleep Essentials."
          : "Your sleep profile is ready. Let’s see which SnoozePods to try first.";

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    if (!shopperId || snapshot) return;
    let cancelled = false;
    getAssessment(shopperId).then((data) => {
      if (cancelled) return;
      const next = { ...data, shopperId, shopperState: data?.shopperState || "NEW" };
      setSnapshot(next);
      saveAssessment(next);
    }).catch(() => {
      if (!cancelled) setSnapshot({ shopperId, shopperState: "NEW" });
    });
    return () => { cancelled = true; };
  }, [shopperId, snapshot]);

  useEffect(() => {
    if (!shopperId || !journeyId || !restTest) return;
    let cancelled = false;
    getRewardAccessoriesProgress({ journeyId }).then((data) => {
      if (!cancelled) setAccessories({ journeyId, completed: data?.complete === true });
    }).catch(() => {
      if (!cancelled) setAccessories({ journeyId, completed: false });
    });
    return () => { cancelled = true; };
  }, [shopperId, journeyId, restTest]);

  useEffect(() => {
    if (started.current || leaving.current || checking || !say) return;
    if (shopperId && journeyId && restTest && accessories?.journeyId !== journeyId) return;
    started.current = true;
    void Promise.all(getWhatToExpectNarration({ assessment, restTest, essentials, setup }).map(say));
  }, [accessories, assessment, checking, essentials, journeyId, restTest, say, setup, shopperId]);

  useEffect(() => {
    if (spoken) setCaption(spoken.captions);
  }, [spoken]);

  useEffect(() => {
    const stopForHelp = (event) => {
      if (!event.detail?.active) return;
      started.current = true;
      void clearAll?.();
    };
    window.addEventListener(DEVICE_HUMAN_HELP_EVENT, stopForHelp);
    return () => window.removeEventListener(DEVICE_HUMAN_HELP_EVENT, stopForHelp);
  }, [clearAll]);

  async function replayNarration() {
    if (replaying.current || leaving.current || greetingInQueue || checking || !say) return;
    replaying.current = true;
    started.current = true;
    try {
      await clearAll?.();
      if (leaving.current) return;
      noteUserInteraction?.();
      await Promise.all(getWhatToExpectNarration(progress).map(say));
    } finally {
      replaying.current = false;
    }
  }

  async function continueVisit() {
    if (leaving.current || checking) return;
    leaving.current = true;
    noteUserInteraction?.();
    await clearAll?.();
    navigate(assessment ? "/results" : "/assessment", { replace: true });
  }

  return (
    <ShowroomPageShell className="orientation-page" data-what-to-expect-shell="true">
      <div className="orientation-hero" data-what-to-expect-frame="true">
        <figure className="orientation-host" data-what-to-expect-guide="true"
          data-guidance-branch={checking ? "checking" : assessment ? "complete" : "incomplete"}>
          <div className="orientation-host__art">
            <img src="/snoozer-avatar.png" alt="Snoozer" width="1676" height="1676"
              data-what-to-expect-snoozer="true" />
          </div>
          <figcaption className="orientation-caption">
            <div className="orientation-caption__bar">
              <span>Snoozer</span>
              <div className="orientation-caption__controls">
                <button type="button" onClick={() => {
                  setMuted(!muted);
                }} aria-label="Mute Snoozer" aria-pressed={muted}>
                  {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
                </button>
                <button type="button" onClick={replayNarration} disabled={checking || greetingInQueue}
                  aria-label="Replay narration" title="Replay narration"><RotateCcw size={18} /></button>
              </div>
            </div>
            <p aria-live="polite" aria-atomic="true" data-what-to-expect-guidance="true">
              {spoken?.captions || caption || (checking ? "I’m getting your Snooze Session ready."
                : "I’ll walk you through your Snooze Session.")}
            </p>
            {voiceState.blocked && !greetingInQueue ? <small>Tap Replay to hear Snoozer.</small> : null}
          </figcaption>
        </figure>

        <div className="orientation-content" data-what-to-expect-map="true">
          <h1 ref={heading} tabIndex={-1}>Here’s how your <span>Snooze Session works</span></h1>
          <p className="orientation-lead">{checking ? "I’m checking where to start your session." : lead}</p>
          <button type="button" className="welcome-arrival__start orientation-start" onClick={continueVisit} disabled={checking}>
            {checking ? "Getting Your Session Ready…" : assessment ? "See Your Recommended Pods" : "Start Your Sleep Assessment"}
            <ArrowRight size={21} aria-hidden="true" />
          </button>

          <ol className="orientation-steps" aria-label="Your Snooze Session stages"
            data-what-to-expect-steps="true" data-narrated-step={narrating || undefined}>
            {WHAT_TO_EXPECT_STEPS.map((step, index) => (
              <Step key={step.title} index={index + 1} {...step}
                complete={completed[index]} current={index === nextStep}
                speaking={index + 1 === narrating} />
            ))}
          </ol>
          <SessionGuide surface="what_to_expect" linkLabel="Test tips" />
        </div>
      </div>
    </ShowroomPageShell>
  );
}
