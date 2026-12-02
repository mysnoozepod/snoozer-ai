import { productFor, showroomPods } from "./merchandising.mjs";
import { assessRestTestEvidence } from "./restTestEvidence.mjs";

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
      favorite: feedback.favorite === true, updatedAt: feedback.updatedAt,
    };
  }).filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 6);
}

export function sessionGuidance({ surface, journey, podId, hasCartItems = false }) {
  const pod = showroomPods.find((item) => "pod-" + item.podId === podId);
  const verified = journey?.currentSurface === surface || (surface === "rest_test" && journey?.currentSurface === "pod");
  const provide = (id, text, prompt) => ({ id, text, prompt });

  if (surface === "welcome") {
    return verified && journey?.canonicalRecommendation
      ? provide("returning", "You can pick up with your saved assessment and Rest Tests.", "Where did I leave off in my Snooze Session?")
      : provide("welcome", "Start with your sleep preferences, then compare how the beds feel.", "I’m new here. How should I start my Snooze Session?");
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
