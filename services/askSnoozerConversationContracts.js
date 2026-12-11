const { loadShowroomManifest, resolveShowroomPodContext } = require("./showroomManifest");
const { MOTION_PREFERENCES, WEBSITE_ASSESSMENT_KEYS } = require("./askSnoozerWebsiteAssessment");

const CONVERSATION_CONTRACT_VERSION = "conversation-core.v1.1";
const HUD_STATES = ["idle", "listening", "thinking", "speaking", "celebrate", "warning"];
const HUD_PRIORITIES = ["low", "normal", "high"];
const ACTION_TYPES = ["navigate", "start_assessment", "open_builder", "request_human", "view_recommendation", "add_to_cart"];
const PREFERENCE_KEYS = [
  "sleep_position", "temperature", "pressure_area", "firmness", "partner_sleep_position",
  "partner_firmness", "size", "budget", "product_exclusion",
  ...WEBSITE_ASSESSMENT_KEYS,
];
const DECISION_STATUSES = ["candidate", "recommended", "considering", "accepted", "rejected", "quoted", "cart_proposed", "cart_confirmed"];
const MONETARY_SEMANTICS = [
  "verified_product_price",
  "verified_starting_at_price",
  "verified_exact_variant_price",
  "verified_bundle_subtotal",
  "shopper_budget",
  "hypothetical_spending_example",
  "suggested_budget_threshold",
  "unverified_product_price",
];

function clean(value) {
  return String(value == null ? "" : value).trim();
}

function sanitizeShopperText(value) {
  return clean(value)
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function unique(values = []) {
  return [...new Set(values.map((value) => clean(value).toLowerCase()).filter(Boolean))];
}

function nullableString(description) {
  return { type: ["string", "null"], description };
}

const snoozerConversationResponseSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    reply: { type: "string" },
    speech: { type: "string" },
    captions: { type: "string" },
    state: { type: "string", enum: HUD_STATES },
    priority: { type: "string", enum: HUD_PRIORITIES },
    ttlMs: { type: "integer", minimum: 1000, maximum: 30000 },
    responseMode: { type: "string", enum: ["answer", "clarification", "safe_fallback", "medical_boundary"] },
    restTestClarification: { anyOf: [
      { type: "null" },
      { type: "object", additionalProperties: false, properties: {
        state: { type: "string", enum: ["clarified", "continue_without_clarifying"] },
        evidence: { type: "string" },
      }, required: ["state", "evidence"] },
    ] },
    productHandles: { type: "array", maxItems: 6, items: { type: "string" } },
    chips: {
      type: "array",
      maxItems: 6,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          label: { type: "string" },
          value: { type: "string" },
          type: { type: "string", enum: ["prompt", "route", "action"] },
          target: nullableString("Optional route target."),
        },
        required: ["label", "value", "type", "target"],
      },
    },
    actionProposals: {
      type: "array",
      maxItems: 4,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          type: { type: "string", enum: ACTION_TYPES },
          label: { type: "string" },
          target: nullableString("Optional navigation target."),
          productHandles: { type: "array", maxItems: 4, items: { type: "string" } },
          size: nullableString("Requested setup size."),
          baseHandle: nullableString("Approved base handle."),
          motionKey: nullableString("Approved motion key."),
          scope: { type: "string", enum: ["none", "product", "bundle"] },
        },
        required: ["type", "label", "target", "productHandles", "size", "baseHandle", "motionKey", "scope"],
      },
    },
    preferences: {
      type: "array",
      maxItems: 16,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          key: { type: "string", enum: PREFERENCE_KEYS },
          value: { type: "string" },
          subject: { type: "string", enum: ["shopper", "partner", "household"] },
          operation: { type: "string", enum: ["set", "correct", "remove"] },
          evidence: { type: "string" },
        },
        required: ["key", "value", "subject", "operation", "evidence"],
      },
    },
    references: {
      type: "object",
      additionalProperties: false,
      properties: {
        presentedProductHandles: { type: "array", maxItems: 6, items: { type: "string" } },
        comparisonProductHandles: { type: "array", maxItems: 2, items: { type: "string" } },
        lastDiscussedProductHandle: nullableString("Last discussed product handle."),
        lastDiscussedBaseHandle: nullableString("Last discussed base handle."),
      },
      required: ["presentedProductHandles", "comparisonProductHandles", "lastDiscussedProductHandle", "lastDiscussedBaseHandle"],
    },
    decisions: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          status: { type: "string", enum: DECISION_STATUSES },
          productHandle: nullableString("Related product handle."),
          configurationKey: nullableString("Related grounded configuration key."),
          evidence: { type: "string" },
        },
        required: ["status", "productHandle", "configurationKey", "evidence"],
      },
    },
    claims: {
      type: "array",
      maxItems: 16,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          kind: { type: "string", enum: ["product", "showroom_display", "commerce", "compatibility", "policy", "rewards", "cart", "general_guidance"] },
          value: { type: "string" },
          sourceTool: nullableString("Tool that supplied the claim."),
          sourceKey: nullableString("Source handle, key, or identifier."),
        },
        required: ["kind", "value", "sourceTool", "sourceKey"],
      },
    },
    monetaryClaims: {
      type: "array",
      maxItems: 16,
      description: "Provenance for every dollar amount stated in the shopper-facing reply.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          semantic: { type: "string", enum: MONETARY_SEMANTICS },
          amount: { type: "number", minimum: 0 },
          currencyCode: { type: "string" },
          productHandle: nullableString("Related approved product handle, or null for a budget amount."),
          sourceTool: nullableString("Authoritative tool for verified commerce, otherwise null."),
          sourceKey: nullableString("Authoritative source handle or quote identifier, otherwise null."),
          shopperEvidence: nullableString("Exact current shopper phrase for shopper-provided or hypothetical amounts, otherwise null."),
          evidence: { type: "string", description: "Short exact reply phrase containing the amount and its meaning." },
        },
        required: ["semantic", "amount", "currencyCode", "productHandle", "sourceTool", "sourceKey", "shopperEvidence", "evidence"],
      },
    },
    fallback: {
      type: "object",
      additionalProperties: false,
      properties: {
        used: { type: "boolean" },
        reason: nullableString("Specific fallback reason."),
      },
      required: ["used", "reason"],
    },
  },
  required: [
    "reply", "speech", "captions", "state", "priority", "ttlMs", "responseMode", "restTestClarification",
    "productHandles", "chips", "actionProposals", "preferences", "references", "decisions", "claims", "monetaryClaims", "fallback",
  ],
};

// The model produces the semantic payload; the server deterministically adds the
// duplicated HUD delivery fields. This keeps the wire contract unchanged while
// avoiding three copies of every shopper-facing answer in model output.
const MODEL_DERIVED_HUD_FIELDS = new Set(["speech", "captions", "state", "priority", "ttlMs"]);
const snoozerConversationModelSchema = {
  ...snoozerConversationResponseSchema,
  properties: Object.fromEntries(
    Object.entries(snoozerConversationResponseSchema.properties)
      .filter(([key]) => !MODEL_DERIVED_HUD_FIELDS.has(key))
  ),
  required: snoozerConversationResponseSchema.required
    .filter((key) => !MODEL_DERIVED_HUD_FIELDS.has(key)),
};

function withHudDeliveryFields(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const reply = sanitizeShopperText(value.reply);
  const warning = ["safe_fallback", "medical_boundary"].includes(value.responseMode);
  return {
    ...value,
    reply,
    speech: sanitizeShopperText(value.speech) || reply,
    captions: sanitizeShopperText(value.captions) || reply,
    state: HUD_STATES.includes(value.state) ? value.state : warning ? "warning" : "speaking",
    priority: HUD_PRIORITIES.includes(value.priority) ? value.priority : warning ? "high" : "normal",
    ttlMs: Number.isFinite(Number(value.ttlMs)) ? Number(value.ttlMs) : warning ? 7000 : 5000,
  };
}

function parseStructuredConversationResponse(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return withHudDeliveryFields(value);
  const text = clean(value);
  if (!text) return null;
  try {
    return withHudDeliveryFields(JSON.parse(text));
  } catch {
    return null;
  }
}

function approvedHandles(manifest = loadShowroomManifest()) {
  return new Set((manifest?.products || [])
    .filter((item) => item?.active !== false)
    .map((item) => clean(item?.handle).toLowerCase())
    .filter(Boolean));
}

function evidenceAppears(message, evidence) {
  const haystack = clean(message).toLowerCase().replace(/\s+/g, " ");
  const needle = clean(evidence).toLowerCase().replace(/\s+/g, " ");
  return Boolean(needle && haystack.includes(needle));
}

const CLAIM_SOURCE_TOOLS = Object.freeze({
  product: new Set(["discover_products", "get_product_facts"]),
  commerce: new Set(["discover_products", "get_live_commerce", "quote_configuration"]),
  compatibility: new Set(["quote_configuration"]),
  policy: new Set(["get_policy"]),
  rewards: new Set(["get_rewards"]),
  cart: new Set(["get_cart"]),
});

function commerceFieldsMatch(claim, cards) {
  const statement = clean(claim.value);
  const variantIds = [...statement.matchAll(/gid:\/\/shopify\/ProductVariant\/(\d+)/g)].map(([gid]) => gid);
  const citesAvailability = /\b(?:in stock|available for sale|out of stock|not available for sale|sold out)\b/i.test(statement);
  const unavailable = /\b(?:out of stock|not available for sale|sold out)\b/i.test(statement);
  if (!variantIds.length && !citesAvailability) return true;
  const variants = cards.flatMap((card) => Array.isArray(card?.variants) ? card.variants : []);
  if (variantIds.length && !variantIds.every((id) => variants.some((variant) => variant.id === id))) return false;
  if (!citesAvailability) return true;
  const candidates = variantIds.length ? variants.filter(({ id }) => variantIds.includes(id)) : cards;
  if (!variantIds.length && cards.length !== 1) return false;
  return candidates.length > 0 && candidates.every((item) => {
    if (!variantIds.length && item.availabilityResolved !== true) return false;
    const available = item.availableForSale ?? item.available;
    return typeof available === "boolean" && available === !unavailable;
  });
}

function claimSourceMatchesResult(claim = {}, result = {}) {
  const kind = clean(claim.kind);
  const sourceKey = clean(claim.sourceKey).toLowerCase();
  const data = result?.data || {};
  if (!sourceKey || !result?.ok || result.name !== clean(claim.sourceTool)) return false;
  if (kind === "policy") return data.known === true && [data.sourceKey, data.topic].some((key) => clean(key).toLowerCase() === sourceKey);
  if (kind === "rewards") {
    const points = /\b(?:have|earned|balance is)\s+(\d+(?:,\d{3})*)\s+(?:sleep\s+)?points\b/i.exec(clean(claim.value))?.[1];
    return sourceKey === clean(data.source).toLowerCase() && Boolean(data.summary) &&
      (!points || Number(points.replace(/,/g, "")) === data.summary.lifetimeSleepPoints);
  }
  if (!["product", "commerce", "compatibility"].includes(kind)) return true;

  const handles = unique([
    ...(data.products || []).map((item) => item?.handle || item?.commerce?.handle),
    ...(data.productFacts || []).map((item) => item?.handle),
    ...(data.items || []).map((item) => item?.handle),
    data.productHandle,
    data.baseHandle,
  ]);
  const documentKeys = (data.productFacts || []).map((item) => clean(item?.sourceKey).toLowerCase()).filter(Boolean);
  const requiredConfigurationKeys = [
    clean(data.productHandle).toLowerCase(),
    clean(data.baseHandle).toLowerCase(),
    clean(data.size).toLowerCase().replace(/\s+/g, "_"),
    clean(data.motionKey).toLowerCase(),
  ].filter(Boolean);
  const normalizedSourceKey = sourceKey.replace(/\s+/g, "_");
  const exactConfiguration = requiredConfigurationKeys.length >= 3 && normalizedSourceKey === requiredConfigurationKeys.join(":");
  if (result.name === "quote_configuration" && kind === "commerce" && exactConfiguration) return data.ok === true;
  if (kind !== "compatibility") {
    const sourceIdentifiers = [clean(data.source).toLowerCase()].filter(Boolean);
    const sourceCards = (data.products || []).map((item) => item?.commerce || item).filter(Boolean);
    if (kind === "commerce" && sourceIdentifiers.includes(sourceKey)) return commerceFieldsMatch(claim, sourceCards);
    const sourceParts = unique(sourceKey.split(",").map((part) => part.trim()));
    if (!sourceParts.length || !sourceParts.every((part) => [...handles, ...documentKeys].includes(part))) return false;
    if (kind === "commerce") return commerceFieldsMatch(claim, sourceCards.filter((item) => sourceParts.includes(clean(item.handle).toLowerCase())));
    if (kind !== "product") return true;
    const dimensions = dimensionsIn(claim.value);
    if (!dimensions.length) return true;
    const factEvidence = (data.productFacts || []).filter((item) =>
      [clean(item.handle).toLowerCase(), clean(item.sourceKey).toLowerCase()].some((key) => sourceParts.includes(key)))
      .flatMap((item) => Array.isArray(item.facts) ? item.facts : []);
    const catalogEvidence = (data.products || []).filter((item) => sourceParts.includes(clean(item.handle).toLowerCase()))
      .flatMap((item) => [item.title, ...(Array.isArray(item.verifiedFacts) ? item.verifiedFacts : [])]);
    const verifiedDimensions = [...factEvidence, ...catalogEvidence].flatMap(dimensionsIn);
    return dimensions.every((dimension) => verifiedDimensions.includes(dimension));
  }
  if (result.name !== "quote_configuration") return false;
  if (!exactConfiguration) return false;
  const statement = clean(claim.value).toLowerCase();
  const statesIncompatibility = /\b(?:incompatible|not compatible|cannot be paired|does not work with)\b/.test(statement);
  if (data.status === "incompatible") return statesIncompatibility;
  if (statesIncompatibility || data.ok === false) return false;
  const claimsCartReady = /\b(?:is|are) (?:cart[- ]ready|ready (?:to order|for checkout))\b/.test(statement);
  return !claimsCartReady || data.cartReady === true;
}

function dimensionsIn(text) {
  return [...String(text || "").matchAll(/\b(\d+(?:\.\d+)?)\s*(?:-|–)?\s*(?:inches?\b|["″])/gi)]
    .map(([, inches]) => Number(inches));
}

function displayClaimMatches(claim, display) {
  if (!display) return false;
  const text = clean(claim.value).toLowerCase().replace(/-/g, " ");
  const statedPod = /\bpod\s+(\d+)\b/.exec(text)?.[1];
  if (statedPod && display.podId !== "pod-" + statedPod) return false;
  const size = /\b(?:displays?|has|uses|comes in|configured in|set up as|is)\s+(?:an?\s+|the\s+)?(?:standard\s+)?((?:split head |split )?(?:california king|twin xl|queen|king|full|twin))\b/.exec(text)?.[1];
  if (size && size !== clean(display.displayedSize).toLowerCase()) return false;
  if (!display.baseHandle && /\b(?:has|uses|includes)\s+(?:an?\s+|the\s+)?(?:adjustable|motion) base\b/.test(text)) return false;
  return true;
}

function validateConversationResponse(raw, {
  message = "",
  groundedProductHandles = [],
  existingReferenceHandles = [],
  rejectedProductHandles = [],
  successfulTools = [],
  successfulToolResults = [],
  showroomDisplayIds = [],
  manifest = loadShowroomManifest(),
  websiteAssessment = false,
} = {}) {
  const value = parseStructuredConversationResponse(raw);
  const errors = [];
  if (!value) return { valid: false, errors: ["structured_response_invalid"], value: null };
  for (const field of ["reply", "speech", "captions"]) {
    if (!clean(value[field])) errors.push(`${field}_required`);
  }
  if (!HUD_STATES.includes(value.state)) errors.push("hud_state_invalid");
  if (!HUD_PRIORITIES.includes(value.priority)) errors.push("hud_priority_invalid");
  if (!Number.isFinite(Number(value.ttlMs))) errors.push("hud_ttl_invalid");
  for (const field of ["productHandles", "chips", "actionProposals", "preferences", "decisions", "claims", "monetaryClaims"]) {
    if (!Array.isArray(value[field])) errors.push(`${field}_must_be_array`);
  }
  if (!value.references || typeof value.references !== "object") errors.push("references_required");
  if (!value.fallback || typeof value.fallback.used !== "boolean") errors.push("fallback_required");

  const approved = approvedHandles(manifest);
  const grounded = new Set(unique([...groundedProductHandles, ...existingReferenceHandles]));
  const responseHandles = unique([
    ...(value.productHandles || []),
    ...(value.references?.presentedProductHandles || []),
    ...(value.references?.comparisonProductHandles || []),
    value.references?.lastDiscussedProductHandle,
    value.references?.lastDiscussedBaseHandle,
    ...(value.decisions || []).map((item) => item?.productHandle),
    ...(value.actionProposals || []).flatMap((item) => item?.productHandles || []),
    ...(value.actionProposals || []).map((item) => item?.baseHandle),
  ]);
  for (const handle of responseHandles) {
    if (!approved.has(handle)) errors.push(`product_not_approved:${handle}`);
    else if (!grounded.has(handle)) errors.push(`product_not_grounded:${handle}`);
  }

  const toolSet = new Set(successfulTools.map((name) => clean(name)));
  for (const claim of value.claims || []) {
    if (claim?.kind === "general_guidance") continue;
    const kind = clean(claim?.kind);
    const sourceTool = clean(claim?.sourceTool);
    if (kind === "showroom_display") {
      const displayId = clean(claim?.sourceKey);
      if (sourceTool !== "showroom_manifest" || !showroomDisplayIds.includes(displayId) ||
          !displayClaimMatches(claim, resolveShowroomPodContext(displayId, manifest))) {
        errors.push("claim_source_invalid:showroom_display");
      }
      continue;
    }
    const allowedTools = CLAIM_SOURCE_TOOLS[kind];
    const matchingResults = successfulToolResults.filter((result) => result?.ok && result.name === sourceTool);
    if (!sourceTool || !toolSet.has(sourceTool) || !clean(claim?.sourceKey)) {
      errors.push(`claim_source_missing:${clean(claim?.kind) || "unknown"}`);
    } else if (!allowedTools?.has(sourceTool)) {
      errors.push(`claim_source_invalid:${kind || "unknown"}`);
    } else if (matchingResults.length && !matchingResults.some((result) => claimSourceMatchesResult(claim, result))) {
      errors.push(`claim_source_invalid:${kind || "unknown"}`);
    }
  }
  const acceptedPreferences = [];
  const rejectedPreferences = [];
  for (const preference of value.preferences || []) {
    const { key, value: preferenceValue, subject, operation } = preference || {};
    const websiteKey = WEBSITE_ASSESSMENT_KEYS.includes(key);
    const allowedValues = key === "motion_preference" ? MOTION_PREFERENCES : key === "shares_bed" ? ["yes", "no"] : null;
    const validWebsitePreference = !websiteKey || (websiteAssessment && (
      !allowedValues || (subject === "household" && (operation === "remove" || allowedValues.includes(preferenceValue)))
    ));
    if (!PREFERENCE_KEYS.includes(key) || !clean(preferenceValue) || !validWebsitePreference) {
      rejectedPreferences.push({ preference, reason: "preference_invalid" });
    } else if (websiteAssessment && /^(?:what if|suppose|imagine)\b/i.test(clean(message))) {
      rejectedPreferences.push({ preference, reason: "hypothetical_not_commitment" });
    } else if (!evidenceAppears(message, preference.evidence)) {
      rejectedPreferences.push({ preference, reason: "preference_evidence_missing" });
    } else {
      acceptedPreferences.push(preference);
    }
  }
  const hypothetical = /\b(?:what if|would|could|suppose|if i|if we|hypothetical)\b/i.test(message);
  const explicitReversal = /\b(?:reconsider|bring (?:it|that) back|changed my mind|include (?:it|that) again|actually want)\b/i.test(message);
  const rejectedSet = new Set(unique(rejectedProductHandles));
  const acceptedDecisions = [];
  const rejectedDecisions = [];
  for (const decision of value.decisions || []) {
    const status = clean(decision?.status);
    const requiresAssertion = ["accepted", "rejected", "cart_confirmed"].includes(status);
    if (!DECISION_STATUSES.includes(status)) {
      rejectedDecisions.push({ decision, reason: "decision_invalid" });
    } else if (["candidate", "recommended", "considering"].includes(status) && rejectedSet.has(clean(decision?.productHandle).toLowerCase()) && !explicitReversal) {
      rejectedDecisions.push({ decision, reason: "rejected_product_not_reactivated" });
    } else if (requiresAssertion && (hypothetical || !evidenceAppears(message, decision.evidence))) {
      rejectedDecisions.push({ decision, reason: hypothetical ? "hypothetical_not_commitment" : "decision_evidence_missing" });
    } else if (status === "rejected" && !/\b(?:rule (?:out|.+? out)|exclude|reject|skip|pass on|cross (?:it|that) off|take (?:it|that) off|leave (?:it|that) out|stop recommending|(?:do not|don't|don’t) (?:want|recommend|show|include)|(?:not|no longer) interested in)\b/i.test(clean(decision.evidence))) {
      rejectedDecisions.push({ decision, reason: "explicit_rejection_required" });
    } else {
      acceptedDecisions.push(decision);
    }
  }
  if (value.fallback?.used === true && (value.references?.comparisonProductHandles || []).length > 1) {
    errors.push("fallback_cannot_complete_comparison");
  }
  return {
    valid: errors.length === 0,
    errors,
    value: {
      ...value,
      productHandles: unique(value.productHandles || []),
      preferences: acceptedPreferences,
      decisions: acceptedDecisions,
      monetaryClaims: Array.isArray(value.monetaryClaims) ? value.monetaryClaims : [],
    },
    stateValidation: {
      acceptedPreferenceCount: acceptedPreferences.length,
      rejectedPreferences,
      acceptedDecisionCount: acceptedDecisions.length,
      rejectedDecisions,
    },
  };
}

module.exports = {
  ACTION_TYPES,
  CONVERSATION_CONTRACT_VERSION,
  DECISION_STATUSES,
  HUD_PRIORITIES,
  HUD_STATES,
  MONETARY_SEMANTICS,
  PREFERENCE_KEYS,
  parseStructuredConversationResponse,
  sanitizeShopperText,
  snoozerConversationModelSchema,
  snoozerConversationResponseSchema,
  validateConversationResponse,
};
