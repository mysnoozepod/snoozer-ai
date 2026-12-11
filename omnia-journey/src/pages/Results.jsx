import { SECURE_SHOWROOM_VISITS } from "@/device/showroomVisitCredentials";
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { generateShowroomRecommendations } from "@/lib/utils/recommendations";
import { getShopperId, useSessionStore } from "@/state/sessionStore";
import { useNavigate } from "react-router-dom";
import { useDeviceMode } from "@/device/useDeviceMode";
import { getDeviceRouteDecision } from "@/device/deviceRouteOwnership";
import { makePodRoute } from "@/device/podRouteUtils";
import { showroomPods } from "../../../shared/merchandising.mjs";
import {
  getResultsRecommendations,
  isCanonicalRecommendationsEnabled,
} from "@/lib/utils/resultsRecommendations";
import { api } from "@/lib/api";
import { useStore } from "@/lib/useStore";
import { useShowroomHud } from "@/lib/snoozer/hud/useShowroomHud";
import { ArrowRight, ImageOff } from "lucide-react";
import {
  ShowroomEyebrow,
  ShowroomPanel,
  ShowroomPageShell,
} from "@/components/showroom/ShowroomPrimitives";

const USE_CANONICAL_RECOMMENDATIONS = isCanonicalRecommendationsEnabled(
  import.meta.env.VITE_USE_CANONICAL_RECOMMENDATIONS,
  { defaultValue: true }
);

function safeGet(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function safeParseJson(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function toPodId(v) {
  const s = String(v ?? "").trim();
  return s || "1";
}

function normalizeText(v) {
  return String(v || "").trim();
}

function isRenderableImageUrl(value) {
  const s = String(value || "").trim();
  if (!s) return false;

  if (/^data:image\//i.test(s)) return true;
  if (/^blob:/i.test(s)) return true;
  if (/^https?:\/\//i.test(s)) return true;
  if (/^\//.test(s)) return true;
  if (/^[^/].*\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(s)) return true;

  return false;
}

function sanitizeImageUrl(value) {
  const s = String(value || "").trim();
  return isRenderableImageUrl(s) ? s : "";
}

function getPodImageFromPod(p) {
  const candidates = [
    p?.mattressImageUrl,
    p?.mattressImage,
    p?.imageUrl,
    p?.image,
    p?.image_url,
    p?.mattress_image,
    p?.featuredImage?.url,
    p?.featuredImage?.src,
    p?.images?.[0]?.url,
    p?.images?.[0]?.src,
    p?.product?.imageUrl,
    p?.product?.image,
    p?.product?.featuredImage?.url,
    p?.product?.featuredImage?.src,
    p?.product?.images?.[0]?.url,
    p?.product?.images?.[0]?.src,
  ];

  for (const c of candidates) {
    const url = sanitizeImageUrl(c);
    if (url) return url;
  }

  return "";
}

function getMattressHandle(p) {
  const candidates = [
    p?.mattressHandle,
    p?.handle,
    p?.productHandle,
    p?.shopifyHandle,
    p?.mattress?.handle,
    p?.product?.handle,
  ];

  for (const c of candidates) {
    const v = String(c || "").trim();
    if (v) return v;
  }

  return "";
}

function simplifyMattressLabel(input) {
  const s = normalizeText(input)
    .replace(/^In-store:\s*/i, "")
    .replace(/^On display:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const inchMatch = s.match(/(\d{1,2}")/);
  const inch = inchMatch ? inchMatch[1] : "";

  const materialOrder = [
    "Dual Comfort Hybrid",
    "Classic Memory Foam",
    "All Foam",
    "Hybrid",
    "Memory Foam",
    "Latex",
  ];

  const foundMaterial = materialOrder.find((m) =>
    s.toLowerCase().includes(m.toLowerCase())
  );

  if (inch && foundMaterial) return `${inch} ${foundMaterial}`;
  if (foundMaterial) return foundMaterial;
  if (inch) return inch;

  return s || "Mattress";
}

function extractDisplayMattress(p) {
  const fixture = showroomPods.find((pod) => pod.podId === toPodId(p?.podId ?? p?.id));
  if (fixture) return fixture.mattressTitle;

  const direct =
    p?.displayMattress ||
    p?.mattressLabel ||
    p?.mattressName ||
    p?.mattressTitle ||
    p?.displayName ||
    "";

  const directText = normalizeText(direct);
  if (directText) return simplifyMattressLabel(directText);

  const subtitle = normalizeText(p?.subtitle);
  if (!subtitle) return "Mattress";

  const subtitleParts = subtitle
    .split(/\s*(?:\u2022|\u00b7|\|)\s*/)
    .map((part) => normalizeText(part))
    .filter(Boolean);

  const afterBullet =
    subtitleParts.length > 1
      ? subtitleParts[subtitleParts.length - 1]
      : subtitle;

  return simplifyMattressLabel(afterBullet);
}

function buildRestTestCue(pod) {
  const reasons = Array.isArray(pod?.diagnostics?.scoreReasons) ? pod.diagnostics.scoreReasons : [];
  if (reasons.includes("side_sleeper_pressure_relief")) {
    return "Lie on your side and notice how your shoulder and hip settle.";
  }
  if (reasons.includes("partner_friendly") || reasons.includes("split_requires_dual")) {
    return "If you’re testing together, notice how much movement you feel when your partner shifts.";
  }
  return "Settle into your usual sleep position and notice where you feel supported.";
}

function buildReasonContext(pod, recommendationMeta = {}) {
  return {
    hasPartner: recommendationMeta?.hasPartner === true,
    size: normalizeText(recommendationMeta?.size),
    position: normalizeText(recommendationMeta?.position).toLowerCase(),
    firmness: normalizeText(recommendationMeta?.firmness).toLowerCase(),
    isDualComfort: Boolean(pod?.flags?.isDualComfortMattress),
    isAdjustable:
      Boolean(pod?.flags?.isAdjustableFixture) ||
      pod?.hasAdjustableBase === true ||
      normalizeText(pod?.baseType).toLowerCase() === "adjustable",
  };
}

function getReasonVariant(reasonKey, ctx) {
  switch (String(reasonKey || "").trim()) {
    case "requested_full_split":
      return {
        recommended: "it supports the Full Split motion you asked for",
        consider: "you want to compare the Full Split motion you asked for",
      };
    case "requested_half_split":
      return {
        recommended: "it supports the Half Split motion you asked for",
        consider: "you want to compare the Half Split motion you asked for",
      };
    case "split_requires_dual":
      return {
        recommended: "its Dual Comfort setup lines up with the split-motion path from your assessment",
        consider: "you still want a Dual Comfort option for split motion",
      };
    case "partner_friendly":
      return ctx.isDualComfort
        ? {
            recommended: "its Dual Comfort setup is a strong fit for shared sleep",
            consider: "you want a more partner-friendly setup to compare",
          }
        : {
            recommended: "it gives you a more partner-friendly setup to test",
            consider: "you want another partner-friendly option to compare",
          };
    case "primary_mattress_exact":
      return {
        recommended: "it matches the mattress style your assessment points to first",
        consider: "you want to compare the closest mattress match again",
      };
    case "primary_mattress_family":
      return {
        recommended: "it stays close to the mattress style that matched your assessment",
        consider: "you want to compare another mattress in the same feel family",
      };
    case "side_sleeper_pressure_relief":
      return {
        recommended: "it may give you the pressure relief side sleepers often notice first",
        consider: "you want to compare more pressure relief for side sleeping",
      };
    case "back_or_stomach_support":
      return {
        recommended: "it may give you the support back and stomach sleepers usually need",
        consider: "you want to compare a more supportive feel",
      };
    case "firmness_firm_match":
      return {
        recommended: "it lines up with the firmer feel you selected",
        consider: "you still want to compare a firmer feel",
      };
    case "firmness_soft_match":
      return {
        recommended: "it lines up with the softer feel you selected",
        consider: "you still want to compare a softer feel",
      };
    case "requested_standard_motion":
      return {
        recommended: "it gives you an adjustable setup with standard motion",
        consider: "you still want to compare an adjustable setup with standard motion",
      };
    case "fixture_size_match":
      return {
        recommended: ctx.size
          ? `it is shown in ${ctx.size}, which matches the size you selected`
          : "it matches the size path from your assessment",
        consider: ctx.size
          ? `you want to stay close to the ${ctx.size} setup you selected`
          : "you want to stay close to the size path from your assessment",
      };
    case "simple_non_motion_option":
      return {
        recommended: "it gives you a simple non-motion setup to anchor your comparison",
        consider: "you want a simpler non-motion option in the mix",
      };
    default:
      return null;
  }
}

function getFallbackReasonVariant(ctx) {
  if (ctx.isDualComfort && ctx.hasPartner) {
    return {
      recommended: "its Dual Comfort setup gives shared sleep more flexibility",
      consider: "you want a shared-sleep setup with more flexibility",
    };
  }

  if (ctx.isDualComfort) {
    return {
      recommended: "it gives you a flexible Dual Comfort setup to test early",
      consider: "you want to compare a Dual Comfort setup",
    };
  }

  if (ctx.isAdjustable) {
    return {
      recommended: "it gives you an adjustable setup worth testing early",
      consider: "you still want to compare an adjustable setup",
    };
  }

  if (ctx.position === "side") {
    return {
      recommended: "it gives you another pressure-relief-focused option to test",
      consider: "you want another pressure-relief option to compare",
    };
  }

  if (ctx.firmness === "firm") {
    return {
      recommended: "it gives you another supportive option to test",
      consider: "you want another supportive option to compare",
    };
  }

  return {
    recommended: "it gives you another strong pod to test before deciding",
    consider: "you want another feel to compare before deciding",
  };
}

function buildPodReasonText({ pod, recommendedRank, recommendationMeta }) {
  const scoreReasons = Array.isArray(pod?.diagnostics?.scoreReasons)
    ? pod.diagnostics.scoreReasons
    : [];

  const ctx = buildReasonContext(pod, recommendationMeta);
  const preferredOrder = [
    "requested_full_split",
    "requested_half_split",
    "split_requires_dual",
    "partner_friendly",
    "primary_mattress_exact",
    "primary_mattress_family",
    "side_sleeper_pressure_relief",
    "back_or_stomach_support",
    "firmness_firm_match",
    "firmness_soft_match",
    "requested_standard_motion",
    "fixture_size_match",
    "simple_non_motion_option",
  ];

  const orderedReasons = preferredOrder.filter((key) => scoreReasons.includes(key));
  const variant =
    orderedReasons.map((key) => getReasonVariant(key, ctx)).find(Boolean) ||
    getFallbackReasonVariant(ctx);

  if (recommendedRank > 0) {
    if (orderedReasons.includes("primary_mattress_exact")) return "Best first match for your sleep profile.";
    if (orderedReasons.includes("primary_mattress_family")) return "Strong feel-family match to start with.";
    if (orderedReasons.includes("fixture_size_match")) return "Good match for your selected size.";
    if (orderedReasons.includes("partner_friendly") || orderedReasons.includes("split_requires_dual")) {
      return "Strong shared-sleep option to compare.";
    }
    if (orderedReasons.includes("side_sleeper_pressure_relief")) return "Pressure-relief match worth testing first.";
    if (orderedReasons.includes("back_or_stomach_support")) return "Supportive fit for your sleep style.";
    if (orderedReasons.includes("requested_standard_motion")) return "Adjustable setup that fits your motion preference.";
    return variant.recommended.charAt(0).toUpperCase() + variant.recommended.slice(1) + ".";
  }

  if (orderedReasons.includes("primary_mattress_family")) return "Good feel-family compare.";
  if (orderedReasons.includes("fixture_size_match")) return "Good compare for your selected size.";
  if (orderedReasons.includes("partner_friendly") || orderedReasons.includes("split_requires_dual")) {
    return "Flexible shared-sleep compare.";
  }
  if (orderedReasons.includes("requested_standard_motion")) return "Useful adjustable setup to compare.";
  return "Good compare option before you decide.";
}

export default function Results() {
  const { muted, noteUserInteraction, say } = useShowroomHud();
  const navigate = useNavigate();
  const device = useDeviceMode();
  const handoff = useRef(null);
  const handoffCode = useSessionStore((state) =>
    state.profileId && /^\d{6}$/.test(state.snoozeCode || "") ? state.snoozeCode : ""
  );
  const shouldReduceMotion = useReducedMotion();
  const shopperId = getShopperId() || "";
  const storedAssessment = useStore((state) => state.assessment);
  const setRecommendations = useStore((state) => state.setRecommendations);
  const setRecommendedProductHandles = useStore((state) => state.setRecommendedProductHandles);
  const activeJourney = useSessionStore((state) => state.activeJourney);

  const answers = useMemo(() => {
    if (storedAssessment && typeof storedAssessment === "object") return storedAssessment;
    const raw = safeGet("snooze.assessment");
    return raw ? safeParseJson(raw) : {};
  }, [storedAssessment]);

  const [loading, setLoading] = useState(true);
  const [recs, setRecs] = useState(null);

  const [imageByHandle, setImageByHandle] = useState({});
  const [productImageStatus, setProductImageStatus] = useState("idle");

  const requestedVoiceRef = useRef(false);
  const lastVoiceScriptRef = useRef("");

  useEffect(() => {
    const prev = window.__SNOOZE_DISABLE_WIDGET;
    window.__SNOOZE_DISABLE_WIDGET = true;
    document.body.classList.add("no-global-chat");
    return () => {
      window.__SNOOZE_DISABLE_WIDGET = prev;
      document.body.classList.remove("no-global-chat");
    };
  }, []);

  useEffect(() => {
    const flag = "snooze.snoozepod.resetOnResults.v1";
    if (safeGet(flag)) return;

    try {
      sessionStorage.setItem("snooze.snoozepod", JSON.stringify([]));
      sessionStorage.setItem(
        "snooze.snoozepod.meta",
        JSON.stringify({ couponCode: "", rewardsPointsApplied: 0 })
      );
      safeSet(flag, "1");
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let alive = true;

    (async () => {
      setLoading(true);

      try {
        const { recommendations } = await getResultsRecommendations({
          answers,
          canonicalSnapshot: activeJourney?.canonicalRecommendation || null,
          useCanonical: USE_CANONICAL_RECOMMENDATIONS,
          resolveCanonical: (payload) => api.resolveRecommendations(payload),
          generateLocal: generateShowroomRecommendations,
          logger: console,
          allowLocalFallback: !activeJourney?.canonicalRecommendation,
        });
        const safeGenerated = recommendations || { pods: [] };

        const handles = new Set();
        (safeGenerated?.pods || []).forEach((p) => {
          const mattressHandle = getMattressHandle(p);
          if (mattressHandle) handles.add(mattressHandle);
          if (p?.baseHandle) handles.add(p.baseHandle);
        });
        setRecommendations?.(safeGenerated || {});
        setRecommendedProductHandles?.(Array.from(handles));

        if (!alive) return;
        setRecs(safeGenerated || null);
      } catch (err) {
        console.error("Failed to generate showroom recommendations:", err);
        if (!alive) return;
        setRecs(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [activeJourney?.canonicalRecommendation, answers, setRecommendations, setRecommendedProductHandles]);

  useEffect(() => {
    let alive = true;

    (async () => {
      setProductImageStatus("loading");

      try {
        const index = await api.getProductsIndexByHandle({ limit: 250, lite: true });
        if (!alive) return;

        const next = {};
        for (const [handle, product] of Object.entries(index || {})) {
          const imageUrl = sanitizeImageUrl(
            product?.imageUrl ||
              product?.image ||
              product?.featuredImage?.url ||
              product?.featuredImage?.src ||
              product?.images?.[0]?.url ||
              product?.images?.[0]?.src
          );

          if (handle && imageUrl) {
            next[handle] = imageUrl;
          }
        }

        const podHandles = Array.from(
          new Set(
            (Array.isArray(recs?.pods) ? recs.pods : [])
              .map((p) => getMattressHandle(p))
              .filter(Boolean)
          )
        );

        const missingHandles = podHandles.filter((handle) => !next[handle]);

        if (missingHandles.length) {
          const fallbackResults = await Promise.all(
            missingHandles.map(async (handle) => {
              try {
                const product = await api.getProductById(handle);
                const imageUrl = sanitizeImageUrl(
                  product?.imageUrl ||
                    product?.image ||
                    product?.featuredImage?.url ||
                    product?.featuredImage?.src ||
                    product?.images?.[0]?.url ||
                    product?.images?.[0]?.src
                );

                return { handle, imageUrl };
              } catch (err) {
                console.warn("Fallback product image lookup failed for handle:", handle, err);
                return { handle, imageUrl: "" };
              }
            })
          );

          fallbackResults.forEach(({ handle, imageUrl }) => {
            if (handle && imageUrl && !next[handle]) {
              next[handle] = imageUrl;
            }
          });
        }

        if (!alive) return;
        setImageByHandle(next);
        setProductImageStatus("loaded");
      } catch (err) {
        console.error("Results image index lookup failed:", err);
        if (!alive) return;
        setImageByHandle({});
        setProductImageStatus("failed");
      }
    })();

    return () => {
      alive = false;
    };
  }, [recs]);

  const pods = useMemo(() => (Array.isArray(recs?.pods) ? recs.pods : []), [recs]);

  const rankedPods = useMemo(() => {
    return [...pods]
      .map((pod, index) => {
        const explicitRank = Number(pod?.rank);
        const sortRank =
          Number.isFinite(explicitRank) && explicitRank > 0
            ? explicitRank
            : pod?.recommended
              ? index + 1
              : 100 + index;

        return { pod, index, sortRank };
      })
      .sort((a, b) => a.sortRank - b.sortRank || a.index - b.index)
      .map(({ pod }) => pod);
  }, [pods]);

  const leadPod = rankedPods[0] || null;
  const comparisonPods = rankedPods.slice(1, 3);

  const leadPodId = leadPod ? toPodId(leadPod?.podId ?? leadPod?.id) : "";
  const podRoute = makePodRoute(leadPodId);
  const canOpenRestTest = podRoute && getDeviceRouteDecision(device, podRoute).allow;
  const display = showroomPods.find((pod) => pod.podId === leadPodId)?.displayedIn;
  const restTestCue = buildRestTestCue(leadPod);
  const voiceScript = podRoute
    ? `Start with a Rest Test in SnoozePod ${leadPodId}. ${restTestCue}`
    : "";

  function continueToRestTest() {
    noteUserInteraction?.();
    if (canOpenRestTest) {
      navigate(podRoute + "?stage=rest");
      return;
    }
    handoff.current?.showModal();
  }

  useEffect(() => {
    if (loading || !voiceScript || muted || !say) return;

    const voiceKey = `results::${pods.length}::${voiceScript}`;
    if (requestedVoiceRef.current && lastVoiceScriptRef.current === voiceKey) return;

    requestedVoiceRef.current = true;
    lastVoiceScriptRef.current = voiceKey;

    say({
      speech: voiceScript,
      captions: voiceScript,
      state: "speaking",
      priority: "normal",
      ttlMs: 6000,
      voiceStyle: "default",
      actions: [],
      actionType: "view_results",
      metadata: {
        scriptKey: "results.intro",
        presentationSource: "results",
        shopperId: shopperId || "guest",
      },
    }).catch((err) => {
      console.warn("Results intro voice failed:", err);
    });
  }, [voiceScript, loading, muted, pods.length, say, shopperId]);

  const resolveImageUrl = useCallback(
    (p) => {
      const direct = getPodImageFromPod(p);
      if (direct) return direct;

      const handle = getMattressHandle(p);
      if (handle && imageByHandle[handle]) return imageByHandle[handle];

      return "";
    },
    [imageByHandle]
  );

  const getImageStatus = useCallback(
    (p) => {
      const direct = getPodImageFromPod(p);
      if (direct) return "loaded";

      const handle = getMattressHandle(p);
      if (handle && imageByHandle[handle]) return "loaded";

      if (productImageStatus === "loading") return "loading";
      return "failed";
    },
    [imageByHandle, productImageStatus]
  );

  const leadImageUrl = leadPod ? resolveImageUrl(leadPod) : "";
  const leadImageStatus = leadPod ? getImageStatus(leadPod) : "idle";
  const recommendationMeta = recs?.meta || {};
  const leadReason = leadPod
    ? buildPodReasonText({
        pod: leadPod,
        recommendedRank: 1,
        recommendationMeta,
      })
    : "";
  const resultsState = loading ? "loading" : rankedPods.length ? "ready" : "error";

  return (
    <ShowroomPageShell
      data-results-shell="true"
      data-results-state={resultsState}
      className="orientation-page results-page"
    >
      {loading ? (
        <ResultsStatusPanel state="loading" />
      ) : rankedPods.length ? (
        <motion.div
          data-results-content="true"
          className="results-content"
          initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.25, ease: "easeOut" }}
        >
          <section className="results-first" data-results-recommendations="true">
            <div className="results-copy" data-results-lead="true">
              <ShowroomEyebrow>Your First Stop</ShowroomEyebrow>
              <h1>SnoozePod {leadPodId}</h1>
              <p className="results-mattress">{extractDisplayMattress(leadPod)}</p>
              <div className="results-coach" data-results-snoozer-guidance="true">
                <img
                  data-results-snoozer="true"
                  src="/snoozer-avatar.png"
                  alt="Snoozer"
                  width="58"
                  height="58"
                  loading="eager"
                />
                <div>
                  <p data-results-lead-reason="true">{leadReason}</p>
                  <p className="results-cue">{restTestCue}</p>
                </div>
              </div>
              {podRoute && (
                <button
                  type="button"
                  className="welcome-arrival__start results-start"
                  aria-haspopup={canOpenRestTest ? undefined : "dialog"}
                  onClick={continueToRestTest}
                >
                  {canOpenRestTest ? "Open Rest Test" : "How to Start Your Rest Test"}
                  <ArrowRight aria-hidden="true" size={20} />
                </button>
              )}
            </div>
            <figure className="results-display">
              <ResultImageCard
                role="lead"
                imageUrl={leadImageUrl}
                imageStatus={leadImageStatus}
                displayMattress={extractDisplayMattress(leadPod)}
              />
              {display && (
                <figcaption data-results-display="true">
                  <ShowroomEyebrow>On Display</ShowroomEyebrow>
                  <p>{[display.size, display.firmnessLabels.join(" / "), display.baseLabel].join(" · ")}</p>
                  <small>Review available sizes, feels and bases after your Rest Test.</small>
                </figcaption>
              )}
            </figure>
          </section>

          {comparisonPods.length > 0 && (
            <aside className="results-compare" aria-labelledby="results-comparison-title">
              <h2 className="showroom-type-eyebrow" id="results-comparison-title">Also Recommended</h2>
              <div className="results-comparison-list">
                {comparisonPods.map((pod, index) => {
                  const id = toPodId(pod?.podId ?? pod?.id);
                  return (
                    <RecommendedPodTile
                      key={id}
                      index={index + 2}
                      id={id}
                      displayMattress={extractDisplayMattress(pod)}
                      imageUrl={resolveImageUrl(pod)}
                      imageStatus={getImageStatus(pod)}
                      reason={buildPodReasonText({
                        pod,
                        recommendedRank: 0,
                        recommendationMeta,
                      })}
                    />
                  );
                })}
              </div>
            </aside>
          )}
          {podRoute && !canOpenRestTest && (
            <dialog ref={handoff} className="showroom-operation-dialog results-handoff" aria-labelledby="results-handoff-title">
              <h2 id="results-handoff-title">Go to SnoozePod {leadPodId}</h2>
              {SECURE_SHOWROOM_VISITS ? (
                <p>Choose <strong>Move to another station</strong> to create a visit pass for this pod. On its tablet, tap <strong>Continue your visit</strong>.</p>
              ) : handoffCode ? (
                <>
                  <p>On the pod’s tablet, tap <strong>Continue with Snooze Code</strong> and enter this code.</p>
                  <p className="results-code"><span>Snooze Code</span><strong>{handoffCode}</strong></p>
                  <p>Once your session opens, choose <strong>Rest Test</strong>.</p>
                </>
              ) : (
                <p>Ask a team member to help you continue your session on the tablet.</p>
              )}
              <form method="dialog">
                <button type="submit" className="showroom-operation-button">Close</button>
              </form>
            </dialog>
          )}
        </motion.div>
      ) : (
        <ResultsStatusPanel state="error" />
      )}
    </ShowroomPageShell>
  );
}

function ResultsStatusPanel({ state }) {
  const isLoading = state === "loading";

  return (
    <ShowroomPanel
      data-results-status={state}
      className="results-status flex min-h-[360px] items-center justify-center p-6"
      tone="soft"
    >
      <div className="flex max-w-xl flex-col items-center text-center">
        <div className="flex h-32 w-32 items-center justify-center rounded-full bg-[var(--showroom-color-brand-soft)] shadow-[var(--showroom-shadow-card)]">
          <img
            data-results-snoozer="true"
            src="/snoozer-avatar.png"
            alt="Snoozer"
            className="h-28 w-28 object-contain"
            loading="eager"
            decoding="async"
          />
        </div>
        <div className="showroom-type-eyebrow mt-5">
          {isLoading ? "Snoozer is matching your profile" : "Snoozer needs a moment"}
        </div>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-slate-900">
          {isLoading ? "Preparing your pod matches…" : "Results unavailable"}
        </h1>
        <p className="mt-3 max-w-lg text-base font-semibold leading-6 text-slate-600">
          {isLoading
            ? "Your first stop and two best comparisons will appear here shortly."
            : "We couldn’t prepare your pod matches. Your Snooze Session is still saved, so a team member can help you continue."}
        </p>
      </div>
    </ShowroomPanel>
  );
}

function ResultImageCard({ displayMattress, imageUrl, imageStatus, role }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const resolvedStatus = imageUrl && !imgFailed
    ? "loaded"
    : imageStatus === "loading"
      ? "loading"
      : "failed";

  return (
    <div
      data-results-image={role}
      data-results-image-status={resolvedStatus}
      className="results-product-image"
    >
      <div className="aspect-[16/8.6]">
        {imageUrl && !imgFailed ? (
          <img
            src={imageUrl}
            alt={displayMattress}
            className="h-full w-full object-contain"
            loading={role === "lead" ? "eager" : "lazy"}
            decoding="async"
            onError={() => setImgFailed(true)}
          />
        ) : imageStatus === "loading" ? (
          <div className="flex h-full w-full items-center justify-center px-4 text-center text-sm font-medium text-gray-500">
            Preparing image
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center text-sm font-medium text-gray-500">
            <ImageOff className="h-5 w-5 text-gray-400" />
            <span>Image unavailable</span>
          </div>
        )}
      </div>
    </div>
  );
}

function RecommendedPodTile({
  index,
  id,
  displayMattress,
  imageUrl,
  imageStatus,
  reason,
}) {
  return (
    <div
      data-results-secondary-rank={index}
      className="results-comparison"
    >
      <div className="min-w-0">
        <ResultImageCard
          role={`secondary-${index}`}
          displayMattress={displayMattress}
          imageUrl={imageUrl}
          imageStatus={imageStatus}
        />
      </div>
      <div className="min-w-0">
        <h3>
          SnoozePod&nbsp;{id}
        </h3>
        <div className="results-comparison-mattress">{displayMattress}</div>
        <p
          data-results-secondary-reason="true"
          className="results-comparison-reason"
        >
          {reason}
        </p>
      </div>
    </div>
  );
}
