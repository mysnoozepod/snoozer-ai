const { createHash } = require("node:crypto");
const { assessRestTestEvidence } = require("./restTestEvidence");

const RATING_KEYS = ["comfort", "pressureRelief", "support"];

function restTestDecisionEvidence(test = {}) {
  const evidence = assessRestTestEvidence(test);
  return {
    ratings: evidence.ratings,
    strengths: RATING_KEYS.filter((key) => evidence.ratings[key] >= 4),
    concerns: RATING_KEYS.filter((key) => evidence.ratings[key] <= 2),
    observations: evidence.observations,
    conflictingComfort: evidence.conflict,
  };
}

function clarifiableRestTest(journey = {}, prior = null, mentionedPods = []) {
  const test = journey.restTestState;
  if (!test?.productHandle || !test.currentPod) return null;
  if (mentionedPods.length && !mentionedPods.includes(test.currentPod)) return null;
  if (!mentionedPods.length && journey.currentPod?.podId && journey.currentPod.podId !== test.currentPod) return null;
  const evidence = restTestDecisionEvidence(test);
  if (!evidence.conflictingComfort) return null;
  const testKey = createHash("sha256").update(JSON.stringify([
    journey.journeyId || null, test.currentPod, test.productHandle, test.completedAt || null,
    evidence.ratings, [...evidence.observations].sort(),
  ])).digest("hex").slice(0, 24);
  const previous = prior?.testKey === testKey ? prior : null;
  return {
    testKey,
    podId: test.currentPod,
    productHandle: test.productHandle,
    state: previous?.state || "unaddressed",
    ...(previous?.evidence ? { evidence: previous.evidence } : {}),
  };
}

function isSimpleRestTestNextStep(message = "") {
  const text = String(message).trim().replace(/[’‘]/g, "'");
  return /^(?:snoozer[\s,]+)?(?:what (?:should|can|do) i (?:try|do|test) next|what(?:'s| is) next|which (?:pod|mattress) should i try next|what happens next)(?: (?:in (?:my |the )?snooze session|based on (?:my |the )?(?:rest test|saved feedback)(?: i just saved)?))?[?!.]*$/i.test(text);
}

function validateRestTestClarification(target, proposal, message = "") {
  if (!target || !proposal) return null;
  const evidence = String(proposal.evidence || "").trim().replace(/\s+/g, " ");
  const turn = String(message).trim().replace(/\s+/g, " ");
  if (evidence.length > 180 || evidence.split(" ").length < 3 || /\?$/.test(evidence)
    || !turn.toLowerCase().includes(evidence.toLowerCase())) return null;
  if (proposal.state === "continue_without_clarifying" &&
      !/\b(?:move on|skip|leave (?:it|that)|rather (?:move on|compare)|keep comparing|don't want to (?:discuss|explain))\b/i.test(evidence.replace(/’/g, "'"))) return null;
  if (proposal.state !== "clarified" && proposal.state !== "continue_without_clarifying") return null;
  return { testKey: target.testKey, state: proposal.state, evidence };
}

function compareRecordedTests(tests, mentionedPods = []) {
  if (mentionedPods.length && mentionedPods.length !== 2) return null;
  const pair = mentionedPods.length === 2
    ? mentionedPods.map((podId) => tests.find((test) => test.podId === podId))
    : tests.slice(0, 2);
  if (pair.length !== 2 || pair.some((test) => !test?.completedAt)) return null;
  const [first, second] = pair;
  const assessments = pair.map(restTestDecisionEvidence);
  const tradeoffs = RATING_KEYS.flatMap((key) => {
    const scores = assessments.map((entry) => entry.ratings[key]);
    if (scores.some((score) => score == null) || scores[0] === scores[1]) return [];
    return [{ metric: key, higherRatedPodId: scores[0] > scores[1] ? first.podId : second.podId, scores }];
  });
  return {
    podIds: [first.podId, second.podId],
    sameMattress: first.productHandle === second.productHandle,
    setupDifferences: [
      ...(first.size !== second.size ? ["size"] : []),
      ...(first.baseHandle !== second.baseHandle ? ["base"] : []),
      ...(first.displayedIn?.firmnessLabels?.join("|") !== second.displayedIn?.firmnessLabels?.join("|") ? ["recorded_firmness"] : []),
    ],
    tradeoffs,
    conflictingPods: pair.filter((entry, i) => assessments[i].conflictingComfort).map((entry) => entry.podId),
  };
}

function shopperWantsTime(message = "") {
  const text = String(message).replace(/’/g, "'");
  const quoteOnly = /\b(?:(?:quote|price) only|(?:just|only) (?:give me |want |need |looking for )?(?:a |the |an itemized )?(?:quote|price)(?=\s*(?:for\b|[,!.?;]|$)))\b/i;
  return quoteOnly.test(text) ||
    /\b(?:not ready(?: yet)?(?=\s*(?:to (?:buy|order|decide|purchase)\b|[.!?;,]|$))|(?:still|just|only) (?:browsing|looking|comparing)|(?:do not|don't) add|no cart|(?:have not|haven't) decided(?: yet)?|need (?:more )?time to (?:think|decide)|(?:need|want) to think (?:it|this) over)\b/i.test(text);
}

module.exports = { clarifiableRestTest, compareRecordedTests, isSimpleRestTestNextStep, restTestDecisionEvidence, shopperWantsTime, validateRestTestClarification };
