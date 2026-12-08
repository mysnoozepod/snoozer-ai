import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { ArrowRight, Volume2, X } from "lucide-react";
import { useDeviceMode } from "@/device/useDeviceMode";
import { emitDeviceActiveResponse } from "@/device/deviceActivityTracker";
import { STATION_RESET_EVENT } from "@/device/stationVisit";
import { useActiveJourney } from "@/journey/ActiveJourneyContext";
import { REST_TEST_FEEDBACK_SAVE_ERROR } from "@/lib/restTestFeedbackSave";
import { useShowroomHud } from "@/lib/snoozer/hud/useShowroomHud";
import { journeyAskPrompts, journeyAskRestTestAnswer, journeyAskSurface } from "@/lib/snoozer/journeyAskPrompts.mjs";
import { useJourneyAskNudge } from "@/lib/snoozer/journeyAskNudge";
import { useConnection } from "@/pwa/network";
import { getSessionState, setActiveJourney, useSessionStore } from "@/state/sessionStore";
import HumanAssistanceControl from "./HumanAssistanceControl";
import "./journey-help-dock.css";

const OPEN_EVENT = "snooze:open-journey-ask";
const ERROR_TEXT = "I couldn’t answer that just now. Try again when you’re ready.";

export function openJourneyAsk(question = "") {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { question } }));
}

export default function JourneyHelpDock({ children, restTest, compact = false }) {
  const { pathname } = useLocation();
  const surface = journeyAskSurface(pathname);
  const device = useDeviceMode();
  const { activeJourney, ready, guarded } = useActiveJourney();
  const profileId = useSessionStore((state) => state.profileId || "");
  const online = useConnection();
  const { muted, voiceState, say, noteUserInteraction } = useShowroomHud();
  const journey = ready && profileId ? activeJourney : null;
  const [resetEpoch, setResetEpoch] = useState(0);
  const visitKey = journey?.journeyId || profileId || "guest";
  const scope = visitKey + ":" + pathname;
  const podId = restTest?.podId;
  const savedPod = Boolean(journey?.podFeedback?.[podId]?.completedAt);
  const questions = journeyAskPrompts({ surface, ...restTest, savedPod, journey });
  const nudgeAllowed = journey?.engagement?.idleNudgeAllowed !== false;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState([]);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(null);
  const request = useRef(null);
  const trigger = useRef(null);
  const closeButton = useRef(null);
  const scrollRegion = useRef(null);
  const { ready: nudge, acknowledge } = useJourneyAskNudge({
    scope: scope + ":" + resetEpoch,
    visitKey: visitKey === "guest" ? visitKey + ":" + resetEpoch : visitKey,
    enabled: Boolean(questions.length && !guarded && online && nudgeAllowed),
    hasVisit: Boolean(journey),
    composing: open,
    muted,
    voiceBusy: Boolean(voiceState?.playing || voiceState?.loading),
  });

  useEffect(() => {
    const reset = () => {
      request.current = null;
      setOpen(false);
      setDraft("");
      setTurns([]);
      setPending(false);
      setFailure(null);
    };
    const resetStation = () => {
      reset();
      setResetEpoch((current) => current + 1);
    };
    reset();
    window.addEventListener(STATION_RESET_EVENT, resetStation);
    return () => {
      request.current = null;
      window.removeEventListener(STATION_RESET_EVENT, resetStation);
    };
  }, [scope]);

  useEffect(() => {
    if (!questions.length || guarded) return undefined;
    const show = (event) => {
      const question = String(event.detail?.question || "").trim();
      if (question) setDraft((current) => current || question);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, [guarded, questions.length]);

  useEffect(() => {
    if (open) closeButton.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (open) acknowledge();
    // Opening the panel acknowledges the current screen's nudge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scope]);

  useEffect(() => {
    if (open) scrollRegion.current?.scrollTo({ top: scrollRegion.current.scrollHeight });
  }, [open, pending, turns.length, failure]);

  useEffect(() => {
    if (!pending) return undefined;
    emitDeviceActiveResponse(true, { reason: "activeResponse" });
    return () => emitDeviceActiveResponse(false, { reason: "activeResponse" });
  }, [pending]);

  function closePanel() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  async function send(text, retryFeedback = false) {
    const question = text.trim().slice(0, 500);
    if (!question || !online || request.current) return;
    noteUserInteraction?.();
    const controlAnswer = surface === "pod" && journeyAskRestTestAnswer(question, restTest?.motionAvailable);
    if (controlAnswer) {
      setDraft("");
      setFailure(null);
      setTurns((prior) => [...prior, { role: "user", content: question }, { role: "assistant", content: controlAnswer }].slice(-12));
      return;
    }
    const operation = {};
    const startingVisit = getSessionState().activeJourney?.journeyId;
    request.current = operation;
    setPending(true);
    setFailure(null);
    setDraft("");
    try {
      const { sendAskSnoozerMessage } = await import("@/lib/snoozer/askSnoozerPage");
      if (request.current !== operation) return;
      const reply = await sendAskSnoozerMessage({
        message: restTest?.stageId === "zero_gravity" && question === "What should I pay attention to?"
          ? "What should I pay attention to while I try Zero Gravity in my Rest Test?" : question,
        history: [...turns, { role: "user", content: question }].slice(-10),
        referrerRoute: pathname,
        deviceContext: { deviceId: device?.deviceId, deviceMode: device?.deviceMode, podId: device?.podId, zoneId: device?.zoneId },
        retryFeedback,
      });
      if (request.current !== operation) return;
      if (!reply.ok || !reply.reply?.content) {
        setFailure({ question, message: reply.reply?.content || ERROR_TEXT });
        return;
      }
      if (startingVisit && reply.activeJourney?.journeyId === startingVisit &&
          getSessionState().activeJourney?.journeyId === startingVisit &&
          Number(reply.activeJourney.revision) >= Number(getSessionState().activeJourney?.revision)) {
        setActiveJourney(reply.activeJourney);
      }
      setTurns((prior) => [...prior, { role: "user", content: question }, { role: "assistant", content: reply.reply.content }].slice(-12));
    } catch (error) {
      if (request.current === operation) {
        setFailure({ question, message: error?.code === REST_TEST_FEEDBACK_SAVE_ERROR ? error.message : ERROR_TEXT });
      }
    } finally {
      if (request.current === operation) {
        request.current = null;
        setPending(false);
      }
    }
  }

  if (!surface) return children || null;
  const panelOpen = open && !guarded;
  return (
    <div className={compact ? "journey-help-dock journey-help-dock--compact" : "journey-help-dock"} data-journey-help={surface} data-ask-open={panelOpen || undefined}>
      <div className="journey-help-human">
        {children || <HumanAssistanceControl sourcePage={pathname} compact={compact} inlineNotice={!compact} />}
      </div>
      <div className="journey-help-ask">
        <button ref={trigger} type="button" className="journey-ask-trigger"
          aria-label="Ask Snoozer" aria-expanded={panelOpen} aria-controls="journey-ask-panel"
          data-ask-nudge={nudge || undefined} disabled={guarded}
          onClick={() => { noteUserInteraction?.(); if (panelOpen) closePanel(); else setOpen(true); }}>
          <img src="/snoozer-avatar.png" alt="" width="34" height="34" />
          <span>Ask Snoozer</span>
          {nudge && <span className="journey-ask-dot" aria-hidden="true"><i />{questions.length} questions</span>}
        </button>
        <span className="sr-only" role="status">{nudge ? questions.length + " Ask Snoozer questions are ready." : ""}</span>

        {panelOpen && (
          <section id="journey-ask-panel" className="journey-ask-panel" aria-labelledby="journey-ask-heading"
            onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closePanel(); } }}>
            <header>
              <img src="/snoozer-avatar.png" alt="" width="34" height="34" />
              <h2 id="journey-ask-heading">Ask Snoozer</h2>
              <button type="button" ref={closeButton} aria-label="Close Ask Snoozer" onClick={closePanel}><X size={20} /></button>
            </header>
            <div className="journey-ask-content" ref={scrollRegion}>
              {!turns.length && (
                <div className="journey-ask-questions">
                  {questions.map((question) => (
                    <button key={question} type="button" disabled={pending || !online} onClick={() => void send(question)}>
                      {question}
                    </button>
                  ))}
                </div>
              )}
              {turns.length > 0 && (
                <div className="journey-ask-transcript" role="log" aria-label="Ask Snoozer conversation">
                  {turns.map((turn, index) => <p key={index} data-role={turn.role}>{turn.content}</p>)}
                </div>
              )}
              {pending && <p className="journey-ask-status" role="status">Snoozer is thinking…</p>}
              {!online && <p className="journey-ask-status" role="status">Snoozer can answer when you’re back online.</p>}
              {failure && <div className="journey-ask-status" role="alert">
                <p>{failure.message}</p>
                <button type="button" disabled={pending || !online} onClick={() => void send(failure.question, true)}>Try again</button>
              </div>}
              {turns.length > 0 && !pending && !failure && !muted &&
                <button type="button" className="journey-ask-listen" onClick={() => {
                  noteUserInteraction?.();
                  const answer = turns.at(-1)?.content;
                  if (answer) void say({ speech: answer, captions: answer, priority: "normal" }).catch(() => {});
                }}><Volume2 size={16} aria-hidden="true" /> Read answer aloud</button>}
            </div>
            <form onSubmit={(event) => { event.preventDefault(); void send(draft); }}>
              <input aria-label="Ask your own question" placeholder="Ask your own question" maxLength={500} value={draft}
                onChange={(event) => setDraft(event.target.value)} />
              <button aria-label="Send question" disabled={pending || !online || !draft.trim()} type="submit"><ArrowRight size={20} /></button>
            </form>
          </section>
        )}
      </div>
    </div>
  );
}
