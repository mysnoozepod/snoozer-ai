const crypto = require("crypto");
const { resolveAdaptiveSessionRecommendation } = require("./askSnoozerWorkingMemory");
const { assessRestTestEvidence } = require("./restTestEvidence");
const { resolveShowroomPodContext } = require("./showroomManifest");
const { productFor } = require("../shared/merchandising.mjs");
const { normalizeComfortChoice } = require("../shared/sessionGuidance.mjs");
const { buildAssistanceRequest } = require("./showroomEngagement");

const ACTIVE_JOURNEY_VERSION = "1.2.0";
const ACTIVE_JOURNEY_TTL_MINUTES = 240;
const VALID_SURFACES = new Set([
  "welcome", "what_to_expect", "assessment", "results", "pod", "rest_test", "ask_snoozer",
  "cart", "checkout", "sleep_essentials", "snoozepod", "unknown",
]);
const CLIENT_EVENT_TYPES = new Set([
  "journey_surface_changed", "rest_test_feedback", "product_selected",
  "product_rejected", "configuration_changed", "cart_linked", "checkout_handoff",
  "preference_retained", "desired_direction_changed", "product_save_changed",
  "human_assistance_requested",
]);
const TRUSTED_EVENT_TYPES = new Set([
  ...CLIENT_EVENT_TYPES, "assessment_completed", "ask_state_committed",
  "journey_completed",
]);
const PROTECTED_INPUT_KEYS = new Set([
  "price", "prices", "total", "subtotal", "amount", "variantId", "variantIds",
  "merchandiseId", "merchandiseIds", "availability", "compatible", "compatibility",
  "canonicalRecommendation", "activeQuote", "quote",
  "checkoutUrl",
]);
const REST_TEST_POSITIONS = new Set(["flat", "zero_gravity", "snore", "side_sleep"]);
const ASK_JOURNEY_FIELDS = [
  "sessionRecommendation", "rejectedProducts", "productFeedback", "retainedPreferences", "desiredDirection",
  "activeConfiguration", "selectedProduct", "activeQuote", "comparisonSet", "currentGoal", "journeyStage",
];

function clean(value) { return String(value == null ? "" : value).trim(); }
function isObject(value) { return value && typeof value === "object" && !Array.isArray(value); }
function iso(now = new Date()) { return (now instanceof Date ? now : new Date(now)).toISOString(); }
function normalizeHandle(value) { return clean(value).toLowerCase(); }
function unique(values = []) { return Array.from(new Set(values.map(clean).filter(Boolean))); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function hash(value) { return crypto.createHash("sha256").update(clean(value)).digest("hex"); }

function identitySeed(identity = {}) {
  return clean(identity.profileId || identity.shopperId || identity.snoozeCode || identity.accessCode || identity.sessionId);
}

function deriveActiveJourneyRecordId(identity = {}) {
  const seed = identitySeed(identity);
  if (!seed) {
    const error = new Error("Resolved shopper identity is required for an Active Journey.");
    error.code = "ACTIVE_JOURNEY_IDENTITY_REQUIRED";
    throw error;
  }
  return `active_journey_${hash(seed).slice(0, 24)}`;
}

function buildJourneyId(recordId, startedAt, rotationIndex = 0) {
  return `journey_${hash(`${recordId}|${startedAt}|${rotationIndex}`).slice(0, 20)}`;
}

function normalizeSurface(value) {
  const surface = clean(value).toLowerCase().replace(/[\s-]+/g, "_");
  return VALID_SURFACES.has(surface) ? surface : "unknown";
}

function activeRejectedHandles(journey = {}) {
  return new Set((Array.isArray(journey.rejectedProducts) ? journey.rejectedProducts : [])
    .filter((item) => item?.status !== "reconsidered")
    .map((item) => normalizeHandle(item?.handle))
    .filter(Boolean));
}

function readShopperSelection(journey = {}) {
  if (Object.hasOwn(journey, "selectedProduct")) return journey.selectedProduct || null;
  const config = journey.activeConfiguration;
  return config?.acceptanceStatus === "accepted" && config.productHandle
    ? { productHandle: config.productHandle, selectedAt: config.updatedAt || null, source: "showroom" } : null;
}

function recordSelection(journey, productHandle, timestamp, source) {
  journey.selectedProduct = { productHandle, selectedAt: timestamp, source };
  journey.rejectedProducts = (journey.rejectedProducts || []).filter((record) => record.handle !== productHandle);
}

function invalidateQuote(journey, timestamp, reason) {
  if (!journey.activeQuote || journey.activeQuote.status === "invalidated") return;
  journey.activeQuote = { ...journey.activeQuote, ok: false, cartReady: false, status: "invalidated", invalidationReason: reason, invalidatedAt: timestamp };
}

function makeActiveJourney({ recordId, identity = {}, canonicalRecommendation = null, surface = "unknown", now = new Date(), rotationIndex = 0 } = {}) {
  const timestamp = iso(now);
  const ttlMs = ACTIVE_JOURNEY_TTL_MINUTES * 60 * 1000;
  const safeSurface = normalizeSurface(surface);
  return {
    version: ACTIVE_JOURNEY_VERSION,
    revision: 0,
    journeyId: buildJourneyId(recordId, timestamp, rotationIndex),
    identityRef: hash(identitySeed(identity)).slice(0, 24),
    visitStatus: "active",
    rotationIndex,
    startedAt: timestamp,
    lastInteractionAt: timestamp,
    expiresAt: new Date(new Date(timestamp).getTime() + ttlMs).toISOString(),
    currentSurface: safeSurface,
    previousSurface: null,
    currentPod: null,
    journeyStage: safeSurface === "welcome" ? "welcome" : "exploring",
    currentGoal: null,
    canonicalRecommendation: clone(canonicalRecommendation),
    sessionRecommendation: null,
    rejectedProducts: [],
    productFeedback: {},
    savedProducts: {},
    retainedPreferences: {},
    desiredDirection: {},
    activeConfiguration: {},
    selectedProduct: null,
    activeQuote: null,
    comparisonSet: [],
    restTestState: {},
    podFeedback: {},
    cartReference: {},
    lastTransition: null,
    fieldRevisions: {},
  };
}

function hasExpired(journey, now = new Date()) {
  const expires = Date.parse(clean(journey?.expiresAt));
  return !Number.isFinite(expires) || expires <= new Date(now).getTime() || journey?.visitStatus === "expired";
}

function assertNoProtectedInput(payload = {}, trusted = false) {
  if (trusted) return;
  const stack = [payload];
  while (stack.length) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (const value of current) if (isObject(value) || Array.isArray(value)) stack.push(value);
      continue;
    }
    if (!isObject(current)) continue;
    for (const [key, value] of Object.entries(current)) {
      if (PROTECTED_INPUT_KEYS.has(key)) {
        const error = new Error(`Protected journey field is not accepted: ${key}`);
        error.code = "ACTIVE_JOURNEY_PROTECTED_FIELD";
        throw error;
      }
      if (isObject(value) || Array.isArray(value)) stack.push(value);
    }
  }
}

function validateHandle(handle, allowedProductHandles) {
  const normalized = normalizeHandle(handle);
  if (!normalized) return "";
  if (allowedProductHandles?.size && !allowedProductHandles.has(normalized)) {
    const error = new Error("That product is not eligible for this showroom journey.");
    error.code = "ACTIVE_JOURNEY_PRODUCT_INVALID";
    throw error;
  }
  return normalized;
}

function eventTouchedFields(event = {}) {
  const p = isObject(event.payload) ? event.payload : {};
  switch (event.type) {
    case "journey_surface_changed": return unique([
      "currentSurface", "journeyStage", normalizeSurface(p.surface) === "pod" && p.podId ? "currentPod" : "",
    ]);
    case "assessment_completed": return ["canonicalRecommendation", "journeyStage", "assessmentContext"];
    case "rest_test_feedback": return unique([
      `productFeedback.${normalizeHandle(p.productHandle) || "unknown"}`,
      p.motionPreference ? "retainedPreferences.motion" : "",
      "restTestState",
      /^(?:pod-)?[1-6]$/.test(clean(p.podId)) ? `podFeedback.pod-${clean(p.podId).at(-1)}` : "",
      "sessionRecommendation",
    ]);
    case "product_selected": return ["activeConfiguration", "selectedProduct", "rejectedProducts", "sessionRecommendation", "activeQuote", "journeyStage"];
    case "product_save_changed": return [`savedProducts.${normalizeHandle(p.productHandle)}`];
    case "product_rejected": return unique([
      "rejectedProducts", "selectedProduct", "activeConfiguration", "sessionRecommendation", "activeQuote",
    ]);
    case "configuration_changed": return unique([
      Object.prototype.hasOwnProperty.call(p, "productHandle") ? "activeConfiguration.productHandle" : "",
      Object.prototype.hasOwnProperty.call(p, "size") ? "activeConfiguration.size" : "",
      Object.prototype.hasOwnProperty.call(p, "baseDecision") ? "activeConfiguration.baseDecision" : "",
      Object.prototype.hasOwnProperty.call(p, "baseHandle") ? "activeConfiguration.baseHandle" : "",
      Object.prototype.hasOwnProperty.call(p, "motionConfiguration") ? "activeConfiguration.motionConfiguration" : "",
      Object.hasOwn(p, "comfortLeft") || Object.hasOwn(p, "productHandle") ? "activeConfiguration.comfortLeft" : "",
      Object.hasOwn(p, "comfortRight") || Object.hasOwn(p, "productHandle") ? "activeConfiguration.comfortRight" : "",
      Object.prototype.hasOwnProperty.call(p, "acceptanceStatus") ? "activeConfiguration.acceptanceStatus" : "",
      p.acceptanceStatus === "accepted" ? "selectedProduct" : "",
      p.acceptanceStatus === "accepted" ? "rejectedProducts" : "",
      ["productHandle", "size", "baseDecision", "baseHandle", "motionConfiguration", "comfortLeft", "comfortRight"].some((key) => Object.hasOwn(p, key)) ? "activeQuote" : "",
      "journeyStage",
    ]);
    case "preference_retained": return [`retainedPreferences.${clean(p.key) || "unknown"}`];
    case "desired_direction_changed": return [`desiredDirection.${clean(p.key) || "unknown"}`];
    case "cart_linked": return ["cartReference", "journeyStage"];
    case "checkout_handoff": return ["cartReference", "journeyStage"];
    case "human_assistance_requested": return ["assistanceRequest"];
    case "ask_state_committed": return Object.keys(p).filter((key) => ASK_JOURNEY_FIELDS.includes(key));
    case "journey_completed": return ["visitStatus", "journeyStage"];
    default: return [];
  }
}

function assertEvent(event = {}, { trusted = false } = {}) {
  const type = clean(event.type);
  const allowed = trusted ? TRUSTED_EVENT_TYPES : CLIENT_EVENT_TYPES;
  if (!allowed.has(type)) {
    const error = new Error("Unsupported Active Journey event.");
    error.code = "ACTIVE_JOURNEY_EVENT_INVALID";
    throw error;
  }
  assertNoProtectedInput(event.payload, trusted);
  return { type, payload: isObject(event.payload) ? event.payload : {}, eventId: clean(event.eventId) || null };
}

function applyEvent(current, rawEvent, { expectedRevision, trusted = false, allowedProductHandles = new Set(), manifest, now = new Date() } = {}) {
  const event = assertEvent(rawEvent, { trusted });
  const before = clone(current);
  const revisionBefore = Number(current.revision || 0);
  const expected = Number.isFinite(Number(expectedRevision)) ? Number(expectedRevision) : revisionBefore;
  const touchedFields = eventTouchedFields(event);
  if (expected > revisionBefore) {
    const error = new Error("Journey revision is ahead of the stored state.");
    error.code = "ACTIVE_JOURNEY_REVISION_INVALID";
    error.currentJourney = clone(current);
    throw error;
  }
  const conflictingFields = expected < revisionBefore
    ? touchedFields.filter((field) => Object.entries(current.fieldRevisions || {}).some(([changed, revision]) =>
      Number(revision) > expected && (field === changed || changed.startsWith(field + ".") || field.startsWith(changed + "."))))
    : [];
  if (conflictingFields.length) {
    const error = new Error("The journey changed on another surface. Re-read before changing the same decision.");
    error.code = "ACTIVE_JOURNEY_CONFLICT";
    error.conflictingFields = conflictingFields;
    error.currentJourney = clone(current);
    throw error;
  }

  const next = clone(current);
  next.version = ACTIVE_JOURNEY_VERSION;
  const p = event.payload;
  const timestamp = iso(now);
  const handle = validateHandle(p.productHandle, allowedProductHandles);
  if (["rest_test_feedback", "product_selected", "product_rejected", "product_save_changed"].includes(event.type) && !handle) {
    const error = new Error("A valid product is required for this journey update.");
    error.code = "ACTIVE_JOURNEY_PRODUCT_REQUIRED";
    throw error;
  }

  if (event.type === "journey_surface_changed") {
    const surface = normalizeSurface(p.surface);
    if (surface === "pod" && p.podId) {
      const pod = resolveShowroomPodContext(p.podId, manifest);
      if (!pod) throw Object.assign(new Error("This SnoozePod is not in the showroom manifest."), { code: "ACTIVE_JOURNEY_POD_INVALID" });
      next.currentPod = pod;
    }
    if (surface !== next.currentSurface) next.previousSurface = next.currentSurface;
    next.currentSurface = surface;
    next.journeyStage = clean(p.stage) || surface;
  } else if (event.type === "assessment_completed") {
    next.canonicalRecommendation = clone(p.canonicalRecommendation || next.canonicalRecommendation);
    next.assessmentContext = clone(p.assessmentContext || {});
    next.journeyStage = "results_ready";
  } else if (event.type === "rest_test_feedback") {
    const preferredPosition = clean(p.preferredPosition).toLowerCase();
    const testedPod = p.podId ? resolveShowroomPodContext(p.podId, manifest) : null;
    if (p.podId && (!testedPod || testedPod.displayMattressHandle !== handle)) {
      throw Object.assign(new Error("The feedback product must match the approved physical display."), { code: "ACTIVE_JOURNEY_POD_INVALID" });
    }
    const previousPodTest = testedPod ? next.podFeedback?.[testedPod.podId] : null;
    const existing = previousPodTest?.productHandle === handle ? previousPodTest
      : isObject(next.productFeedback[handle]) ? next.productFeedback[handle] : {};
    const completedAt = clean(p.completedAt) || null;
    const sameTest = completedAt && completedAt === existing.completedAt && (testedPod?.podId || null) === existing.podId;
    const suppliedObservations = Array.isArray(p.observations) ? p.observations : [p.observation];
    const { ratings, observations } = assessRestTestEvidence({
      ratings: { ...(sameTest ? existing.ratings : {}), ...(isObject(p.ratings) ? p.ratings : {}) },
      observations: [...(sameTest && Array.isArray(existing.observations) ? existing.observations : []), ...suppliedObservations],
    });
    const feedback = {
      observations,
      ratings,
      preferredPosition: REST_TEST_POSITIONS.has(preferredPosition) ? preferredPosition : (sameTest ? existing.preferredPosition : null),
      favorite: p.favorite === true || existing.favorite === true || next.productFeedback[handle]?.favorite === true,
      podId: testedPod?.podId || null,
      ...(testedPod?.mattressProductGid ? {
        productGid: testedPod.mattressProductGid,
        variantGid: testedPod.mattressVariantGid,
        displayedSize: testedPod.displayedSize,
      } : {}),
      completedAt,
    };
    next.productFeedback[handle] = {
      ...existing,
      ...feedback,
      updatedAt: timestamp,
      source: "rest_test",
    };
    if (testedPod?.podId) {
      next.podFeedback = { ...next.podFeedback, [testedPod.podId]: { ...feedback, productHandle: handle } };
    }
    if (p.motionPreference) next.retainedPreferences.motion = { value: clean(p.motionPreference), updatedAt: timestamp, source: "rest_test" };
    next.restTestState = {
      ...feedback,
      currentPod: feedback.podId,
      productHandle: handle,
      status: clean(p.status) || "observed",
    };
  } else if (event.type === "product_save_changed") {
    if (typeof p.saved !== "boolean" || !productFor(handle)) {
      throw Object.assign(new Error("Choose a valid product and saved state."), { code: "ACTIVE_JOURNEY_SAVED_PRODUCT_INVALID" });
    }
    next.savedProducts = { ...next.savedProducts, [handle]: p.saved };
  } else if (event.type === "product_selected") {
    const changed = next.activeConfiguration?.productHandle !== handle;
    next.activeConfiguration = { ...next.activeConfiguration, ...(changed ? {
      comfortLeft: null, comfortRight: null, baseHandle: null, motionConfiguration: null, baseDecision: null,
    } : {}),
      productHandle: handle, acceptanceStatus: clean(p.acceptanceStatus) || "considering", updatedAt: timestamp };
    recordSelection(next, handle, timestamp, "showroom");
    if (changed) invalidateQuote(next, timestamp, "configuration_changed");
    next.sessionRecommendation = { productHandle: handle, source: "shopper_selection", updatedAt: timestamp };
    next.journeyStage = "product_selected";
  } else if (event.type === "product_rejected") {
    next.rejectedProducts = (next.rejectedProducts || []).filter((item) => normalizeHandle(item.handle) !== handle).concat({
      handle, reason: clean(p.reason) || "did_not_like", status: "rejected", rejectedAt: timestamp, source: "shopper_decision",
    });
    if (readShopperSelection(current)?.productHandle === handle) next.selectedProduct = null;
    if (normalizeHandle(next.activeConfiguration?.productHandle) === handle) next.activeConfiguration = { ...next.activeConfiguration, productHandle: null, comfortLeft: null, comfortRight: null, acceptanceStatus: "invalidated", invalidationReason: "product_rejected" };
    if (normalizeHandle(next.sessionRecommendation?.productHandle) === handle) next.sessionRecommendation = null;
    if (normalizeHandle(next.activeQuote?.productHandle) === handle || (next.activeQuote?.items || []).some((item) => normalizeHandle(item.handle) === handle)) invalidateQuote(next, timestamp, "product_rejected");
  } else if (event.type === "configuration_changed") {
    const config = { ...next.activeConfiguration };
    const changedProduct = Object.hasOwn(p, "productHandle") && config.productHandle !== handle;
    if (changedProduct) {
      config.comfortLeft = null;
      config.comfortRight = null;
    }
    if (Object.prototype.hasOwnProperty.call(p, "productHandle")) config.productHandle = handle || null;
    for (const key of ["comfortLeft", "comfortRight"]) {
      if (!Object.hasOwn(p, key)) continue;
      const choice = normalizeComfortChoice(p[key]);
      if (p[key] != null && (!choice || !productFor(config.productHandle)?.merchandising.dualComfortCapable)) {
        throw Object.assign(new Error("Choose a supported firmness for a Dual Comfort mattress."), { code: "ACTIVE_JOURNEY_COMFORT_INVALID" });
      }
      config[key] = choice;
    }
    for (const key of ["size", "baseDecision", "motionConfiguration", "acceptanceStatus"]) {
      if (Object.prototype.hasOwnProperty.call(p, key)) config[key] = clean(p[key]) || null;
    }
    if (Object.prototype.hasOwnProperty.call(p, "baseHandle")) config.baseHandle = validateHandle(p.baseHandle, allowedProductHandles) || null;
    config.updatedAt = timestamp;
    next.activeConfiguration = config;
    if (p.acceptanceStatus === "accepted" && config.productHandle) recordSelection(next, config.productHandle, timestamp, "showroom");
    if (
      next.activeQuote &&
      ["productHandle", "size", "baseDecision", "baseHandle", "motionConfiguration", "comfortLeft", "comfortRight"]
        .some((key) => current.activeConfiguration?.[key] !== config[key])
    ) {
      next.activeQuote = { ...next.activeQuote, status: "invalidated", cartReady: false, invalidationReason: "configuration_changed", invalidatedAt: timestamp };
    }
    next.journeyStage = config.acceptanceStatus === "accepted" ? "configuration_accepted" : "configuring";
  } else if (event.type === "preference_retained") {
    const key = clean(p.key);
    if (!key) throw Object.assign(new Error("A preference key is required."), { code: "ACTIVE_JOURNEY_PREFERENCE_INVALID" });
    next.retainedPreferences[key] = { value: clean(p.value), updatedAt: timestamp, source: clean(p.source) || next.currentSurface };
  } else if (event.type === "desired_direction_changed") {
    const key = clean(p.key);
    if (!key) throw Object.assign(new Error("A desired direction key is required."), { code: "ACTIVE_JOURNEY_DIRECTION_INVALID" });
    next.desiredDirection[key] = clean(p.value);
  } else if (event.type === "cart_linked" || event.type === "checkout_handoff") {
    const cartId = clean(p.cartId);
    if (cartId && !/^gid:\/\/shopify\/Cart\//.test(cartId)) {
      const error = new Error("A valid cart reference is required.");
      error.code = "ACTIVE_JOURNEY_CART_INVALID";
      throw error;
    }
    next.cartReference = { cartId: cartId || next.cartReference?.cartId || null, checkoutUrl: trusted ? clean(p.checkoutUrl) || next.cartReference?.checkoutUrl || null : next.cartReference?.checkoutUrl || null, linkedAt: timestamp };
    next.journeyStage = event.type === "checkout_handoff" ? "checkout_handoff" : "cart";
  } else if (event.type === "ask_state_committed") {
    for (const key of ASK_JOURNEY_FIELDS.filter((field) => field !== "journeyStage")) {
      if (Object.prototype.hasOwnProperty.call(p, key)) next[key] = clone(p[key]);
    }
    if (isObject(p.activeConfiguration) && isObject(next.activeConfiguration)) {
      const sameProduct = current.activeConfiguration?.productHandle === next.activeConfiguration.productHandle;
      for (const key of ["comfortLeft", "comfortRight"]) {
        if (sameProduct && Object.hasOwn(current.activeConfiguration || {}, key)) next.activeConfiguration[key] = current.activeConfiguration[key];
        else delete next.activeConfiguration[key];
      }
    }
    next.journeyStage = clean(p.journeyStage) || next.journeyStage;
  } else if (event.type === "human_assistance_requested") {
    next.assistanceRequest = buildAssistanceRequest(next, p, timestamp);
  } else if (event.type === "journey_completed") {
    next.visitStatus = "completed";
    next.journeyStage = "completed";
  }

  const scoredFeedback = event.type === "rest_test_feedback" && !assessRestTestEvidence(next.restTestState).conflict;
  if (scoredFeedback || event.type === "product_rejected") {
    const adaptive = resolveAdaptiveSessionRecommendation({
      canonicalRecommendation: next.canonicalRecommendation,
      rejectedProducts: next.rejectedProducts,
      productFeedback: next.productFeedback,
      retainedPreferences: next.retainedPreferences,
      desiredDirection: next.desiredDirection,
      activeSize: next.activeConfiguration?.size,
      activeMotionKey: next.activeConfiguration?.motionConfiguration,
    });
    if (event.type === "product_rejected" || !["shopper_selection", "shopper_reconsideration"].includes(next.sessionRecommendation?.source)) {
      next.sessionRecommendation = adaptive.sessionRecommendation;
    }
  }

  const rejected = activeRejectedHandles(next);
  if (rejected.has(normalizeHandle(next.sessionRecommendation?.productHandle))) next.sessionRecommendation = null;
  const revisionAfter = revisionBefore + 1;
  next.revision = revisionAfter;
  next.lastInteractionAt = timestamp;
  next.expiresAt = new Date(new Date(timestamp).getTime() + ACTIVE_JOURNEY_TTL_MINUTES * 60 * 1000).toISOString();
  next.fieldRevisions = { ...(next.fieldRevisions || {}) };
  for (const field of touchedFields) next.fieldRevisions[field] = revisionAfter;
  next.lastTransition = {
    eventType: event.type, eventId: event.eventId, surface: normalizeSurface(p.surface || next.currentSurface),
    touchedFields, revisionBefore, revisionAfter, timestamp,
  };
  return { journey: next, stateBefore: before, stateAfter: clone(next), stateDelta: touchedFields, revisionBefore, revisionAfter, mergedFromStaleRevision: expected < revisionBefore };
}

function hydrateAskContextFromActiveJourney(context = {}, journey = {}) {
  const next = { ...context, activeJourney: clone(journey) };
  if (isObject(next.snoozerConversationState)) {
    next.snoozerConversationState = {
      ...next.snoozerConversationState,
      rejectedProductHandles: Array.from(activeRejectedHandles(journey)),
    };
  }
  if (isObject(journey.canonicalRecommendation)) {
    next.canonicalRecommendation = clone(journey.canonicalRecommendation);
  }
  const memory = isObject(next.askSnoozerWorkingMemory) ? { ...next.askSnoozerWorkingMemory } : {};
  const previous = isObject(memory.activeDeal) ? memory.activeDeal : {};
  memory.activeDeal = {
    ...previous,
    canonicalRecommendation: clone(journey.canonicalRecommendation) || previous.canonicalRecommendation,
    sessionRecommendation: clone(journey.sessionRecommendation),
    rejectedProducts: clone(journey.rejectedProducts) || [],
    productFeedback: clone(journey.productFeedback) || {},
    retainedPreferences: clone(journey.retainedPreferences) || {},
    desiredDirection: clone(journey.desiredDirection) || {},
    activeConfiguration: clone(journey.activeConfiguration) || {},
    activeQuote: clone(journey.activeQuote),
    comparisonProductHandles: clone(journey.comparisonSet) || [],
    goal: journey.currentGoal || previous.goal || null,
    stage: journey.journeyStage || previous.stage || "exploring",
    activeProductHandle: journey.activeConfiguration?.productHandle || journey.sessionRecommendation?.productHandle || null,
    activeSize: journey.activeConfiguration?.size || previous.activeSize || null,
    baseDecision: journey.activeConfiguration?.baseDecision || previous.baseDecision || null,
    activeBaseHandle: journey.activeConfiguration?.baseHandle || previous.activeBaseHandle || null,
    activeMotionKey: journey.activeConfiguration?.motionConfiguration || previous.activeMotionKey || null,
  };
  next.askSnoozerWorkingMemory = memory;
  return next;
}

function buildAskJourneyPayload(context = {}, { validatedTurn, message = "" } = {}) {
  const deal = context?.askSnoozerWorkingMemory?.activeDeal || {};
  const journey = context.activeJourney;
  if (journey) {
    const updated = {
      sessionRecommendation: deal.sessionRecommendation || null,
      rejectedProducts: deal.rejectedProducts || [],
      retainedPreferences: deal.retainedPreferences || {},
      desiredDirection: deal.desiredDirection || {},
      comparisonSet: deal.comparisonProductHandles || [],
      currentGoal: deal.goal || null,
    };
    const decisions = validatedTurn?.decisions || [];
    const accepted = decisions.findLast(({ status, productHandle, evidence }) => status === "accepted" &&
      productFor(productHandle)?.category === "mattress" &&
      /\b(?:i|we)\s*(?:(?:will|'ll)\s+(?:take|buy|order|go with)|(?:want to|would like to)\s+(?:buy|order|choose)|(?:choose|pick|select|decided on))\b/i.test(clean(evidence).replace(/[’‘]/g, "'")));
    const currentSelection = readShopperSelection(journey);
    const configuration = { ...(journey.activeConfiguration || {}) };
    const choiceRejected = decisions.some(({ status, productHandle }) => status === "rejected" &&
      productHandle && productHandle === currentSelection?.productHandle);
    if (choiceRejected) {
      updated.selectedProduct = null;
      if (configuration.productHandle === currentSelection.productHandle) {
        Object.assign(configuration, { productHandle: null, acceptanceStatus: "invalidated", comfortLeft: null, comfortRight: null });
      }
    }
    if (accepted) {
      if (accepted.productHandle !== configuration.productHandle) {
        Object.assign(configuration, { comfortLeft: null, comfortRight: null, baseHandle: null, motionConfiguration: null, baseDecision: null });
      }
      Object.assign(configuration, { productHandle: accepted.productHandle, acceptanceStatus: "accepted" });
      if (currentSelection?.productHandle !== accepted.productHandle) {
        updated.selectedProduct = { productHandle: accepted.productHandle, source: "ask_snoozer", selectedAt: iso() };
      }
      updated.rejectedProducts = updated.rejectedProducts.filter(({ handle }) => handle !== accepted.productHandle);
      updated.journeyStage = "product_selected";
    }
    const size = validatedTurn?.preferences?.findLast((entry) => entry.key === "size" && entry.subject === "shopper");
    if (size && configuration.productHandle) {
      if (size.operation === "remove") delete configuration.size;
      else configuration.size = clean(size.value) || configuration.size;
    }
    // A request to price a mattress by itself is a quote scope. A direct choice changes the visit.
    const mattressOnly = validatedTurn && /^(?:(?:i|we) (?:only want|want only|want just|prefer) (?:the )?mattress|mattress[- ]only|skip (?:the )?(?:motion )?base)[. !]*$/i.test(clean(message));
    if (mattressOnly && configuration.productHandle) {
      Object.assign(configuration, { baseDecision: "mattress_only", baseHandle: null, motionConfiguration: "none" });
    }
    if (!isAskJourneyPayloadEquivalent(journey, { activeConfiguration: configuration })) {
      updated.activeConfiguration = { ...configuration, updatedAt: iso() };
      const next = { activeQuote: journey.activeQuote };
      invalidateQuote(next, iso(), choiceRejected ? "product_rejected" : "configuration_changed");
      updated.activeQuote = next.activeQuote || null;
    } else if (validatedTurn?.quote?.ok && validatedTurn.quote.cartReady) {
      updated.activeQuote = validatedTurn.quote;
    }
    return Object.fromEntries(Object.entries(updated).filter(([key, value]) =>
      !isAskJourneyPayloadEquivalent(journey, { [key]: value })));
  }
  const activeConfiguration = {
    ...(isObject(deal.activeConfiguration) ? deal.activeConfiguration : {}),
  };
  if (deal.activeProductHandle) activeConfiguration.productHandle = deal.activeProductHandle;
  if (deal.activeSize) activeConfiguration.size = deal.activeSize;
  if (deal.baseDecision) activeConfiguration.baseDecision = deal.baseDecision;
  if (Object.prototype.hasOwnProperty.call(deal, "activeBaseHandle")) {
    activeConfiguration.baseHandle = deal.activeBaseHandle;
  }
  if (deal.activeMotionKey) activeConfiguration.motionConfiguration = deal.activeMotionKey;
  delete activeConfiguration.motionKey;
  return {
    sessionRecommendation: deal.sessionRecommendation || null,
    rejectedProducts: deal.rejectedProducts || [],
    productFeedback: deal.productFeedback || {},
    retainedPreferences: deal.retainedPreferences || {},
    desiredDirection: deal.desiredDirection || {},
    activeConfiguration,
    activeQuote: deal.activeQuote || null,
    comparisonSet: deal.comparisonProductHandles || [],
    currentGoal: deal.goal || null,
    journeyStage: deal.stage || "exploring",
    surface: "ask_snoozer",
  };
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

function isAskJourneyPayloadEquivalent(journey = {}, payload = {}) {
  const current = {
    sessionRecommendation: journey.sessionRecommendation || null,
    rejectedProducts: journey.rejectedProducts || [],
    productFeedback: journey.productFeedback || {},
    retainedPreferences: journey.retainedPreferences || {},
    desiredDirection: journey.desiredDirection || {},
    activeConfiguration: journey.activeConfiguration || {},
    selectedProduct: readShopperSelection(journey),
    activeQuote: journey.activeQuote || null,
    comparisonSet: journey.comparisonSet || [],
    currentGoal: journey.currentGoal || null,
    journeyStage: journey.journeyStage || "exploring",
    surface: "ask_snoozer",
  };
  return Object.entries(payload).every(([key, value]) =>
    JSON.stringify(stableValue(current[key])) === JSON.stringify(stableValue(value)));
}

function createActiveJourneyService({ load, save, clock = () => new Date() } = {}) {
  if (typeof load !== "function" || typeof save !== "function") {
    throw new Error("Active Journey persistence callbacks are required.");
  }

  async function persist(recordId, journey, expectedStoredRevision, expectedJourneyId) {
    const started = Date.now();
    await save({ recordId, journey, expectedStoredRevision, expectedJourneyId });
    return Date.now() - started;
  }

  async function resolve({ identity, canonicalRecommendation = null, surface = "unknown", forceNew = false, expectedVisitId } = {}) {
    const recordId = deriveActiveJourneyRecordId(identity);
    const readStarted = Date.now();
    let stored = await load(recordId);
    const readMs = Date.now() - readStarted;
    let journey = stored?.activeJourney || stored?.context?.activeJourney || null;
    if (expectedVisitId && (journey?.journeyId !== expectedVisitId || journey.visitStatus !== "active" || hasExpired(journey, clock()))) {
      throw Object.assign(new Error("This update belongs to a previous Snooze Session."), { code: "ACTIVE_JOURNEY_VISIT_CHANGED" });
    }
    const hadJourney = Boolean(journey);
    let writeMs = 0;
    const mustRotate = Boolean(journey && (forceNew || hasExpired(journey, clock()) || journey.visitStatus === "completed"));
    if (!journey || mustRotate) {
      const next = makeActiveJourney({
        recordId, identity, canonicalRecommendation, surface, now: clock(),
        rotationIndex: Number(journey?.rotationIndex || 0) + (mustRotate ? 1 : 0),
      });
      try {
        writeMs = await persist(recordId, next, journey ? Number(journey.revision || 0) : null, journey?.journeyId);
        journey = next;
      } catch (error) {
        if (error?.name !== "ConditionalCheckFailedException" && error?.code !== "ConditionalCheckFailedException") throw error;
        stored = await load(recordId);
        journey = stored?.activeJourney || stored?.context?.activeJourney || null;
        if (!journey) throw error;
      }
    } else if (!journey.canonicalRecommendation && canonicalRecommendation) {
      const result = applyEvent(journey, {
        type: "assessment_completed",
        payload: { canonicalRecommendation, assessmentContext: {}, surface: normalizeSurface(surface) },
      }, { expectedRevision: journey.revision, trusted: true, now: clock() });
      writeMs = await persist(recordId, result.journey, journey.revision, journey.journeyId);
      journey = result.journey;
    }
    return {
      recordId,
      journey,
      readMs,
      writeMs,
      created: !hadJourney,
      resumed: hadJourney && !mustRotate,
      rotated: mustRotate,
    };
  }

  async function transition({ recordId, journey, event, expectedRevision, trusted = false, allowedProductHandles = new Set(), manifest } = {}) {
    let current = journey;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (current.journeyId !== journey.journeyId || current.visitStatus !== "active" || hasExpired(current, clock())) {
        throw Object.assign(new Error("This update belongs to a previous Snooze Session."), { code: "ACTIVE_JOURNEY_VISIT_CHANGED" });
      }
      const result = applyEvent(current, event, { expectedRevision, trusted, allowedProductHandles, manifest, now: clock() });
      try {
        const writeMs = await persist(recordId, result.journey, Number(current.revision || 0), current.journeyId);
        return { ...result, recordId, writeMs };
      } catch (error) {
        if ((error?.name !== "ConditionalCheckFailedException" && error?.code !== "ConditionalCheckFailedException") || attempt > 0) throw error;
        const reread = await load(recordId);
        current = reread?.activeJourney || reread?.context?.activeJourney || null;
        if (!current) throw error;
      }
    }
    throw new Error("Active Journey transition could not be saved.");
  }

  async function assertCurrentVisit(recordId, journey) {
    const row = await load(recordId);
    const current = row?.activeJourney || row?.context?.activeJourney;
    if (!current || current.journeyId !== journey.journeyId || current.visitStatus !== "active" || hasExpired(current, clock())) {
      throw Object.assign(new Error("This update belongs to a previous Snooze Session."), { code: "ACTIVE_JOURNEY_VISIT_CHANGED" });
    }
    return current;
  }

  return { resolve, transition, assertCurrentVisit };
}

module.exports = {
  ACTIVE_JOURNEY_TTL_MINUTES,
  ACTIVE_JOURNEY_VERSION,
  CLIENT_EVENT_TYPES,
  applyEvent,
  buildAskJourneyPayload,
  createActiveJourneyService,
  deriveActiveJourneyRecordId,
  hasExpired,
  hydrateAskContextFromActiveJourney,
  isAskJourneyPayloadEquivalent,
  makeActiveJourney,
  normalizeSurface,
  readShopperSelection,
};
