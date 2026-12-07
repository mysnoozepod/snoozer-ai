import { productFor, showroomPods } from "./merchandising.mjs";
import { assessRestTestEvidence } from "./restTestEvidence.mjs";
import { welcomeSessionGuidance } from "./welcomeSessionGuidance.mjs";

export const COMFORT_CHOICES = Object.freeze(["Soft", "Medium Soft", "Medium Firm", "Firm"]);

export function normalizeComfortChoice(value) {
  return COMFORT_CHOICES.find((label) => label.toLowerCase() === String(value ?? "").trim().toLowerCase()) || null;
}

export function savedComfortSelection(config, productHandle) {
  const definition = productFor(productHandle);
  if (!definition?.merchandising.dualComfortCapable || config?.productHandle !== definition.handle) return null;
  const left = normalizeComfortChoice(config.comfortLeft);
  const right = normalizeComfortChoice(config.comfortRight);
  return left || right ? { left, right } : null;
}

export function confirmedPodTests(journey) {
  const latest = journey?.restTestState;
  const saved = latest?.currentPod && latest.status === "completed" ? { [latest.currentPod]: latest } : {};
  return Object.entries({ ...saved, ...journey?.podFeedback }).map(([id, feedback]) => {
    const display = showroomPods.find((pod) => "pod-" + pod.podId === id);
    if (!display || display.mattressHandle !== feedback?.productHandle) return null;
    return {
      podId: id, productHandle: feedback.productHandle, size: display.displayedIn.size,
      baseHandle: display.baseHandle, displayedIn: display.displayedIn,
      ratings: feedback.ratings || {}, observations: feedback.observations || [],
      favorite: feedback.favorite === true,
      completedAt: feedback.completedAt || null,
      preferredPosition: display.hasAdjustableBase ? feedback.preferredPosition || null : null,
      updatedAt: feedback.updatedAt || feedback.completedAt,
    };
  }).filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 6);
}

export function askSnoozerRestTestStarter(journey) {
  const tests = confirmedPodTests(journey).filter((test) => test.completedAt);
  const [latest, previous] = tests;
  if (!latest || journey.visitStatus !== "active") return null;

  const label = (test) => "SnoozePod " + test.podId.slice(4);
  const evidence = assessRestTestEvidence(latest);
  if (evidence.conflict) {
    return {
      text: "Your ratings and observations for " + label(latest) + " tell different stories. A quick clarification can help us decide what to try next.",
      question: "My Rest Test ratings and observations for " + label(latest) + " differ. What should I clarify before I compare?",
    };
  }

  if (previous) {
    const motionPositions = { zero_gravity: "Zero Gravity", snore: "a head-raised position", side_sleep: "a custom side-sleep position" };
    const latestPressure = evidence.ratings.pressureRelief;
    const previousPressure = assessRestTestEvidence(previous).ratings.pressureRelief;
    if (latestPressure && previousPressure && latestPressure !== previousPressure) {
      const [higher, other] = latestPressure > previousPressure ? [latest, previous] : [previous, latest];
      const position = Object.hasOwn(motionPositions, other.preferredPosition) ? motionPositions[other.preferredPosition] : null;
      if (higher.productHandle !== other.productHandle && position &&
          !assessRestTestEvidence(other).conflict && !assessRestTestEvidence(higher).conflict) {
        return {
          text: "You rated pressure relief higher on " + label(higher) + " and preferred " + position + " on " + label(other) + ".",
          question: "Can I pair the " + label(higher) + " mattress with a compatible base that offers " + position + "?",
        };
      }
    }
    return {
      text: "You’ve saved Rest Tests for " + label(latest) + " and " + label(previous) + ".",
      question: "Compare my Rest Tests on " + label(latest) + " and " + label(previous) + ". What should I consider next?",
    };
  }

  return evidence.lowPressureRelief
    ? {
        text: "You rated pressure relief low on " + label(latest) + ".",
        question: "Given my low pressure-relief rating on " + label(latest) + ", what should I try next and pay attention to?",
      }
    : {
        text: "Your Rest Test on " + label(latest) + " is saved.",
        question: "Based on my Rest Test on " + label(latest) + ", what should I pay attention to on the next mattress?",
      };
}

export function sessionGuidance({ surface, journey, podId, hasCartItems = false }) {
  const pod = showroomPods.find((item) => "pod-" + item.podId === podId);
  const verified = journey?.currentSurface === surface || (surface === "rest_test" && journey?.currentSurface === "pod");
  const provide = (id, text, prompt) => ({ id, text, prompt });

  if (surface === "welcome") {
    return welcomeSessionGuidance({ journey });
  }
  if (surface === "what_to_expect") {
    return provide("orientation", "Test in your usual sleep position. Try mattress feel and base movement separately.", "What should I pay attention to during my Snooze Session?");
  }
  if (surface === "assessment") {
    return provide("assessment", "Unsure about your comfort preference? Start with what feels different on your current bed.", "I’m unsure about my ideal firmness. What should I compare?");
  }
  if (surface === "results" && verified) {
    const selected = productFor(journey?.canonicalRecommendation?.primaryMattressHandle);
    if (selected) return provide("assessment_result", selected.title + " is your assessment starting point. Use a Rest Test to see how it feels.",
      "Why did my assessment suggest this starting point, and what should I notice during the test?");
  }
  if ((surface === "pod" || surface === "rest_test") && pod) {
    const tests = verified && journey?.currentPod?.podId === podId ? confirmedPodTests(journey) : [];
    const currentTest = tests.find((test) => test.podId === podId);
    if (currentTest) {
      const result = assessRestTestEvidence(currentTest);
      if (result.conflict) return provide("clarify_feedback", "Your scores and observations tell different stories. Let’s clarify what felt uncomfortable.", "My Rest Test scores and observations differ. What should I clarify before I compare?");
      if (tests.length >= 2) return provide("compare_tests", "Compare your recorded Rest Tests before choosing a setup.", "Compare the pods I’ve actually tested and suggest one useful next step.");
      if (result.lowPressureRelief) return provide("compare_pressure", "During your next test, check whether you feel less pressure in the same sleep position.", "What should I compare next given my low pressure-relief score?");
      if (result.positive) return provide("test_benchmark", "Use this comfortable test as your benchmark when you compare another setup.", "My Rest Test went well. What could I compare against it?");
      return provide("review_test", "Use your saved Rest Test feedback to decide what to compare next.", "What should I try next based on the Rest Test I just saved?");
    }
    const base = pod.hasAdjustableBase ? " on the " + pod.displayedIn.baseLabel : " with no motion base";
    const sides = pod.displayedIn.firmnessLabels;
    const feel = sides?.length > 1 ? " · " + sides.join(" / ") : "";
    return provide("pod_display", pod.displayedIn.size + base + feel + ".",
      "What should I notice on this pod, and how can I compare it with another display?");
  }
  if (surface === "sleep_essentials") {
    const selection = verified ? journey?.activeConfiguration : null;
    return provide("essentials", selection?.size ? "Look for bedding that fits your selected " + selection.size + " setup." : "Match bedding to your mattress size and motion setup.",
      "Help me compare bedding that fits my mattress and motion setup.");
  }
  if (surface === "cart" || surface === "checkout") {
    const config = verified ? journey?.activeConfiguration : null;
    const item = productFor(config?.productHandle);
    const comfort = savedComfortSelection(config, config?.productHandle);
    if (item?.merchandising.configurationReadiness === "PENDING_VENDOR_CONFIGURATION_MAP") {
      const labels = [comfort?.left ? "left " + comfort.left : "", comfort?.right ? "right " + comfort.right : ""].filter(Boolean);
      return provide("configuration_hold", (labels.length ? "Saved comfort choices: " + labels.join(", ") + ". " : "") +
        "The showroom team still needs to verify this Dual Comfort configuration for ordering.",
        "Review my selections and tell me what still needs to be verified before ordering.");
    }
    if (hasCartItems) return provide("review_cart", "Review your exact items and setup before continuing to checkout.",
      "Summarize my cart and flag any unresolved choices before checkout.");
  }
  return null;
}
