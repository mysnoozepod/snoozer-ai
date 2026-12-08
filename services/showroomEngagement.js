const { createHash } = require("node:crypto");
const { confirmedPodTests } = require("../shared/sessionGuidance.mjs");
const { assessRestTestEvidence } = require("./restTestEvidence");
const { productFor } = require("../shared/merchandising.mjs");

const activeSurfaces = new Set(["welcome", "what_to_expect", "assessment", "results", "pod", "rest_test", "ask_snoozer", "sleep_essentials", "shop", "cart", "checkout"]);
const plain = (value, limit = 200) => String(value ?? "").replace(/[\x00-\x1f\x7f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit);

function buildShowroomEngagement(journey, requestedSurface) {
  const surface = requestedSurface || journey?.currentSurface;
  if (journey?.visitStatus !== "active" || !activeSurfaces.has(surface)) return null;
  const tests = confirmedPodTests(journey).filter((entry) => entry.completedAt);
  const current = tests.find((entry) => entry.podId === journey.currentPod?.podId);
  const result = assessRestTestEvidence(current || {});
  const assessment = journey.assessmentContext || journey.canonicalRecommendation?.normalizedAssessment || {};
  const shoulder = (Array.isArray(assessment.painPoints) ? assessment.painPoints : []).some((entry) => /^shoulders?$/i.test(plain(entry)));
  const sideSleeper = /^side(?: sleeper| sleeping)?$/i.test(plain(assessment.sleepPosition || assessment.position));
  const beforeVisit = {
    welcome: [{ question: "Where should I start my Snooze Session?" }],
    what_to_expect: [{ question: "What should I pay attention to in my usual sleep position?" }],
    assessment: [{ question: "How should I answer if I change positions during the night?" }],
  };
  let prompts = beforeVisit[surface] || [];
  if (surface === "results" && journey.canonicalRecommendation) {
    prompts = [{ question: "What did my assessment point to, and what should I check first in a Rest Test?" }];
  }
  if (["pod", "rest_test"].includes(surface)) {
    prompts = [];
    if (sideSleeper && shoulder) prompts.push({ question: "How should I check shoulder pressure while lying on my side?", when: "flat" });
    if (current && result.conflict) prompts.push({ question: "How should I interpret my high scores and the discomfort I noted?", when: "after_test" });
    else if (current && result.lowPressureRelief) prompts.push({ question: "What should I compare next given the pressure I felt?", when: "after_test" });
    if (current && tests.length >= 2) prompts.push({ question: "What was the biggest tradeoff between the beds I tried?", when: "after_test" });
  }
  if (["cart", "checkout", "shop", "sleep_essentials"].includes(surface)) {
    const configuration = journey.activeConfiguration || {};
    const preferred = productFor(configuration.productHandle || journey.selectedProduct?.productHandle);
    const geometry = plain(configuration.motionConfiguration);
    prompts = [];
    if (/half[ _-]split|split[ _-]head/i.test(geometry) || /^split head /i.test(plain(configuration.size))) {
      prompts.push({ question: "Which fitted sheets match my exact Split Head size?" });
    }
    if (preferred?.merchandising.configurationReadiness === "PENDING_VENDOR_CONFIGURATION_MAP") {
      prompts.push({ question: "What do I still need to verify about my firmness choices?" });
    }
    if (Object.values(journey.savedProducts || {}).some((saved) => saved === true)) {
      prompts.push({ question: "Which products did I save, and what did I actually choose?" });
    }
  }
  if (surface === "ask_snoozer") {
    prompts = tests.length >= 2 ? [{ question: "What mattered most in the differences between my Rest Tests?" }]
      : tests.length ? [{ question: "What is the one useful next step based on my Rest Test?" }]
      : [{ question: "What should I try first based on where I am in my visit?" }];
  }
  return {
    journeyId: journey.journeyId, revision: journey.revision, surface,
    prompts: prompts.slice(0, 3),
    idleNudgeAllowed: !["checkout_handoff", "completed"].includes(journey.journeyStage) && journey.assistanceRequest?.status !== "pending",
  };
}

function buildAssistanceRequest(journey, payload, now) {
  const previous = journey.assistanceRequest;
  if (previous?.status === "pending") return previous;
  const surface = activeSurfaces.has(payload.surface) ? payload.surface : journey.currentSurface;
  const tests = confirmedPodTests(journey).filter((entry) => entry.completedAt).slice(0, 2);
  const selected = journey.selectedProduct?.productHandle || (journey.activeConfiguration?.acceptanceStatus === "accepted"
    ? journey.activeConfiguration.productHandle : null);
  return {
    id: "help_" + createHash("sha256").update(journey.journeyId + "|" + now).digest("hex").slice(0, 16),
    status: "pending", requestedAt: now, surface,
    podId: journey.currentPod?.podId || null,
    recentTests: tests.map(({ podId, productHandle, ratings, observations }) => ({
      podId, productHandle, ratings: assessRestTestEvidence({ ratings }).ratings, observations: assessRestTestEvidence({ observations }).observations,
    })),
    savedProducts: Object.entries(journey.savedProducts || {}).filter(([handle, saved]) => saved === true && productFor(handle))
      .slice(-4).map(([handle]) => handle),
    selectedProduct: productFor(selected)?.handle || null,
    question: plain(payload.question, 320) || null,
  };
}

module.exports = { buildShowroomEngagement, buildAssistanceRequest };
