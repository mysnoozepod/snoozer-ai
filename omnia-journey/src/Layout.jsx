// src/Layout.jsx
import React, {
  useMemo,
  useState,
  useEffect,
  useCallback,
  createContext,
  useContext,
  Suspense,
} from "react";
import { Outlet, useLocation } from "react-router-dom";

import RewardsDrawer from "./components/RewardsDrawer.jsx";
import RewardsPill from "./components/RewardsPill.jsx";
import HeaderContextBar from "./components/HeaderContextBar.jsx";
import FooterControlBar from "./components/FooterControlBar.jsx";
import SnoozerHUD from "./components/SnoozerHUD.jsx";
import HumanAssistanceControl from "./components/HumanAssistanceControl.jsx";
import JourneyHelpDock from "./components/JourneyHelpDock.jsx";
import { journeyAskSurface } from "@/lib/snoozer/journeyAskPrompts.mjs";
import welcomeBrandMarkSrc from "@/assets/mysnoozepod-logo-welcome.png";
import { ShowroomBrandMark } from "@/components/showroom/ShowroomPrimitives";

import { useHudRouteVoiceGuard } from "@/hooks/useHudRouteVoiceGuard";
import {
  VoiceQueueProvider,
  useVoiceQueue,
} from "@/lib/snoozer/voice/VoiceQueueContext";
import { fetchHudAudio } from "@/lib/snoozer/voice/fetchHudAudio";
import { useSessionStore } from "@/state/sessionStore";
import { useStore } from "@/lib/useStore";
import { useActiveJourney } from "@/journey/ActiveJourneyContext";
import { useConnection } from "@/pwa/network";
import ShowroomOperations, { OfflineCoach } from "@/pwa/ShowroomOperations";
import { STATION_RESET_EVENT } from "@/device/stationVisit";
import {
  refreshRewardsState,
  useRewardsState,
} from "@/state/rewardsStore";

/** ---- Brand tokens ---- */
const COLOR = {
  primary: "#1A66D2",
  accent: "#FF9F1C",
  text: "#2A2B2A",
  headerBg: "#F7F7F8",
  border: "#E5E7EB",
};

const SnoozerContext = createContext(null);

export function useSnoozer() {
  return useContext(SnoozerContext);
}

function LayoutShell() {
  const location = useLocation();
  const pathname = location.pathname || "/";

  const shopperId = useSessionStore((state) => state?.shopperId || "");
  const { guarded } = useActiveJourney();
  const online = useConnection();
  const [stationVisit, setStationVisit] = useState(0);
  const syncCartFromShopify = useStore((state) => state.syncCartFromShopify);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hudOpen, setHudOpen] = useState(true);
  const [hudMuted, setHudMutedState] = useState(() => {
    try {
      return sessionStorage.getItem("snooze.hudMuted") === "1";
    } catch {
      return false;
    }
  });

  const rewardState = useRewardsState();
  const rewards = useMemo(
    () => ({
      balance: Number(rewardState.summary?.availableSleepPoints || 0),
      level: rewardState.summary?.currentBadge?.label || "Explorer",
      title: rewardState.summary?.currentBadge?.label || "Explorer",
      summary: rewardState.summary,
      status: rewardState.status,
    }),
    [rewardState]
  );

  const voiceQueue = useVoiceQueue() || {};

  const {
    currentJob = null,
    replayCurrent = null,
    replay = null,
    enqueue = null,
    push = null,
    say = null,
    speak = null,
    play = null,
    setMuted = null,
    muted: queueMuted = undefined,
    voiceState = {},
    onUserInteraction = null,
    noteUserInteraction: queueNoteUserInteraction = null,
    supersedeConversationalSpeech = null,
    clearAll = null,
  } = voiceQueue;

  useHudRouteVoiceGuard({
    allowContinuation: true,
    maxCarryoverMs: pathname === "/what-to-expect" && location.state?.verifiedArrival ? 14000 : 3000,
  });

  useEffect(() => {
    if (pathname === "/welcome") setDrawerOpen(false);
  }, [pathname]);

  const guidedLayout = ["/what-to-expect", "/assessment", "/results"].includes(pathname);
  const isCenteredRoute = false;

  const showBars = pathname.startsWith("/explore-dev");

  const pageOwnsSnoozerVisual =
    pathname.startsWith("/welcome") ||
    pathname.startsWith("/what-to-expect") ||
    pathname.startsWith("/assessment") ||
    pathname.startsWith("/results") ||
    pathname.startsWith("/pod/") ||
    pathname.startsWith("/sleep-essentials") ||
    pathname.startsWith("/ask-snoozer") ||
    pathname.startsWith("/shop") ||
    pathname.startsWith("/cart") || pathname.startsWith("/explore-dev");
  const pageUsesPodViewportShell =
    pathname.startsWith("/pod/") || pathname.startsWith("/dev/pod-lab");
  const pageUsesDownstreamHeader =
    pathname.startsWith("/pod/") ||
    pathname.startsWith("/sleep-essentials") ||
    pathname.startsWith("/shop") ||
    pathname.startsWith("/cart");
  const pageUsesAskStation = pathname.startsWith("/ask-snoozer");
  const pageOwnsRewardsControl =
    pageUsesDownstreamHeader || pageUsesAskStation;
  const showHumanAssistance =
    !pathname.startsWith("/cart") &&
    !pathname.startsWith("/checkout") &&
    !pathname.startsWith("/shop") &&
    !pathname.startsWith("/dev/") &&
    !pageUsesDownstreamHeader;
  const humanAssistanceNeedsFooterClearance =
    pageUsesPodViewportShell ||
    pathname.startsWith("/sleep-essentials");
  const showJourneyHelp = Boolean(journeyAskSurface(pathname)) &&
    !pageUsesPodViewportShell && !["/welcome", "/shop", "/sleep-essentials"].includes(pathname);
  const showPersistentHudOverlay =
    hudOpen &&
    !pageOwnsSnoozerVisual &&
    Boolean(currentJob?.captions || currentJob?.speech);

  useEffect(() => {
    if (!shopperId || !online || pathname === "/welcome") return;
    void refreshRewardsState();
    void syncCartFromShopify({ sourcePage: `identity:${pathname}` }).catch((error) => {
      console.warn("[cart] Canonical shopper cart restore failed", {
        code: error?.code || "SHOPPER_CART_RESTORE_FAILED",
      });
    });
  }, [shopperId, pathname, online, syncCartFromShopify]);

  useEffect(() => {
    const silence = () => { if (document.hidden) void clearAll?.(); };
    const reset = () => {
      void clearAll?.();
      setDrawerOpen(false);
      setStationVisit((value) => value + 1);
    };
    document.addEventListener("visibilitychange", silence);
    window.addEventListener(STATION_RESET_EVENT, reset);
    return () => {
      document.removeEventListener("visibilitychange", silence);
      window.removeEventListener(STATION_RESET_EVENT, reset);
    };
  }, [clearAll]);

  useEffect(() => {
    try {
      sessionStorage.setItem("snooze.hudMuted", hudMuted ? "1" : "0");
    } catch {
      // ignore
    }
  }, [hudMuted]);

  useEffect(() => {
    if (typeof queueMuted === "boolean" && queueMuted !== hudMuted) {
      setHudMutedState(queueMuted);
    }
  }, [queueMuted, hudMuted]);

  const setHudMuted = useCallback(
    (nextMuted) => {
      const value = Boolean(nextMuted);
      setHudMutedState(value);

      if (typeof setMuted === "function") {
        setMuted(value);
      }
    },
    [setMuted]
  );

  const sayHud = useCallback(
    async (payload) => {
      const normalized =
        typeof payload === "string"
          ? {
              speech: payload,
              captions: payload,
              state: "speaking",
              priority: "normal",
              ttlMs: 5000,
              actions: [],
            }
          : {
              speech: String(payload?.speech || payload?.captions || "").trim(),
              captions: String(payload?.captions || payload?.speech || "").trim(),
              state: payload?.state || "speaking",
              priority: payload?.priority || "normal",
              ttlMs: Number(payload?.ttlMs) || 5000,
              voiceStyle: payload?.voiceStyle || "default",
              actions: Array.isArray(payload?.actions) ? payload.actions : [],
              metadata:
                payload?.metadata && typeof payload.metadata === "object"
                  ? payload.metadata
                  : {},
            };

      if (!normalized.speech && !normalized.captions) return null;

      const runner = enqueue || push || say || speak || play;
      if (typeof runner === "function") {
        return runner(normalized);
      }

      return null;
    },
    [enqueue, push, say, speak, play]
  );

  const replayHud = useCallback(async () => {
    if (typeof replayCurrent === "function") {
      return replayCurrent();
    }

    if (typeof replay === "function") {
      return replay();
    }

    if (currentJob?.speech || currentJob?.captions) {
      return sayHud({
        speech: currentJob?.speech || currentJob?.captions || "",
        captions: currentJob?.captions || currentJob?.speech || "",
        state: currentJob?.state || "speaking",
        priority: currentJob?.priority || "normal",
        ttlMs: Number(currentJob?.ttlMs) || 5000,
        voiceStyle: currentJob?.voiceStyle || "default",
        actions: Array.isArray(currentJob?.actions) ? currentJob.actions : [],
      });
    }

    return null;
  }, [replayCurrent, replay, currentJob, sayHud]);

  const noteUserInteraction = useCallback(() => {
    if (typeof queueNoteUserInteraction === "function") {
      queueNoteUserInteraction();
      return;
    }

    if (typeof onUserInteraction === "function") {
      onUserInteraction();
    }
  }, [queueNoteUserInteraction, onUserInteraction]);

  const normalizedVoiceState = useMemo(
    () => ({
      blocked: Boolean(voiceState?.blocked),
      error: String(voiceState?.error || ""),
      loading: Boolean(voiceState?.loading),
      playing: Boolean(voiceState?.playing),
      lastText: String(
        voiceState?.lastText ||
          currentJob?.speech ||
          currentJob?.captions ||
          ""
      ),
    }),
    [voiceState, currentJob]
  );

  const snoozerCtx = useMemo(
    () => ({
      shopperId,
      rewards,
      currentJob,
      voiceState: normalizedVoiceState,
      hud: {
        open: hudOpen,
        muted: hudMuted,
      },
      refreshRewards: () => refreshRewardsState({ force: true }),
      openRewards: () => setDrawerOpen(true),
      openSnoozer: () => setHudOpen(true),
      closeSnoozer: () => setHudOpen(false),
      toggleSnoozer: () => setHudOpen((prev) => !prev),
      sayHud,
      replayHud,
      setHudMuted,
      noteUserInteraction,
      supersedeConversationalSpeech,
    }),
    [
      shopperId,
      rewards,
      currentJob,
      normalizedVoiceState,
      hudOpen,
      hudMuted,
      sayHud,
      replayHud,
      setHudMuted,
      noteUserInteraction,
      supersedeConversationalSpeech,
    ]
  );

  return (
    <SnoozerContext.Provider value={snoozerCtx}>
      <div
        className={guidedLayout ? "showroom-app-shell orientation-layout" : "showroom-app-shell"}
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#FFFFFF",
          color: COLOR.text,
          position: "relative",
        }}
      >
        {showBars && <HeaderContextBar color={COLOR} />}

        <RewardsDrawer
          shopperId={shopperId}
          open={drawerOpen && pathname !== "/welcome"}
          onClose={() => setDrawerOpen(false)}
          onHud={sayHud}
        />
        {shopperId && pathname !== "/welcome" && pathname !== "/checkout" && pathname !== "/cart" && !guidedLayout && !pageOwnsRewardsControl && (
          <RewardsPill shopperId={shopperId} onClick={() => setDrawerOpen(true)} />
        )}

        <header className={guidedLayout ? "orientation-header" : undefined}>
          {guidedLayout && <ShowroomBrandMark className="orientation-brand" imageSrc={welcomeBrandMarkSrc} loading="eager" />}
          {pathname.startsWith("/pod/") && <ShowroomBrandMark className="pod-trial-brand" imageSrc={welcomeBrandMarkSrc} loading="eager" />}
          {guidedLayout && shopperId && <RewardsPill shopperId={shopperId} placement="inline" showBalance={false} onClick={() => setDrawerOpen(true)} />}
          <ShowroomOperations key="showroom-operations" />
        </header>
        <main
          style={{
            flex: 1,
            display: guidedLayout ? "flex" : isCenteredRoute ? "grid" : "block",
            placeItems: isCenteredRoute ? "center" : "initial",
            padding: pageOwnsSnoozerVisual || isCenteredRoute ? 0 : "16px",
            height: pageUsesPodViewportShell ? "calc(100dvh - var(--snooze-operations-height, 0px))" : undefined,
            maxHeight: pageUsesPodViewportShell ? "calc(100dvh - var(--snooze-operations-height, 0px))" : undefined,
            overflow: pageUsesPodViewportShell ? "hidden" : undefined,
          }}
        >
          <Suspense fallback={<div className="showroom-route-loading" role="status">Preparing your Snooze Session…</div>}>
            {guarded ? <div className="showroom-route-loading" role="status">Restoring your Snooze Session…</div>
              : !online && /^\/(?:cart|checkout|shop|products|sleep-essentials|snoozepod)(?:\/|$)/.test(pathname)
                ? <OfflineCoach commerce />
                : <Outlet key={`${pathname === "/welcome" ? "" : shopperId}:${stationVisit}`} />}
          </Suspense>
        </main>

        {(
          <div
            data-testid="persistent-snoozer-hud"
            hidden={!showPersistentHudOverlay}
            style={{
              position: "fixed",
              right: "max(20px, env(safe-area-inset-right))",
              bottom: `calc(${showBars ? 92 : 20}px + env(safe-area-inset-bottom))`,
              zIndex: 50,
              width: "min(360px, calc(100vw - 24px))",
            }}
          >
            <SnoozerHUD
              shopperId={shopperId || "guest"}
              mode="showroom"
              chrome="card"
              size="md"
              title="Snoozer"
              subtitle="Ready"
              speech={currentJob?.speech || currentJob?.captions || ""}
              captions={currentJob?.captions || currentJob?.speech || ""}
              state={currentJob?.state || (voiceState?.playing ? "speaking" : "idle")}
              actions={Array.isArray(currentJob?.actions) ? currentJob.actions : []}
              busy={Boolean(voiceState?.loading)}
              error={String(voiceState?.error || "")}
              showHeader
              showTranscriptToggle
              showInput={false}
            />
          </div>
        )}

        {showJourneyHelp ? (
          <div className={guidedLayout ? "orientation-help" : "journey-help-placement--fixed"} data-testid="persistent-human-assistance">
            <JourneyHelpDock />
          </div>
        ) : showHumanAssistance ? (
          <div
            data-testid="persistent-human-assistance"
            className={guidedLayout ? "orientation-help" : undefined}
            style={guidedLayout ? undefined : {
              position: "fixed",
              left: pageUsesAskStation ? "auto" : 16,
              right: pageUsesAskStation ? 16 : "auto",
              bottom: pageUsesAskStation
                ? 16
                : humanAssistanceNeedsFooterClearance || showBars
                  ? 92
                  : 16,
              zIndex: 45,
            }}
          >
            <HumanAssistanceControl
              hideTrigger={pathname.startsWith("/welcome")}
              sourcePage={pathname}
              inlineNotice={pageUsesAskStation}
            />
          </div>
        ) : null}

        {showBars && (
          <FooterControlBar
            color={COLOR}
            onRewardsClick={() => setDrawerOpen(true)}
          />
        )}
      </div>
    </SnoozerContext.Provider>
  );
}

export default function Layout() {
  return (
    <VoiceQueueProvider
      fetchAudioForJob={fetchHudAudio}
      fadeOutMs={250}
      maxCarryoverMs={3000}
      captionGraceMs={350}
    >
      <LayoutShell />
    </VoiceQueueProvider>
  );
}
