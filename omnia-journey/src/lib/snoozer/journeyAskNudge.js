import { useEffect, useRef, useState } from "react";
import { JOURNEY_ASK_IDLE_MS } from "./journeyAskPrompts.mjs";

export const JOURNEY_ASK_CHIME_KEY = "snooze.askSnoozer.journeyChime.v1";
const INPUT_EVENTS = ["pointerdown", "click", "keydown", "input", "wheel", "touchstart"];
let chimeContext;
let lastInputAt = 0;
let chimedVisit = "";

function prepareChime() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  try {
    chimeContext ||= new Audio();
    if (chimeContext.state === "suspended") void chimeContext.resume().catch(() => {});
  } catch { /* The dot is sufficient when audio is unavailable. */ }
}

function playChime(visitKey) {
  if (chimeContext?.state !== "running" || chimedVisit === visitKey) return;
  try {
    if (sessionStorage.getItem(JOURNEY_ASK_CHIME_KEY) === visitKey) return;
    sessionStorage.setItem(JOURNEY_ASK_CHIME_KEY, visitKey);
  } catch { /* Restricted browsers can use the in-memory check. */ }
  chimedVisit = visitKey;
  const start = chimeContext.currentTime;
  for (const [frequency, offset] of [[523.25, 0], [659.25, 0.127]]) {
    const tone = chimeContext.createOscillator();
    const gain = chimeContext.createGain();
    const time = start + offset;
    tone.type = "sine";
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(0.035, time + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.21);
    tone.connect(gain).connect(chimeContext.destination);
    tone.start(time);
    tone.stop(time + 0.22);
    tone.addEventListener("ended", () => { tone.disconnect(); gain.disconnect(); }, { once: true });
  }
}

export function useJourneyAskNudge({ scope, visitKey, enabled, hasVisit, composing, muted, voiceBusy }) {
  const [readScope, setReadScope] = useState("");
  const [readyScope, setReadyScope] = useState("");
  const status = useRef({ muted, voiceBusy });
  status.current = { muted, voiceBusy };

  useEffect(() => {
    if (!enabled || composing || readScope === scope || readyScope === scope) return undefined;
    let timer;
    const enter = Date.now();

    const check = () => {
      if (document.hidden) return;
      if (status.current.voiceBusy || document.querySelector("dialog[open]")) {
        timer = window.setTimeout(check, 500);
        return;
      }
      setReadyScope(scope);
      if (!status.current.muted) playChime(visitKey);
    };

    const arm = () => {
      window.clearTimeout(timer);
      if (!document.hidden && (hasVisit || lastInputAt >= enter)) {
        timer = window.setTimeout(check, Math.max(0, JOURNEY_ASK_IDLE_MS - (Date.now() - Math.max(enter, lastInputAt))));
      }
    };
    const input = () => {
      lastInputAt = Date.now();
      if (!status.current.muted) prepareChime();
      arm();
    };
    const visibility = () => {
      lastInputAt = Date.now();
      arm();
    };
    for (const event of INPUT_EVENTS) window.addEventListener(event, input, { capture: true, passive: true });
    document.addEventListener("visibilitychange", visibility);
    arm();
    return () => {
      window.clearTimeout(timer);
      for (const event of INPUT_EVENTS) window.removeEventListener(event, input, true);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [composing, enabled, hasVisit, readScope, readyScope, scope, visitKey]);

  return {
    ready: enabled && readyScope === scope && readScope !== scope,
    acknowledge: () => setReadScope(scope),
  };
}
