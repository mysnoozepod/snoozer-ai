const REST_TEST_OBSERVATIONS = new Set([
  "liked_mattress", "uncomfortable", "pressure_relief_positive", "support_positive",
  "too_firm", "too_soft", "disliked",
]);
const NEGATIVE_FEEL_OBSERVATIONS = new Set(["uncomfortable", "too_firm", "too_soft", "disliked"]);

function normalizeFeedbackObservation(value) {
  const tag = typeof value === "string" ? value.trim().toLowerCase() : "";
  return tag === "liked_feel" ? "liked_mattress" : tag;
}

function normalizeRestTestObservations(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map(normalizeFeedbackObservation)
    .filter((tag) => REST_TEST_OBSERVATIONS.has(tag)))];
}

function normalizeRestTestRatings(value) {
  return ["comfort", "pressureRelief", "support"].reduce((result, key) => {
    const score = Number(value?.[key]);
    if (Number.isInteger(score) && score >= 1 && score <= 5) result[key] = score;
    return result;
  }, {});
}

function assessRestTestEvidence(feedback = {}) {
  const ratings = normalizeRestTestRatings(feedback?.ratings);
  const observations = normalizeRestTestObservations(feedback?.observations);
  const liked = observations.includes("liked_mattress");
  const discomfort = observations.some((tag) => NEGATIVE_FEEL_OBSERVATIONS.has(tag));
  const lowComfort = ratings.comfort <= 2;
  const lowPressureRelief = ratings.pressureRelief <= 2;
  const lowSupport = ratings.support <= 2;
  const conflict = ((ratings.comfort >= 4 || liked) && discomfort) || (lowComfort && liked);
  return {
    ratings, observations, conflict, lowComfort, lowPressureRelief, lowSupport, discomfort,
    positive: !conflict && !discomfort && !lowComfort && !lowPressureRelief && !lowSupport &&
      (ratings.comfort >= 4 || liked),
  };
}

module.exports = { assessRestTestEvidence, normalizeFeedbackObservation, normalizeRestTestObservations };
