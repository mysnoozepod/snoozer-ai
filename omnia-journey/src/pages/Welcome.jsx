import React, { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";

import welcomeBrandMarkSrc from "@/assets/mysnoozepod-logo-welcome.png";
import { activateWelcomeArrival, startWelcomeArrival } from "@/lib/api";
import { useDeviceMode } from "@/device/useDeviceMode";
import { resetStationVisit } from "@/device/stationVisit";
import { useShowroomHud } from "@/lib/snoozer/hud/useShowroomHud";
import { fetchHudScript } from "@/lib/snoozer/hud/fetchHudScript";
import { getWelcomeArrivalScript, personalizeWelcomeArrival } from "../../../shared/welcomeArrivalHud.mjs";
import { BRANDY_AVATAR_SRC, requestHumanAssistance } from "@/components/HumanAssistanceControl";
import { ShowroomBrandMark, ShowroomPageShell, ShowroomTopRail } from "@/components/showroom/ShowroomPrimitives";

const RECOVERY = "We couldn’t verify your arrival. Try again or tap Human Assistance.";

function readStationCredential(deviceId) {
  try {
    const credential = JSON.parse(localStorage.getItem("snooze.welcome-station-credential.v1") || "null");
    if (deviceId === "welcome-01" && credential?.stationId === deviceId && /^[\w-]{43}$/.test(credential.token)) {
      return { stationId: deviceId, token: credential.token };
    }
  } catch { /* A missing or damaged enrollment goes to assistance. */ }
  return null;
}

export default function Welcome() {
  const navigate = useNavigate();
  const { deviceId } = useDeviceMode();
  const { say, clearAll, noteUserInteraction } = useShowroomHud();
  const [status, setStatus] = useState("idle");
  const requestId = useRef("");
  const submitting = useRef(false);
  const cancelled = useRef(false);
  const mounted = useRef(false);
  const clearVoice = useRef(clearAll);
  clearVoice.current = clearAll;

  useLayoutEffect(() => {
    mounted.current = true;
    resetStationVisit({ notify: false });
    void clearVoice.current?.();
    return () => { mounted.current = false; };
  }, []);

  async function start() {
    if (submitting.current) return;
    noteUserInteraction?.();
    const station = readStationCredential(deviceId);
    if (!station) {
      setStatus("unverified");
      return;
    }

    submitting.current = true;
    cancelled.current = false;
    setStatus("starting");
    try {
      requestId.current ||= crypto.randomUUID();
      const arrival = await startWelcomeArrival({ ...station, requestId: requestId.current });
      if (!mounted.current || cancelled.current) return;
      if (!arrival) {
        requestId.current = "";
        setStatus("unverified");
        return;
      }

      const curated = getWelcomeArrivalScript(arrival.returning);
      const template = await fetchHudScript({ scriptKey: curated.scriptKey });
      if (!mounted.current || cancelled.current) return;
      const introduction = personalizeWelcomeArrival(curated, template, arrival.firstName);
      let greetingJob = null;
      try {
        greetingJob = await say?.(introduction);
      } catch { /* Continue visually if the voice queue is unavailable. */ }
      if (!mounted.current || cancelled.current) return;
      activateWelcomeArrival(arrival);
      navigate("/what-to-expect", {
        replace: true,
        state: { verifiedArrival: true, greetingJobId: greetingJob?.id || "" },
      });
    } catch {
      if (mounted.current && !cancelled.current) setStatus("retry");
    } finally {
      submitting.current = false;
      if (mounted.current && cancelled.current) setStatus("idle");
    }
  }

  function askForHelp() {
    if (submitting.current) {
      cancelled.current = true;
      void clearAll?.();
    }
    requestHumanAssistance({ sourcePage: "/welcome" });
  }

  return (
    <ShowroomPageShell className="welcome-arrival" data-welcome-shell="true">
      <ShowroomTopRail className="welcome-arrival__brand">
        <ShowroomBrandMark imageSrc={welcomeBrandMarkSrc} imageClassName="welcome-arrival__mark" loading="eager" />
      </ShowroomTopRail>

      <div className="welcome-arrival__stage" data-welcome-frame="true">
        <div className="welcome-arrival__character" data-welcome-avatar-panel="true">
          <img src="/snoozer-avatar.png" alt="Snoozer" width="544" height="544"
            data-welcome-snoozer="true" loading="eager" decoding="async" />
        </div>

        <div className="welcome-arrival__content">
          <h1 className="showroom-type-display welcome-arrival__title" data-welcome-headline="true">
            A better night<br className="welcome-arrival__break" /> starts here.
          </h1>
          <p className="showroom-type-body-large welcome-arrival__intro">
            Meet Snoozer, your guide to finding the sleep setup that feels right for you.
          </p>
          <button type="button" className="welcome-arrival__start" onClick={start} disabled={status === "starting"}
            aria-describedby="welcome-arrival-status">
            {status === "starting" ? "Starting Your Session…" : "Start Your Snooze Session"}
            <ArrowRight aria-hidden="true" size={22} />
          </button>
          <div id="welcome-arrival-status" className="welcome-arrival__status" role="status">
            {status === "starting" ? "Checking your arrival…"
              : status === "unverified" ? RECOVERY
              : status === "retry" ? "Your session couldn’t start. Try again or tap Human Assistance."
              : null}
          </div>
        </div>
      </div>

      <div className="welcome-arrival__footer">
        <button type="button" className="welcome-arrival__help"
          onClick={askForHelp}>
          <img src={BRANDY_AVATAR_SRC} alt="" width="34" height="34" />
          Human Assistance
        </button>
      </div>
    </ShowroomPageShell>
  );
}
