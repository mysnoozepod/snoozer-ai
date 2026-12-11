import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { checkInSnoozeCode, createShowroomHandoff, endVerifiedShowroomVisit, redeemShowroomHandoff } from "@/lib/api";
import { SECURE_SHOWROOM_VISITS } from "@/device/showroomVisitCredentials";
import { useSessionStore } from "@/state/sessionStore";
import { useDeviceMode } from "@/device/useDeviceMode";
import { useDeviceReset } from "@/device/useDeviceReset";
import { hasBlockingResetReason } from "@/device/resetPolicies";
import { resetStationVisit, STATION_RESET_EVENT } from "@/device/stationVisit";
import { enrollStation, SHOWROOM_STATIONS } from "@/device/stationBinding";
import { FEEDBACK_SYNC_EVENT, getPendingRestTestFeedback } from "@/lib/restTestFeedbackSave";
import { BUILD_INFO } from "@/lib/buildInfo";
import { checkApiConnection, useConnection } from "./network";
import { buildApiUrl } from "@/lib/apiBase";
import { registerShowroomWorker } from "./workerClient";

export function OfflineCoach({ commerce = false }) {
  return (
    <section className="mx-auto max-w-lg space-y-3 rounded-2xl bg-white p-5 text-sm text-slate-800" aria-label="Offline Coach">
      <h2 className="text-xl font-black">Offline Coach</h2>
      {commerce ? <p>Pricing, availability and checkout will return when this station reconnects.</p> : null}
      <p>For a Rest Test, lie in your usual sleep position. Compare mattress feel with the base flat before trying movement.</p>
      <p>Notice where you feel pressure and how well the mattress supports you. Keep the same position when you compare another display.</p>
    </section>
  );
}

export default function ShowroomOperations() {
  const online = useConnection();
  const device = useDeviceMode();
  const dedicated = device.status === "ready" && device.isKnownDevice;
  const installed = navigator.standalone || window.matchMedia("(display-mode: standalone)").matches;
  const reset = useDeviceReset();
  const endBlocked = hasBlockingResetReason(reset?.policy, reset?.activeReasons);
  const location = useLocation();
  const navigate = useNavigate();
  const identity = useSessionStore((state) => state.shopperId || state.profileId || state.snoozeCode);
  const [pendingFeedback, setPendingFeedback] = useState(getPendingRestTestFeedback);
  const [waiting, setWaiting] = useState(null);
  const [workerRelease, setWorkerRelease] = useState(null);
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState("");
  const [working, setWorking] = useState(false);
  const [handoff, setHandoff] = useState("");
  const dialog = useRef(null);
  const operations = useRef(null);
  const requested = useRef(null);
  const safe = online && !identity && !open && !working && !pendingFeedback && !reset?.activeReasons?.length &&
    location.pathname === (device.defaultRoute || "/welcome");
  const safeRef = useRef(safe);
  safeRef.current = safe;

  useEffect(() => {
    const sync = () => setPendingFeedback(getPendingRestTestFeedback());
    sync();
    window.addEventListener(FEEDBACK_SYNC_EVENT, sync);
    window.addEventListener(STATION_RESET_EVENT, sync);
    return () => {
      window.removeEventListener(FEEDBACK_SYNC_EVENT, sync);
      window.removeEventListener(STATION_RESET_EVENT, sync);
    };
  }, [identity]);

  useEffect(() => registerShowroomWorker({
    onWaiting: setWaiting,
    onController: (release) => {
      setWorkerRelease(release);
      if (requested.current && safeRef.current && release.cacheRevision !== requested.current) {
        window.location.reload();
      } else if (requested.current) {
        requested.current = null;
        setNotice(release.commit !== BUILD_INFO.commit ? "Update ready. Reopen Snooze Control after this session." : "Snooze Control is up to date.");
      }
    },
  }), []);

  useEffect(() => {
    const recovered = () => { void checkApiConnection(buildApiUrl("/health")); };
    window.addEventListener("online", recovered);
    return () => window.removeEventListener("online", recovered);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !installed) return;
    document.documentElement.dataset.snoozeStandalone = "true";
    const update = () => document.documentElement.style.setProperty("--snooze-visible-height", `${Math.round(viewport.height)}px`);
    update();
    viewport.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      document.documentElement.style.removeProperty("--snooze-visible-height");
      delete document.documentElement.dataset.snoozeStandalone;
    };
  }, [installed]);

  useEffect(() => {
    const bar = operations.current;
    if (!bar) return;
    const measure = () => document.documentElement.style.setProperty("--snooze-operations-height", `${bar.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--snooze-operations-height");
    };
  }, []);

  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);

  function update() {
    if (!safe || !waiting) return;
    requested.current = workerRelease?.cacheRevision || "previous";
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      requested.current = null;
      setNotice("Close other Snooze Control windows before updating.");
    };
    waiting.postMessage({ type: "SNOOZE_ACTIVATE" }, [channel.port2]);
    setNotice("Preparing the update…");
  }

  async function checkIn(event) {
    event.preventDefault();
    if (working || !online) return;
    const code = new FormData(event.currentTarget).get("code");
    setWorking(true);
    setNotice("");
    try {
      if (SECURE_SHOWROOM_VISITS) await redeemShowroomHandoff(device.deviceId, String(code).trim());
      else await checkInSnoozeCode({ snoozeCode: code, sourceSurface: device.deviceMode });
      setOpen("");
    } catch {
      setNotice(SECURE_SHOWROOM_VISITS ? "This pass is unavailable. Ask for a new pass from your current station." : "We couldn’t verify this Snooze Code. Check it and try again.");
    } finally {
      setWorking(false);
    }
  }

  async function openHandoff(event) {
    event.preventDefault();
    if (working || !online) return;
    const stationId = new FormData(event.currentTarget).get("station");
    setWorking(true);
    setNotice("");
    setHandoff("");
    try {
      setHandoff(await createShowroomHandoff(stationId));
    } catch {
      setNotice("We couldn’t create a pass. Try again or tap Human Assistance.");
    } finally {
      setWorking(false);
    }
  }

  async function endSession() {
    if (working) return;
    if (endBlocked) return;
    if (SECURE_SHOWROOM_VISITS) {
      setWorking(true);
      try {
        await endVerifiedShowroomVisit();
      } catch {
        setNotice("We couldn’t end your visit. Try again when this station reconnects.");
        return;
      } finally {
        setWorking(false);
      }
    }
    resetStationVisit();
    setOpen("");
    navigate(device.defaultRoute, { replace: true, state: { deviceReset: true } });
  }

  function enroll(event) {
    event.preventDefault();
    if (identity || device.deploymentRole !== "review") return;
    const station = new FormData(event.currentTarget).get("station");
    try {
      if (enrollStation(station)) {
        window.location.replace("/");
        return;
      }
      setNotice("This app already has a station assignment.");
    } catch {
      setNotice("This device couldn’t save its station assignment.");
    }
  }

  return (
    <aside ref={operations} className="showroom-operations" data-pwa-status={online ? "online" : "offline"}
      data-pwa-commit={BUILD_INFO.commit} data-pwa-worker={workerRelease?.cacheRevision || ""} data-pwa-device={device.deviceId || ""}>
      {!online && <button className="showroom-operation-button" type="button" onClick={() => setOpen("coach")}>Offline · Coach</button>}
      {online && pendingFeedback && <span className="showroom-operation-status" role="status">
        {pendingFeedback.needsReview ? "Review pending feedback in your pod." : "Feedback waiting to sync"}
      </span>}
      {waiting && <button className="showroom-operation-button" type="button" disabled={!safe} onClick={update}>
        {safe ? "Update Snooze Control" : "Update available after this session"}
      </button>}
      {dedicated && location.pathname !== "/welcome" && !identity && online &&
        <button className="showroom-operation-button" type="button" onClick={() => { setNotice(""); setOpen("code"); }}>{SECURE_SHOWROOM_VISITS ? "Continue your visit" : "Continue with Snooze Code"}</button>}
      {SECURE_SHOWROOM_VISITS && dedicated && identity && online && <button className="showroom-operation-button" type="button"
        onClick={() => { setNotice(""); setHandoff(""); setOpen("handoff"); }}>Move to another station</button>}
      {dedicated && identity && <button className="showroom-operation-button" type="button" disabled={endBlocked}
        onClick={() => { setNotice(""); setOpen("end"); }}>End session</button>}
      {installed && !identity && device.deploymentRole === "review" && location.pathname === "/welcome" &&
        <button className="showroom-operation-button" type="button" onClick={() => { setNotice(""); setOpen("station"); }}>Set up this station</button>}
      {notice && !open && <span className="showroom-operation-status" role="status">{notice}</span>}
      <dialog ref={dialog} className="showroom-operation-dialog" onClose={() => setOpen("")} aria-label="Showroom station">
        {open === "coach" && <OfflineCoach />}
        {open === "code" && <form className="grid gap-3" onSubmit={checkIn}>
          <label className="font-bold" htmlFor="station-code">{SECURE_SHOWROOM_VISITS ? "Visit pass" : "Snooze Code"}</label>
          <input id="station-code" name="code" type="text" inputMode={SECURE_SHOWROOM_VISITS ? "text" : "numeric"} autoComplete="off" required
            spellCheck={false} pattern={SECURE_SHOWROOM_VISITS ? undefined : "[0-9]{6}"} maxLength={SECURE_SHOWROOM_VISITS ? 66 : 6} className="min-h-11 rounded-xl border border-slate-400 px-3 text-base" />
          {notice && <p role="alert">{notice}</p>}
          <button className="showroom-operation-button" disabled={working || !online}>Continue session</button>
        </form>}
        {open === "handoff" && <form className="grid gap-3" onSubmit={openHandoff}>
          <label htmlFor="handoff-station" className="font-bold">Where are you headed?</label>
          <select id="handoff-station" name="station" required>
            {SHOWROOM_STATIONS.filter(({ id }) => id !== device.deviceId && id !== "admin-dev")
              .map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
          <button className="showroom-operation-button" disabled={working}>Create visit pass</button>
          {handoff && <div className="grid gap-2">
            <p>Paste this one-time pass at the next station within two minutes.</p>
            <input value={handoff} readOnly aria-label="One-time visit pass" onFocus={(event) => event.currentTarget.select()} />
          </div>}
          {notice && <p role="alert">{notice}</p>}
        </form>}
        {open === "end" && <div className="grid gap-3">
          <p>{SECURE_SHOWROOM_VISITS ? "End your visit on all stations?" : "End this visit on this station? You can resume later with your Snooze Code."}</p>
          {notice && <p role="alert">{notice}</p>}
          {endBlocked && <p role="status">Finish the action in progress before ending your visit.</p>}
          {pendingFeedback && <p>Resume this visit on this station to sync your pending feedback.</p>}
          <button type="button" className="showroom-operation-button" disabled={working || endBlocked} onClick={endSession}>End this visit</button>
        </div>}
        {open === "station" && <form className="grid gap-3" onSubmit={enroll}>
          <label htmlFor="showroom-station" className="font-bold">Assign this installed app to a station</label>
          <select id="showroom-station" name="station" className="min-h-11 rounded-xl border border-slate-400 px-3" required>
            {SHOWROOM_STATIONS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
          {notice && <p role="alert">{notice}</p>}
          <button className="showroom-operation-button">Save station</button>
        </form>}
        <button type="button" className="showroom-operation-button mt-3" onClick={() => setOpen("")}>Close</button>
      </dialog>
    </aside>
  );
}
