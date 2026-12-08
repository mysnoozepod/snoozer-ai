export const JOURNEY_ASK_IDLE_MS = 60_000;

const ROUTE_QUESTIONS = {
  welcome: ["What happens during my visit?", "How long does it take?", "Can I browse without buying?"],
  what_to_expect: ["How do I get started?", "What happens in a Rest Test?", "Can I get help along the way?"],
  assessment: ["What if I switch sleep positions?", "How do I choose a firmness?", "How do my answers help pick a bed?"],
  results: ["Why did you pick this pod first?", "What should I pay attention to?", "Can I compare another pod?"],
  sleep_essentials: ["Which pillow fits my sleep position?", "What bedding fits my setup?", "What should I try in person?"],
  shop: ["What fits my sleep setup?", "How do I compare these options?", "Can I try these in the showroom?"],
  cart: ["What’s included in my setup?", "Will this base work with my mattress?", "What should I check before checkout?"],
  checkout: ["What’s included in my setup?", "What still needs to be confirmed?", "How do I finish checkout?"],
};

const REST_QUESTIONS = {
  back_flat: ["What should I notice lying flat?", "How can I tell if this feels supportive?", "Can I take more time?"],
  side_flat: ["What should I notice on my side?", "How should my shoulder and hip feel?", "Can I take more time?"],
  back_recalibration: ["Why try the mattress flat again?", "What should I compare with side sleeping?", "Can I take more time?"],
  zero_gravity: ["What does Zero Gravity do?", "What should I pay attention to?", "Can I skip motion?"],
  snore: ["Why try just the head raised?", "How does this compare with Zero Gravity?", "Can I skip motion?"],
  side_sleep: ["What should I notice on my side?", "How can I adjust for comfort?", "Can I skip this position?"],
  final_flat: ["Why return the bed to flat?", "How should I compare the positions I tried?", "What should I save?"],
};

const REST_TEST_CONTROL_ANSWERS = {
  "Can I skip motion?": "Yes. When it’s time to try the base, tap Skip motion. Use the remote to return the bed to flat, then tap I’m in position to keep trying the mattress.",
  "Can I skip this position?": "Yes. Tap Skip motion to go to the flat comparison. Use the remote to return to flat, then tap I’m in position.",
  "Can I take more time?": "During a timed position, tap More time to add 30 seconds. You can also pause the Rest Test and resume when you’re ready.",
};

export function journeyAskRestTestAnswer(question, motionAvailable) {
  if (!motionAvailable && (question === "Can I skip motion?" || question === "Can I skip this position?")) {
    return "This pod’s Rest Test is mattress-only. You can finish and save your preferences whenever you’re ready.";
  }
  return Object.hasOwn(REST_TEST_CONTROL_ANSWERS, question) ? REST_TEST_CONTROL_ANSWERS[question] : null;
}

export function journeyAskSurface(pathname) {
  if (/^\/pod\/pod-[1-6]\/?$/.test(pathname)) return "pod";
  if (/^\/checkout\//.test(pathname)) return "checkout";
  const surface = pathname.replace(/^\//, "").replace(/\/$/, "").replaceAll("-", "_");
  return Object.hasOwn(ROUTE_QUESTIONS, surface) ? surface : null;
}

function defaultJourneyAskPrompts({ surface, stageId, phase, motionAvailable, savedPod, journey }) {
  if (surface === "pod") {
    if (phase === "completed") {
      if (savedPod) {
        return ["What do my Rest Test preferences tell us?", "What should I compare next?", "Can I review the setup I preferred?"];
      }
      return ["What should I save about how this felt?", "Can I mark this bed as a favorite?", "How do I compare the beds I tried?"];
    }
    const step = phase === "ready" || phase === "ended_early" ? null : REST_QUESTIONS[stageId];
    if (step) {
      if (!motionAvailable && stageId === "final_flat") {
        return ["What should I notice in this last check?", "How can I compare this bed?", "What should I save?"];
      }
      return step;
    }
    return motionAvailable
      ? ["How does the Rest Test work?", "Which positions will I try?", "Can I skip motion?"]
      : ["How does the Rest Test work?", "What should I notice on this mattress?", "Can I take more time?"];
  }

  if (surface === "results" && /^pod-[1-6]$/.test(journey?.canonicalRecommendation?.topPodId || "")) {
    const number = journey.canonicalRecommendation.topPodId.slice(4);
    return [`Why did you pick SnoozePod ${number} first?`, "What should I pay attention to?", "Can I compare another pod?"];
  }
  return ROUTE_QUESTIONS[surface] || [];
}

export function journeyAskPrompts(input) {
  const { surface, stageId, phase, journey } = input;
  const defaults = defaultJourneyAskPrompts(input);
  const engagement = journey?.engagement;
  if (!Array.isArray(engagement?.prompts) || engagement.journeyId !== journey.journeyId || engagement.revision !== journey.revision || engagement.surface !== surface) return defaults;
  const relevant = engagement.prompts.filter(({ when }) => !when ||
    (when === "after_test" && phase === "completed") ||
    (when === "flat" && phase !== "completed" && ["back_flat", "side_flat", "back_recalibration"].includes(stageId)));
  return [...new Set([...relevant.map(({ question }) => question), ...defaults])].slice(0, 5);
}
