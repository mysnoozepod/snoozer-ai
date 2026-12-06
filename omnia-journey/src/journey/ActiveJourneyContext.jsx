import React from "react";
import { useLocation } from "react-router-dom";
import { recordActiveJourneyEvent, resolveActiveJourney } from "@/lib/api";
import { useSessionStore } from "@/state/sessionStore";
import { getRoutePodId } from "@/device/podRouteUtils";
import { useConnection } from "@/pwa/network";
import { synchronizeRestTestFeedback } from "@/lib/restTestFeedbackSave";

const ActiveJourneyContext = React.createContext({ activeJourney: null, restTestStarter: null, ready: true, refresh: async () => null, recordEvent: async () => null });

function surfaceFromPath(pathname = "") {
  if (pathname.startsWith("/pod/")) return "pod";
  if (pathname.startsWith("/ask-snoozer")) return "ask_snoozer";
  if (pathname.startsWith("/sleep-essentials")) return "sleep_essentials";
  if (pathname.startsWith("/snoozepod")) return "snoozepod";
  if (pathname.startsWith("/checkout")) return "checkout";
  return pathname.replace(/^\//, "").replace(/-/g, "_") || "welcome";
}

export function ActiveJourneyProvider({ children }) {
  const location = useLocation();
  const identityKey = useSessionStore((state) => state.profileId || state.shopperId || state.snoozeCode || "");
  const identitySessionId = useSessionStore((state) => state.sessionId || "");
  const activeJourney = useSessionStore((state) => state.activeJourney);
  const [settledKey, setSettledKey] = React.useState("");
  const [stationStarter, setStationStarter] = React.useState(null);
  const online = useConnection();
  const requestRef = React.useRef(0);
  const surface = surfaceFromPath(location.pathname);
  const podId = getRoutePodId(location.pathname);
  const routeKey = identityKey ? [identityKey, identitySessionId, surface, podId].join("|") : "";
  const cachedRoute = activeJourney?.currentSurface === surface && (!podId || activeJourney.currentPod?.podId === podId);
  const ready = !identityKey || !online || settledKey === routeKey || cachedRoute;

  const refresh = React.useCallback(async () => {
    if (!identityKey || !online) return null;
    const requestId = ++requestRef.current;
    const resolutionStartedAt = performance.now();
    try {
      const resolved = await resolveActiveJourney({ surface });
      if (requestId !== requestRef.current) return resolved?.activeJourney || null;
      let journey = resolved?.activeJourney || null;
      let starter = resolved?.restTestStarter || null;
      if (journey && (journey.currentSurface !== surface || (podId && journey.currentPod?.podId !== podId))) {
        const transitioned = await recordActiveJourneyEvent(
          { type: "journey_surface_changed", payload: { surface, ...(podId ? { podId } : {}) } },
          { surface, expectedRevision: journey.revision, expectedJourneyId: journey.journeyId },
        );
        journey = transitioned?.activeJourney || journey;
        starter = transitioned?.restTestStarter || null;
      }
      if (requestId !== requestRef.current) return journey;
      setStationStarter(starter ? { routeKey, starter } : null);
      window.dispatchEvent(new CustomEvent("snooze:active-journey-ready", { detail: { journeyId: journey?.journeyId || null, revision: journey?.revision ?? null, surface, resolutionMs: Math.round((performance.now() - resolutionStartedAt) * 10) / 10 } }));
      return journey;
    } catch (error) {
      if (requestId === requestRef.current) setStationStarter(null);
      throw error;
    } finally {
      if (requestId === requestRef.current) setSettledKey(routeKey);
    }
  }, [identityKey, online, routeKey, surface, podId]);

  React.useEffect(() => {
    let cancelled = false;
    const recover = () => {
      void refresh().then((journey) => {
        if (journey && !cancelled) return synchronizeRestTestFeedback();
      }).catch(() => {});
    };
    recover();
    window.addEventListener("pageshow", recover);
    return () => {
      cancelled = true;
      requestRef.current += 1;
      window.removeEventListener("pageshow", recover);
    };
  }, [refresh]);

  const recordEvent = React.useCallback(async (event, options) => {
    try {
      return await recordActiveJourneyEvent(event, { surface, ...options });
    } catch (error) {
      await refresh().catch(() => null);
      throw error;
    }
  }, [refresh, surface]);

  const guarded = Boolean(identityKey) && !ready && ["results", "pod", "ask_snoozer", "cart", "checkout"].includes(surface);
  const starter = stationStarter?.routeKey === routeKey ? stationStarter.starter : null;
  const restTestStarter = online && activeJourney?.journeyId && starter?.journeyId === activeJourney.journeyId &&
    starter.revision === activeJourney.revision ? starter : null;
  const value = React.useMemo(() => ({ activeJourney, restTestStarter, ready, guarded, refresh, recordEvent, surface }),
    [activeJourney, restTestStarter, ready, guarded, refresh, recordEvent, surface]);
  return (
    <ActiveJourneyContext.Provider value={value}>
      {children}
    </ActiveJourneyContext.Provider>
  );
}

export function useActiveJourney() {
  return React.useContext(ActiveJourneyContext);
}
