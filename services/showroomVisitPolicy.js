const VERIFIED_VISIT = Symbol("verified_showroom_visit");

const LEGACY_IDENTITY_ROUTES = new Set(["/identity/snooze-code", "/identity/check-in"]);
const ASK_ROUTES = new Set(["/ask", "/ask-snoozer", "/hud/ask"]);
const PUBLIC_REWARDS = new Set(["/rewards/offers", "/rewards/earn", "/rewards/redeem"]);
const PUBLIC_CART_ROUTES = /^\/shopify\/(?:createCart|cart(?:\/(?:get|addLines|updateLines|removeLines|clear))?)$/;
const CHECKOUT_MODES = new Set(["checkout-kiosk", "sleep-essentials-kiosk"]);

function classifyVisitRoute(method, path, { websiteAsk = false } = {}) {
  if (ASK_ROUTES.has(path) && method === "POST") return websiteAsk ? null : "ask";
  if (LEGACY_IDENTITY_ROUTES.has(path)) return "retired";
  if (PUBLIC_CART_ROUTES.test(path)) return "retired";
  if (path === "/assessment" && method === "POST") return "assessment_write";
  if (path.startsWith("/assessment/") || (method === "GET" && path.startsWith("/recommendations/"))) return "shopper_read";
  if (path.startsWith("/shopify/cart/owned/")) return "cart";
  if (path.startsWith("/rewards") && !path.startsWith("/rewards/internal/") && !PUBLIC_REWARDS.has(path)) return "rewards";
  return null;
}

function permitsVisitOperation(visit, operation, path) {
  if (!visit) return false;
  const mode = visit.device?.deviceMode;
  if (operation === "assessment_write") return mode === "welcome-kiosk";
  if (operation === "cart" && /\/(?:prepareCheckout|applyDiscount)$/.test(path)) return mode === "checkout-kiosk";
  if (operation === "cart") return CHECKOUT_MODES.has(mode);
  if (operation === "rewards" && path.startsWith("/rewards/redemptions")) return mode === "checkout-kiosk";
  return true;
}

function verifiedIdentity(visit) {
  if (!visit) return null;
  const shopperId = /^shopper#([0-9]{4}|[0-9]{6})$/.exec(visit.profileId)?.[1];
  if (!shopperId) return null;
  return { profileId: visit.profileId, shopperId, snoozeCode: shopperId, accessCode: shopperId,
    sessionId: visit.sessionId, threadId: visit.sessionId, identityType: "snooze_code",
    identitySource: "verified_showroom_visit", isTemporary: false };
}

module.exports = { VERIFIED_VISIT, classifyVisitRoute, permitsVisitOperation, verifiedIdentity };
