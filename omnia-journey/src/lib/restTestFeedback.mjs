const RATING_KEYS = Object.freeze(["comfort", "pressureRelief", "support"]);
const PREFERRED_POSITIONS = new Set(["flat", "zero_gravity", "snore", "side_sleep"]);

function clean(value) {
  return String(value == null ? "" : value).trim();
}

export function normalizeRestTestRatings(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return RATING_KEYS.reduce((ratings, key) => {
    const score = Number(value[key]);
    if (Number.isInteger(score) && score >= 1 && score <= 5) ratings[key] = score;
    return ratings;
  }, {});
}

export function buildRestTestFeedbackPayload({ state = {}, identity = {}, favorite = false } = {}) {
  const productHandle = clean(identity?.mattressId);
  if (!productHandle) return null;
  const ratings = normalizeRestTestRatings(state?.ratings);
  const preferredPosition = clean(state?.preferredPosition).toLowerCase();
  return {
    productHandle,
    podId: clean(identity?.podId) || null,
    ratings,
    observations: Array.isArray(state.observations) ? state.observations : [],
    preferredPosition: PREFERRED_POSITIONS.has(preferredPosition) ? preferredPosition : null,
    favorite: favorite === true,
    status: "completed",
    completedAt: clean(state?.completedAt) || new Date().toISOString(),
  };
}
