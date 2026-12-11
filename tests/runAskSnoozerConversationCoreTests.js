#!/usr/bin/env node

const assert = require("assert");
const manifest = require("../data/showroom-manifest.v1.json");
const {
  cardPresentationPolicy,
  buildConversationEnvelope,
  buildCoreInstructions,
  getConversationCoreConfig,
  runSnoozerConversationCore,
  withToolDeadline,
} = require("../services/askSnoozerModelCore");
const {
  applyConversationState,
  compactConversationState,
  normalizedConversationHistory,
} = require("../services/askSnoozerConversationState");
const {
  validateConversationResponse,
} = require("../services/askSnoozerConversationContracts");
const {
  CONVERSATION_TOOL_CONTRACTS,
  executeConversationTool,
} = require("../services/askSnoozerConversationTools");
const { buildAskJourneyPayload } = require("../services/activeJourney");
const { loadShowroomManifest } = require("../services/showroomManifest");

const ENV = {
  ASK_SNOOZER_CONVERSATION_CORE_MODE: "active",
  ASK_SNOOZER_CONVERSATION_CORE_MODEL: "gpt-6.1-sol",
  ASK_SNOOZER_CONVERSATION_CORE_REASONING_EFFORT: "low",
  ASK_SNOOZER_CONVERSATION_CORE_MAX_TOOL_ROUNDS: "2",
  ASK_SNOOZER_CONVERSATION_CORE_MAX_TOOL_CALLS: "6",
  ASK_SNOOZER_CONVERSATION_CORE_TOTAL_TIMEOUT_MS: "5000",
  ASK_SNOOZER_CONVERSATION_CORE_MODEL_TIMEOUT_MS: "2000",
};

function product(handle, title, family, price) {
  return {
    id: `gid://shopify/Product/${handle}`,
    handle,
    title,
    family,
    imageUrl: `https://cdn.example/${handle}.jpg`,
    priceRange: { min: price, max: price, currencyCode: "USD" },
    available: true,
    availableForSale: true,
    variants: [{
      id: `gid://shopify/ProductVariant/${handle}-queen`,
      title: "Queen",
      selectedOptions: [{ name: "Size", value: "Queen" }],
      available: true,
      availableForSale: true,
      price: { amount: String(price), currencyCode: "USD" },
    }],
  };
}

const catalogProducts = [
  product("12-dual-comfort-hybrid", "12-inch Dual Comfort Hybrid", "dual", 2499),
  product("14-hybrid", "14-inch Hybrid", "hybrid", 2399),
  product("12-all-foam-mattress", "12-inch All Foam Mattress", "foam", 1299),
  product("10-all-foam-mattress", "10-inch All Foam Mattress", "foam", 549),
  product("premium-motion-adjustable-base", "Premium Motion Adjustable Base", "adjustable", 1899),
];

const shopify = {
  fetchProductsByHandles: async ({ handles = [] } = {}) => ({
    items: catalogProducts.filter((item) => handles.includes(item.handle)),
  }),
};

const toolOverrides = {
  manifest,
  getShowroomCommerceCatalog: async () => ({
    catalogVersion: "test",
    products: catalogProducts,
    missingHandles: [],
  }),
  loadTrustedAdvisorFactPack: async ({ productHandles = [] } = {}) => ({
    productFacts: productHandles.map((handle) => ({
      handle,
      status: "verified_fact",
      sourceKey: `products/${handle}.md`,
      facts: handle === "14-hybrid"
        ? ["Curated cooling construction."]
        : ["Curated pressure-relief construction."],
    })),
  }),
};

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function finalResponse(overrides = {}) {
  const base = {
    reply: "For a side sleeper with shoulder pressure who sleeps hot, I would compare the 12-inch All Foam and the 12-inch Dual Comfort Hybrid. I would start with the Dual Comfort because it balances pressure relief with verified cooling.",
    speech: "I would compare the 12-inch All Foam and the 12-inch Dual Comfort Hybrid, and start with the Dual Comfort for pressure relief plus cooling.",
    captions: "I would compare the 12-inch All Foam and the 12-inch Dual Comfort Hybrid, and start with the Dual Comfort for pressure relief plus cooling.",
    state: "speaking",
    priority: "normal",
    ttlMs: 7000,
    responseMode: "answer",
    productHandles: ["12-all-foam-mattress", "12-dual-comfort-hybrid"],
    chips: [],
    actionProposals: [],
    preferences: [
      { key: "sleep_position", value: "side", subject: "shopper", operation: "set", evidence: "side sleeper" },
      { key: "pressure_area", value: "shoulders", subject: "shopper", operation: "set", evidence: "shoulders get sore" },
      { key: "temperature", value: "sleeps_hot", subject: "shopper", operation: "set", evidence: "sleep hot" },
    ],
    references: {
      presentedProductHandles: ["12-all-foam-mattress", "12-dual-comfort-hybrid"],
      comparisonProductHandles: ["12-all-foam-mattress", "12-dual-comfort-hybrid"],
      lastDiscussedProductHandle: "12-dual-comfort-hybrid",
      lastDiscussedBaseHandle: null,
    },
    decisions: [{ status: "recommended", productHandle: "12-dual-comfort-hybrid", configurationKey: null, evidence: "side sleeper" }],
    claims: [
      { kind: "product", value: "The Dual Comfort has verified cooling.", sourceTool: "discover_products", sourceKey: "12-dual-comfort-hybrid" },
    ],
    monetaryClaims: [],
    fallback: { used: false, reason: null },
  };
  return JSON.stringify({ ...base, ...overrides });
}

async function testFreshDiscoveryAndState() {
  const calls = [];
  const runtime = async (request) => {
    calls.push(request);
    if (calls.length === 1) {
      return {
        text: "",
        output: [{ type: "function_call", name: "discover_products", call_id: "call_discover", arguments: JSON.stringify({
          sleepPosition: "side", temperature: "sleeps_hot", pressureAreas: ["shoulders"], firmness: null,
          partnerConsiderations: null, size: null, budgetMax: null, pricePreference: "fit", exclusions: [], limit: 2,
        }) }],
        functionCalls: [{ name: "discover_products", callId: "call_discover", arguments: JSON.stringify({
          sleepPosition: "side", temperature: "sleeps_hot", pressureAreas: ["shoulders"], firmness: null,
          partnerConsiderations: null, size: null, budgetMax: null, pricePreference: "fit", exclusions: [], limit: 2,
        }) }],
        tokens: { prompt: 500, cached: 100, completion: 100, total: 600, reasoning: 20 },
      };
    }
    assert(request.input.some((item) => item.type === "function_call_output" && item.call_id === "call_discover"));
    return {
      text: finalResponse(), output: [], functionCalls: [],
      tokens: { prompt: 700, cached: 200, completion: 200, total: 900, reasoning: 30 },
    };
  };
  const message = "I'm primarily a side sleeper, my shoulders get sore, and I sleep hot.";
  const result = await runSnoozerConversationCore({
    requestId: "core-unit-discovery", message, context: {}, shopify, runtime, env: ENV, toolOverrides,
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].text.verbosity, "low");
  assert.equal(calls[0].text.format.strict, true);
  assert.deepEqual(result.productHandles, ["12-all-foam-mattress", "12-dual-comfort-hybrid"]);
  assert.equal(result.telemetry.modelCallCount, 2);
  assert.equal(result.telemetry.toolCallCount, 1);
  assert(result.telemetry.usage.estimatedCostUsd > 0);
  const context = applyConversationState({ context: {}, response: result, quote: result.quote, now: new Date("2026-10-08T12:00:00Z") });
  const compact = compactConversationState(context);
  assert.equal(compact.preferences.length, 3);
  assert.deepEqual(compact.references.comparisonProductHandles, ["12-all-foam-mattress", "12-dual-comfort-hybrid"]);
  assert.equal(compact.decisions[0].status, "recommended");
}

async function testInvalidUngroundedResponseFallsBack() {
  const runtime = async () => ({
    text: finalResponse({
      productHandles: ["not-a-real-product"],
      references: {
        presentedProductHandles: ["not-a-real-product"], comparisonProductHandles: [],
        lastDiscussedProductHandle: "not-a-real-product", lastDiscussedBaseHandle: null,
      },
      decisions: [], claims: [], preferences: [],
    }),
    output: [], functionCalls: [], tokens: {},
  });
  const result = await runSnoozerConversationCore({
    requestId: "core-unit-invalid", message: "Recommend something.", context: {}, shopify, runtime, env: ENV, toolOverrides,
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, "fallback");
  assert(result.telemetry.validationErrors.some((item) => item.includes("product_not_approved")));
  assert.deepEqual(result.decisions, []);
}

function testValidationAndHistoryDiscipline() {
  const raw = JSON.parse(finalResponse({
    productHandles: [], claims: [],
    references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
    preferences: [{ key: "firmness", value: "firm", subject: "shopper", operation: "set", evidence: "not in message" }],
    decisions: [{ status: "accepted", productHandle: null, configurationKey: "setup", evidence: "buy it" }],
  }));
  const validation = validateConversationResponse(raw, { message: "What if I buy it?", manifest });
  assert.equal(validation.valid, true);
  assert.equal(validation.value.preferences.length, 0);
  assert.equal(validation.value.decisions.length, 0);
  assert.equal(validation.stateValidation.rejectedPreferences[0].reason, "preference_evidence_missing");
  assert.equal(validation.stateValidation.rejectedDecisions[0].reason, "hypothetical_not_commitment");

  const rejected = validateConversationResponse(JSON.parse(finalResponse({
    productHandles: [], claims: [], preferences: [],
    references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
    decisions: [{ status: "recommended", productHandle: "14-hybrid", configurationKey: null, evidence: "show me an option" }],
  })), {
    message: "Show me an option.",
    groundedProductHandles: ["14-hybrid"],
    rejectedProductHandles: ["14-hybrid"],
    manifest,
  });
  assert.equal(rejected.valid, true);
  assert.equal(rejected.value.decisions.length, 0);
  assert.equal(rejected.stateValidation.rejectedDecisions[0].reason, "rejected_product_not_reactivated");

  const history = normalizedConversationHistory(
    [{ role: "user", content: "Earlier" }, { role: "user", content: "Earlier" }, { role: "user", content: "Current" }],
    [{ role: "assistant", content: "Persisted should not win" }],
    "Current"
  );
  assert.deepEqual(history, [{ role: "user", content: "Earlier" }]);
}

async function testInventedPriceIsRejected() {
  let call = 0;
  const runtime = async () => {
    call += 1;
    if (call === 1) return {
      text: "", output: [{ type: "function_call", name: "get_live_commerce", call_id: "price_call", arguments: JSON.stringify({
        productHandles: ["12-all-foam-mattress"], size: "Queen", motionKey: null,
      }) }],
      functionCalls: [{ name: "get_live_commerce", callId: "price_call", arguments: JSON.stringify({
        productHandles: ["12-all-foam-mattress"], size: "Queen", motionKey: null,
      }) }], tokens: {},
    };
    return {
      text: finalResponse({
        reply: "The Queen is $9,999.00.", speech: "The Queen is $9,999.00.", captions: "The Queen is $9,999.00.",
        productHandles: ["12-all-foam-mattress"], preferences: [], decisions: [],
        references: { presentedProductHandles: ["12-all-foam-mattress"], comparisonProductHandles: [], lastDiscussedProductHandle: "12-all-foam-mattress", lastDiscussedBaseHandle: null },
        claims: [{ kind: "commerce", value: "$9,999.00", sourceTool: "get_live_commerce", sourceKey: "12-all-foam-mattress" }],
        monetaryClaims: [{
          semantic: "unverified_product_price", amount: 9999, currencyCode: "USD",
          productHandle: "12-all-foam-mattress", sourceTool: null, sourceKey: null,
          shopperEvidence: null, evidence: "$9,999.00",
        }],
      }), output: [], functionCalls: [], tokens: {},
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "core-unit-price", message: "What is the Queen price?", context: {}, shopify, runtime, env: ENV, toolOverrides,
  });
  assert.equal(result.ok, false);
  assert(result.telemetry.validationErrors.includes("price_not_grounded:9999.00"));
}

async function testFalseNoProductsFallbackIsCorrected() {
  let call = 0;
  const runtime = async () => {
    call += 1;
    if (call === 1) return {
      text: "",
      output: [{ type: "function_call", name: "discover_products", call_id: "discover_for_repair", arguments: JSON.stringify({
        sleepPosition: "side", temperature: "sleeps_hot", pressureAreas: [], firmness: null,
        partnerConsiderations: null, size: "Queen", budgetMax: null, pricePreference: "fit", exclusions: [], limit: 2,
      }) }],
      functionCalls: [{ name: "discover_products", callId: "discover_for_repair", arguments: JSON.stringify({
        sleepPosition: "side", temperature: "sleeps_hot", pressureAreas: [], firmness: null,
        partnerConsiderations: null, size: "Queen", budgetMax: null, pricePreference: "fit", exclusions: [], limit: 2,
      }) }],
      tokens: {},
    };
    if (call === 2) return {
      text: finalResponse({
        reply: "I could not find any verified products.",
        productHandles: [], preferences: [], decisions: [], claims: [],
        references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
        fallback: { used: true, reason: "no_verified_products" },
      }),
      output: [], functionCalls: [], tokens: {},
    };
    return {
      text: finalResponse({
        reply: "I found two verified Queen options: the 12-inch Dual Comfort Hybrid and the 14-inch Hybrid.",
        productHandles: ["12-dual-comfort-hybrid", "14-hybrid"],
        references: {
          presentedProductHandles: ["12-dual-comfort-hybrid", "14-hybrid"],
          comparisonProductHandles: ["12-dual-comfort-hybrid", "14-hybrid"],
          lastDiscussedProductHandle: "12-dual-comfort-hybrid",
          lastDiscussedBaseHandle: null,
        },
        decisions: [{ status: "recommended", productHandle: "12-dual-comfort-hybrid", configurationKey: null, evidence: "side sleeper" }],
        claims: [{ kind: "product", value: "Two verified Queen options were found.", sourceTool: "discover_products", sourceKey: "12-dual-comfort-hybrid,14-hybrid" }],
      }),
      output: [], functionCalls: [], tokens: {},
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "core-unit-false-fallback", message: "Recommend two Queen mattresses for a side sleeper who sleeps hot.",
    context: {}, shopify, runtime, env: ENV, toolOverrides,
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(result.fallback.used, false, JSON.stringify({ call, telemetry: result.telemetry, fallback: result.fallback }));
  assert.equal(call, 3);
  assert.equal(result.telemetry.tools[0].summary.productCount, 2);
}

async function testClaimProvenanceCorrectionUsesExistingEvidence() {
  let calls = 0;
  const handle = "12-all-foam-mattress";
  const context = {
    snoozerConversationState: {
      preferences: {
        "shopper:size": { key: "size", subject: "shopper", value: "Queen", status: "active" },
      },
      references: {
        presentedProductHandles: [handle], comparisonProductHandles: [],
        lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
      },
    },
  };
  const runtime = async () => {
    calls += 1;
    const claim = calls === 1
      ? { kind: "product", value: "Verified pressure relief.", sourceTool: "get_product_facts", sourceKey: null }
      : { kind: "product", value: "Verified pressure relief.", sourceTool: "get_product_facts", sourceKey: handle };
    return {
      text: finalResponse({
        reply: "The 12-inch All Foam has verified pressure-relief construction.",
        productHandles: [handle], preferences: [], decisions: [],
        references: {
          presentedProductHandles: [handle], comparisonProductHandles: [],
          lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
        },
        claims: [claim],
      }),
      output: [], functionCalls: [], tokens: { prompt: 300, cached: 100, completion: 80, total: 380 },
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "claim-provenance-repair",
    message: "Recap why that Queen mattress fits me.",
    context,
    shopify,
    runtime,
    env: ENV,
    toolOverrides,
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(calls, 1, "provenance metadata repair must not add a model call");
  assert.equal(result.telemetry.recovery.attempted, false);
  assert.equal(result.telemetry.provenanceMetadataRepairs, 1);
  assert.equal(result.telemetry.toolExecutionCount, 2, "repair must reuse prepared evidence without another tool execution");
}

async function testRejectedOriginalRecommendationRecallUsesHistoricalFacts() {
  const originalHandle = "12-all-foam-mattress";
  const currentHandle = "12-dual-comfort-hybrid";
  let preparedEvidence = [];
  const runtime = async (request) => {
    preparedEvidence = JSON.parse(request.input[0].content).preparedEvidence;
    return {
      text: finalResponse({
        reply: "Your assessment originally recommended the 12-inch All Foam Mattress.",
        speech: "Your assessment originally recommended the 12-inch All Foam Mattress.",
        captions: "Your assessment originally recommended the 12-inch All Foam Mattress.",
        productHandles: [originalHandle], preferences: [], decisions: [],
        references: {
          presentedProductHandles: [originalHandle, currentHandle], comparisonProductHandles: [],
          lastDiscussedProductHandle: originalHandle, lastDiscussedBaseHandle: null,
        },
        claims: [{
          kind: "product",
          value: "The 12-inch All Foam Mattress was the original recommendation.",
          sourceTool: "quote_configuration",
          sourceKey: `${currentHandle}:king:none`,
        }],
      }),
      output: [], functionCalls: [], tokens: {},
    };
  };
  const context = {
    assessment: { recommendation: "12-inch All Foam Mattress" },
    snoozerConversationState: {
      preferences: {},
      references: {
        presentedProductHandles: [currentHandle], comparisonProductHandles: [],
        lastDiscussedProductHandle: currentHandle, lastDiscussedBaseHandle: null,
      },
      rejectedProductHandles: [originalHandle],
    },
    activeJourney: {
      canonicalRecommendation: { primaryMattressHandle: originalHandle, source: "assessment_profile" },
    },
  };
  const result = await runSnoozerConversationCore({
    requestId: "historical-recommendation-recall",
    message: "What did my assessment originally recommend?",
    context,
    shopify,
    runtime,
    env: ENV,
    toolOverrides,
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  const facts = preparedEvidence.find((item) => item.tool === "get_product_facts")?.data?.productFacts || [];
  assert(facts.some((item) => item.handle === originalHandle), "historical recall must prepare facts for a rejected original recommendation");
  assert.equal(result.claims[0].sourceTool, "get_product_facts");
  assert.equal(result.claims[0].sourceKey, originalHandle);
  assert.equal(result.telemetry.provenanceMetadataRepairs, 1);
}

function testClaimSourceAndJourneyProjectionIntegrity() {
  const handle = "12-all-foam-mattress";
  const invalidSource = validateConversationResponse(JSON.parse(finalResponse({
    reply: "The mattress has verified pressure relief.",
    productHandles: [handle], preferences: [], decisions: [],
    references: {
      presentedProductHandles: [handle], comparisonProductHandles: [],
      lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
    },
    claims: [{ kind: "product", value: "Verified pressure relief.", sourceTool: "get_product_facts", sourceKey: "invented-document" }],
  })), {
    message: "Tell me about that mattress.",
    groundedProductHandles: [handle],
    successfulTools: ["get_product_facts"],
    successfulToolResults: [{ ok: true, name: "get_product_facts", data: { productFacts: [{ handle, sourceKey: `products/${handle}.md` }] } }],
    manifest,
  });
  assert.equal(invalidSource.valid, false);
  assert(invalidSource.errors.includes("claim_source_invalid:product"));

  const commerceSource = validateConversationResponse(JSON.parse(finalResponse({
    reply: "Current commerce details were verified.",
    productHandles: [handle], preferences: [], decisions: [],
    references: {
      presentedProductHandles: [handle], comparisonProductHandles: [],
      lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
    },
    claims: [{ kind: "commerce", value: "Current commerce details were verified.", sourceTool: "get_live_commerce", sourceKey: "shopify_storefront" }],
  })), {
    message: "Is it currently available?",
    groundedProductHandles: [handle],
    successfulTools: ["get_live_commerce"],
    successfulToolResults: [{ ok: true, name: "get_live_commerce", data: { source: "shopify_storefront", products: [{ handle }] } }],
    manifest,
  });
  assert.equal(commerceSource.valid, true, JSON.stringify(commerceSource.errors));

  const validateCommerceClaim = (value, product) => validateConversationResponse(JSON.parse(finalResponse({
    reply: value, productHandles: [handle], preferences: [], decisions: [],
    claims: [{ kind: "commerce", value, sourceTool: "get_live_commerce", sourceKey: handle }],
    references: { presentedProductHandles: [handle], comparisonProductHandles: [],
      lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null },
  })), { groundedProductHandles: [handle], successfulTools: ["get_live_commerce"],
    successfulToolResults: [{ ok: true, name: "get_live_commerce", data: { products: [{ handle, ...product }] } }], manifest });
  const variant = { id: "gid://shopify/ProductVariant/123", availableForSale: true };
  assert(validateCommerceClaim("This is in stock.", { availabilityResolved: true, available: true }).valid);
  assert(!validateCommerceClaim("This is in stock.", { availabilityResolved: false, available: true }).valid);
  assert(!validateCommerceClaim("This is sold out.", { availabilityResolved: true, available: true }).valid);
  assert(validateCommerceClaim(variant.id + " is in stock.", { variants: [variant] }).valid);
  assert(!validateCommerceClaim("gid://shopify/ProductVariant/456 is in stock.", { variants: [variant] }).valid);

  const verifyPolicyClaim = (sourceKey, known) => validateConversationResponse(JSON.parse(finalResponse({
    reply: "Verified delivery terms are available.", productHandles: [], preferences: [], decisions: [],
    claims: [{ kind: "policy", value: "Verified delivery terms are available.", sourceTool: "get_policy", sourceKey }],
    references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
  })), { successfulTools: ["get_policy"], successfulToolResults: [{ ok: true, name: "get_policy", data: { known, sourceKey: "canonical-delivery" } }], manifest });
  assert(verifyPolicyClaim("canonical-delivery", true).valid);
  assert(!verifyPolicyClaim("invented-warranty", true).valid);
  assert(!verifyPolicyClaim("canonical-delivery", false).valid);

  const displayClaim = {
    kind: "showroom_display", value: "Pod 2 displays a King mattress.",
    sourceTool: "showroom_manifest", sourceKey: "pod-2",
  };
  const validateDisplay = (claim) => validateConversationResponse(finalResponse({
    reply: claim.value, productHandles: [], preferences: [], decisions: [], claims: [claim],
    references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
  }), { manifest: require("../services/showroomManifest").loadShowroomManifest(), showroomDisplayIds: ["pod-2"] });
  assert.equal(validateDisplay(displayClaim).valid, true);
  assert(validateDisplay({ ...displayClaim, value: "Pod 2 displays a Queen mattress." }).errors.includes("claim_source_invalid:showroom_display"));
  assert(validateDisplay({ ...displayClaim, value: "Pod 3 displays a King mattress." }).errors.includes("claim_source_invalid:showroom_display"));
  assert(validateDisplay({ ...displayClaim, sourceKey: "pod-9" }).errors.includes("claim_source_invalid:showroom_display"));
  assert(validateDisplay({ ...displayClaim, kind: "commerce" }).errors.includes("claim_source_missing:commerce"));

  const priorContext = {
    askSnoozerWorkingMemory: {
      activeDeal: {
        activeProductHandle: handle,
        activeSize: "Queen",
        activeBaseHandle: "premium-motion-adjustable-base",
        activeMotionKey: "standard",
        activeConfiguration: {
          productHandle: handle, size: "Queen",
          baseHandle: "premium-motion-adjustable-base", motionKey: "standard",
        },
        activeQuote: { ok: true, cartReady: true, productHandle: handle, size: "Queen", status: "complete" },
      },
    },
  };
  const response = JSON.parse(finalResponse({
    productHandles: [], claims: [], decisions: [],
    preferences: [{ key: "size", value: "King", subject: "shopper", operation: "set", evidence: "need King" }],
    references: {
      presentedProductHandles: [handle], comparisonProductHandles: [],
      lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: "premium-motion-adjustable-base",
    },
  }));
  const projected = applyConversationState({
    context: priorContext,
    response,
    now: new Date("2026-10-28T16:00:00Z"),
  });
  const deal = projected.askSnoozerWorkingMemory.activeDeal;
  assert.equal(deal.activeSize, "King");
  assert.equal(deal.activeConfiguration.size, "King");
  assert.equal(deal.activeQuote.status, "invalidated");
  assert.equal(deal.activeQuote.invalidationReason, "size_changed");
  assert.equal(buildAskJourneyPayload(projected).activeConfiguration.size, "King");

  const quote = {
    ok: true, cartReady: true, status: "complete",
    productHandle: handle, baseHandle: "premium-motion-adjustable-base",
    size: "King", motionKey: "standard",
    compatibility: { status: "compatible" }, items: [],
  };
  const quoted = applyConversationState({ context: projected, response: { ...response, preferences: [] }, quote });
  const quotedDeal = quoted.askSnoozerWorkingMemory.activeDeal;
  assert.equal(quotedDeal.activeConfiguration.productHandle, handle);
  assert.equal(quotedDeal.activeConfiguration.size, "King");
  assert.equal(quotedDeal.activeConfiguration.baseHandle, "premium-motion-adjustable-base");
  assert.equal(quotedDeal.activeConfiguration.motionKey, "standard");
  assert.equal(quotedDeal.activeQuote.cartReady, true);

  const mattressOnly = applyConversationState({
    context: quoted,
    response: { ...response, preferences: [], decisions: [], claims: [] },
    message: "Actually price it mattress only.",
  });
  const mattressOnlyDeal = mattressOnly.askSnoozerWorkingMemory.activeDeal;
  assert.equal(mattressOnlyDeal.activeProductHandle, handle);
  assert.equal(mattressOnlyDeal.activeSize, "King");
  assert.equal(mattressOnlyDeal.baseDecision, "mattress_only");
  assert.equal(mattressOnlyDeal.activeConfiguration.baseDecision, "mattress_only");
  assert.equal(mattressOnlyDeal.activeConfiguration.baseHandle, null);
  assert.equal(mattressOnlyDeal.activeBaseHandle, null);
  assert.equal(mattressOnlyDeal.activeQuote.status, "invalidated");
  assert.equal(mattressOnlyDeal.activeQuote.invalidationReason, "base_removed");
}

async function testModelIdentityGuard() {
  await assert.rejects(
    () => runSnoozerConversationCore({
      requestId: "core-unit-model", message: "Hello", context: {}, shopify,
      runtime: async () => { throw new Error("must not run"); },
      env: { ...ENV, ASK_SNOOZER_CONVERSATION_CORE_MODEL: "gpt-6-luna" }, toolOverrides,
    }),
    (error) => error?.code === "CONVERSATION_CORE_MODEL_MISMATCH"
  );
}

async function testToolArgumentBoundary() {
  const invalid = await executeConversationTool("get_policy", { topic: "invented", question: "Anything?" }, { manifest });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error, "tool_arguments_type_invalid");
  const extra = await executeConversationTool("get_cart", { reason: "read", mutate: true }, { manifest });
  assert.equal(extra.ok, false);
  assert.equal(extra.error, "tool_arguments_shape_invalid");
  const oversized = await executeConversationTool("get_live_commerce", {
    productHandles: Array.from({ length: 7 }, (_, index) => `handle-${index}`), size: null, motionKey: null,
  }, { manifest });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.error, "tool_arguments_type_invalid");
  assert(Object.values(CONVERSATION_TOOL_CONTRACTS).every((contract) => contract.access === "read"));
  assert.equal(CONVERSATION_TOOL_CONTRACTS.get_cart.identityRequired, true);
}

async function testOperatingContractAndSessionGuidanceFastPath() {
  const context = {
    sessionPrep: {
      status: "ready",
      shopperId: "must-not-enter-model-context",
      recommendedStartingPod: "pod-4",
      sessionInstructions: ["Start with the recommended pod.", "x".repeat(500)],
    },
    activeJourney: {
      journeyStage: "rest_test_complete",
      currentSurface: "rest_test",
      restTestState: {
        status: "completed",
        currentPod: "pod-4",
        productHandle: "12-all-foam-mattress",
        observations: ["uncomfortable", "pressure_relief_positive"],
        ratings: { comfort: 2, pressureRelief: 4, support: 3 },
        preferredPosition: "zero_gravity",
        favorite: false,
      },
    },
    snoozerConversationState: {
      references: {
        presentedProductHandles: ["12-all-foam-mattress"],
        comparisonProductHandles: [],
        lastDiscussedProductHandle: "12-all-foam-mattress",
        lastDiscussedBaseHandle: null,
      },
    },
  };
  const envelope = buildConversationEnvelope({ message: "What happens next in my Snooze Session?", context, manifest });
  assert.deepEqual(envelope.journey.restTest.ratings, { comfort: 2, pressureRelief: 4, support: 3 });
  assert.equal(envelope.journey.restTest.favorite, false);
  assert.equal(envelope.journey.sessionPrep.recommendedStartingPod, "pod-4");
  assert.equal(envelope.journey.sessionPrep.shopperId, undefined, "session-prep identity must not enter the model envelope");
  assert(envelope.journey.sessionPrep.sessionInstructions[1].length <= 280, "session-prep text must be bounded");
  const unsafeEnvelope = buildConversationEnvelope({
    message: "What is next?",
    manifest,
    context: { activeJourney: { restTestState: {
      ratings: { comfort: 99, support: 4, injected: 5 },
      observations: ["x".repeat(500)],
      preferredPosition: "invented",
    } } },
  });
  assert.deepEqual(unsafeEnvelope.journey.restTest.ratings, { support: 4 });
  assert.deepEqual(unsafeEnvelope.journey.restTest.observations, []);
  assert.equal(unsafeEnvelope.journey.restTest.preferredPosition, null);
  assert.match(buildCoreInstructions(), /listen, understand, clarify only material ambiguity, verify consequential facts/i);
  assert.match(buildCoreInstructions(), /tools are read-only evidence sources/i);

  let factExecutions = 0;
  let commerceExecutions = 0;
  const runtime = async (request) => {
    const supplied = JSON.parse(request.input[0].content);
    assert.equal(supplied.journey.restTest.preferredPosition, "zero_gravity");
    return {
      text: finalResponse({
        reply: "Your Rest Test is complete and your feedback is saved. Next, compare how this mattress felt with another pod; save it as a favorite only if you want to.",
        productHandles: [], preferences: [], decisions: [], claims: [],
        references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
      }),
      output: [], functionCalls: [], tokens: {},
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "session-guidance-fast-path",
    message: "What happens next in my Snooze Session?",
    context,
    shopify: { fetchProductsByHandles: async () => { commerceExecutions += 1; return { items: [] }; } },
    runtime,
    env: ENV,
    toolOverrides: {
      manifest,
      loadTrustedAdvisorFactPack: async () => { factExecutions += 1; return { productFacts: [] }; },
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(factExecutions, 0, "session-process guidance should not prefetch product facts");
  assert.equal(commerceExecutions, 0, "session-process guidance should not prefetch commerce");
  assert.equal(result.telemetry.preparedContext.skippedReason, "session_process_guidance");

  const liveManifest = require("../services/showroomManifest").loadShowroomManifest();
  const nextAfterFeedback = await runSnoozerConversationCore({
    requestId: "session-next-after-saved-feedback",
    message: "What should I try next based on the Rest Test I just saved?",
    context: { activeJourney: {
      currentSurface: "ask_snoozer",
      currentPod: { podId: "pod-6" },
      canonicalRecommendation: { primaryMattressHandle: "12-inch-memory-foam-mattress", baseHandle: "flex-l-adjustable-base" },
      restTestState: { currentPod: "pod-6", productHandle: "14-inch-dual-comfort-mattress", status: "completed", ratings: { comfort: 2, pressureRelief: 1 }, favorite: false },
    } },
    runtime: async (request) => {
      const supplied = JSON.parse(request.input[0].content);
      const evidence = supplied.preparedEvidence.find(({ tool }) => tool === "get_product_facts");
      assert.deepEqual(evidence.data.requestedHandles, ["14-inch-dual-comfort-mattress", "12-inch-memory-foam-mattress", "flex-l-adjustable-base"]);
      assert.deepEqual(supplied.journey.restTest.ratings, { comfort: 2, pressureRelief: 1 });
      return {
        text: finalResponse({
          reply: "Try the 12-inch Memory Foam Mattress next. Compare pressure relief in the same sleep position.",
          productHandles: [], claims: [], preferences: [], decisions: [],
          references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: "12-inch-memory-foam-mattress", lastDiscussedBaseHandle: "flex-l-adjustable-base" },
        }),
        output: [], functionCalls: [],
      };
    },
    env: ENV,
    toolOverrides: {
      manifest: liveManifest,
      loadTrustedAdvisorFactPack: async ({ productHandles }) => ({
        productFacts: productHandles.map((handle) => ({ handle, status: "verified", facts: ["Showroom catalog product"] })),
      }),
    },
  });
  assert.equal(nextAfterFeedback.ok, true, JSON.stringify(nextAfterFeedback.telemetry));

  const review = await runSnoozerConversationCore({
    requestId: "saved-dual-comfort-checkout-review",
    message: "Before I check out, what did I pick on each side and is it ready to order?",
    context: { activeJourney: {
      currentSurface: "ask_snoozer", previousSurface: "checkout",
      activeConfiguration: { productHandle: "14-inch-dual-comfort-mattress", baseHandle: "flex-lsx-adjustable-base",
        size: "Split King", motionConfiguration: "full_split", comfortLeft: "Soft", comfortRight: "Firm" },
    } },
    shopify: { fetchProductsByHandles: async () => ({ items: [] }) },
    env: ENV,
    toolOverrides: { manifest: liveManifest },
    runtime: async (request) => {
      const supplied = JSON.parse(request.input[0].content);
      const quote = supplied.preparedEvidence.find(({ tool }) => tool === "quote_configuration");
      assert.equal(quote.data.cartReady, false);
      assert.deepEqual(quote.data.comfortSelection, { left: "Soft", right: "Firm" });
      return {
        text: finalResponse({
          reply: "Your saved choices are Soft left and Firm right. The showroom team still needs to verify the setup before ordering.",
          productHandles: [], preferences: [], decisions: [],
          claims: [{ kind: "commerce", sourceTool: "quote_configuration", sourceKey: "14-inch-dual-comfort-mattress" }],
          references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
        }),
        output: [], functionCalls: [],
      };
    },
  });
  assert.equal(review.ok, true, JSON.stringify(review.telemetry));
  assert.equal(review.actions?.some(({ type }) => type === "add_to_cart") || false, false);

  const conflicting = {
    activeJourney: {
      currentPod: { podId: "pod-4", displayMattressHandle: "untrusted-override" },
      restTestState: { currentPod: "pod-4", productHandle: "12-inch-dual-comfort-mattress", ratings: { comfort: 5, pressureRelief: 5 }, observations: ["uncomfortable"] },
    },
  };
  const clarified = await runSnoozerConversationCore({
    requestId: "session-conflicting-feedback", message: "Snoozer, what should I try next based on my Rest Test?", context: conflicting, env: ENV,
    runtime: async (request) => {
      const supplied = JSON.parse(request.input[0].content);
      assert.equal(supplied.journey.restTest.requiresClarification, true);
      assert.equal(supplied.journey.currentPod.displayMattressHandle, "12-inch-dual-comfort-mattress");
      assert.match(request.instructions, /exactly one focused question/);
      return {
        text: finalResponse({
          reply: "Your ratings were high and you noted discomfort. What felt uncomfortable?",
          responseMode: "clarification", productHandles: [], claims: [], preferences: [], decisions: [],
          references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
        }),
        output: [], functionCalls: [],
      };
    },
  });
  assert.equal(clarified.ok, true, JSON.stringify(clarified.telemetry));
  assert.equal(clarified.responseMode, "clarification");
  assert.equal(clarified.telemetry.preparedContext.skippedReason, "rest_test_clarification");

  const decision = { productHandle: "12-all-foam-mattress", status: "rejected" };
  const raw = (evidence) => finalResponse({
    productHandles: [], claims: [], preferences: [], decisions: [{ ...decision, evidence }],
    references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
  });
  const sentiment = "That mattress felt uncomfortable";
  assert.equal(validateConversationResponse(raw(sentiment), { message: sentiment }).value.decisions.length, 0);
  const explicit = "Rule that mattress out";
  assert.equal(validateConversationResponse(raw(explicit), { message: explicit }).value.decisions.length, 1);

  const earlierHandle = "12-all-foam-mattress";
  const currentHandle = "10-all-foam-mattress";
  const continuity = {
    activeJourney: {
      currentPod: { podId: "pod-5" },
      restTestState: { currentPod: "pod-5", productHandle: currentHandle, ratings: { comfort: 4 } },
      productFeedback: { [earlierHandle]: { podId: "pod-4", source: "rest_test", ratings: { comfort: 2 } } },
    },
  };
  const fastShowroomEnv = { ...ENV, ASK_SNOOZER_MODEL_ONLY: "cc_active_fast" };
  const recall = await runSnoozerConversationCore({
    requestId: "rest-test-reference-grounding", message: "What did I try earlier?", context: continuity, env: fastShowroomEnv,
    runtime: async ({ serviceTier }) => {
      assert.equal(serviceTier, "ultrafast");
      return {
        text: finalResponse({
          reply: "You rated the 12-inch All Foam poorly earlier and have since tried the 10-inch All Foam.",
          productHandles: [earlierHandle, currentHandle], claims: [], preferences: [], decisions: [],
          references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: currentHandle, lastDiscussedBaseHandle: null },
        }),
        output: [], functionCalls: [],
      };
    },
  });
  assert.equal(recall.ok, true, JSON.stringify(recall.telemetry));
  assert.equal(recall.telemetry.toolExecutionCount, 0, "recorded mattress identities are valid for recall without a new evidence read");
  assert.deepEqual(recall.products, [], "recalling two already tested mattresses does not add product cards");
  assert.deepEqual(cardPresentationPolicy({ productHandles: [earlierHandle, currentHandle] }, {
    snoozerConversationState: { rejectedProductHandles: [earlierHandle] },
  }).handles, [currentHandle], "historical exclusions cannot become displayed product cards");

  const website = await runSnoozerConversationCore({
    requestId: "website-assessment-release-parity", source: "website", message: "How can I book a Snooze Session?", env: fastShowroomEnv,
    runtime: async ({ tools, instructions, serviceTier }) => {
      assert.equal(serviceTier, null);
      assert.deepEqual(tools.map(({ name }) => name).sort(), ["discover_products", "get_live_commerce", "get_policy", "get_product_facts"]);
      assert.match(instructions, /never claim a booking was made/i);
      return {
        text: finalResponse({
          reply: "You can book a Snooze Session.", productHandles: [], claims: [], preferences: [], decisions: [],
          references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
          actionProposals: [{ type: "navigate", label: "Book a Snooze Session", target: "/pages/book-a-snooze-session", productHandles: [] }],
        }), output: [], functionCalls: [],
      };
    },
  });
  assert.equal(website.ok, true, JSON.stringify(website.telemetry));
  assert.deepEqual(website.actions.map(({ target }) => target), ["/pages/book-a-snooze-session"]);
  assert.equal(website.telemetry.toolExecutionCount, 0);
}

async function testFactsCardHydrationFormattingAndRepeatSuppression() {
  let call = 0;
  const runtime = async () => {
    call += 1;
    if (call === 1) return {
      text: "", output: [{ type: "function_call", name: "get_product_facts", call_id: "facts", arguments: JSON.stringify({ productHandles: ["12-all-foam-mattress"], factClasses: ["product_features"] }) }],
      functionCalls: [{ name: "get_product_facts", callId: "facts", arguments: JSON.stringify({ productHandles: ["12-all-foam-mattress"], factClasses: ["product_features"] }) }], tokens: {},
    };
    return { text: finalResponse({
      reply: "**The 12-inch All Foam is the better pressure-relief option.** <script>bad()</script>",
      productHandles: ["12-all-foam-mattress"], preferences: [], decisions: [],
      references: { presentedProductHandles: ["12-all-foam-mattress"], comparisonProductHandles: [], lastDiscussedProductHandle: "12-all-foam-mattress", lastDiscussedBaseHandle: null },
      claims: [{ kind: "product", value: "Pressure relief", sourceTool: "get_product_facts", sourceKey: "12-all-foam-mattress" }],
    }), output: [], functionCalls: [], tokens: {} };
  };
  const result = await runSnoozerConversationCore({ requestId: "facts-card", message: "Tell me about the all foam mattress.", context: {}, shopify, runtime, env: ENV, toolOverrides });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(result.products[0].imageUrl, "https://cdn.example/12-all-foam-mattress.jpg");
  assert.equal(result.products[0].pricingMode, "starting_at");
  assert(!result.reply.includes("**") && !result.reply.includes("<script>"));

  const context = applyConversationState({ context: {}, response: result, now: new Date("2026-10-08T12:00:00Z") });
  const oneCall = await runSnoozerConversationCore({
    requestId: "known-followup", message: "Why is that Queen mattress better for me?", context, shopify, env: ENV, toolOverrides,
    runtime: async () => ({ text: finalResponse({
      reply: "It provides the deeper cushioning you asked about.", productHandles: ["12-all-foam-mattress"], preferences: [], decisions: [],
      references: { presentedProductHandles: ["12-all-foam-mattress"], comparisonProductHandles: [], lastDiscussedProductHandle: "12-all-foam-mattress", lastDiscussedBaseHandle: null },
      claims: [{ kind: "product", value: "Deeper cushioning", sourceTool: "get_product_facts", sourceKey: "12-all-foam-mattress" }],
    }), output: [], functionCalls: [], tokens: {} }),
  });
  assert.equal(oneCall.ok, true, JSON.stringify(oneCall.telemetry));
  assert.equal(oneCall.telemetry.modelCallCount, 1);
  assert.equal(oneCall.telemetry.preparedContext.enabled, true);
  assert(oneCall.telemetry.preparedContext.tools.some((item) => item.name === "get_live_commerce"));
  assert.equal(oneCall.products.length, 0);
  assert.equal(oneCall.telemetry.cardPresentation.reason, "unchanged_repeat");

  const commerceResponse = {
    productHandles: ["12-all-foam-mattress"],
    claims: [{ kind: "commerce", sourceTool: "get_live_commerce", sourceKey: "shopify_storefront" }],
    actionProposals: [],
  };
  const preparedCommerce = [{ ok: true, name: "get_live_commerce", prepared: true }];
  const recapPresentation = cardPresentationPolicy(
    commerceResponse, context, preparedCommerce, "Recap why the remaining setup fits and what I should do next."
  );
  assert.equal(recapPresentation.show, false, "a recap must not repeat already presented commerce cards");
  const pricePresentation = cardPresentationPolicy(
    commerceResponse, context, preparedCommerce, "What are the current price and availability?"
  );
  assert.equal(pricePresentation.show, true, "an explicit commerce question should show verified cards");
  assert.equal(pricePresentation.reason, "commerce_confirmation");
}

async function testPreparedExactConfigurationUsesOneModelCall() {
  let calls = 0;
  const runtime = async (request) => {
    calls += 1;
    const envelope = JSON.parse(request.input[0].content);
    assert(envelope.preparedEvidence.some((item) => item.tool === "quote_configuration"));
    return {
      text: finalResponse({
        reply: "That exact King Half Split Motion setup is not compatible, so I would not quote or add it to the cart.",
        productHandles: ["12-all-foam-mattress", "premium-motion-adjustable-base"],
        preferences: [],
        decisions: [],
        references: {
          presentedProductHandles: ["12-all-foam-mattress", "premium-motion-adjustable-base"],
          comparisonProductHandles: [],
          lastDiscussedProductHandle: "12-all-foam-mattress",
          lastDiscussedBaseHandle: "premium-motion-adjustable-base",
        },
        claims: [{
          kind: "compatibility",
          value: "The exact configuration is incompatible.",
          sourceTool: "quote_configuration",
          sourceKey: "12-all-foam-mattress:premium-motion-adjustable-base:king:half_split",
        }],
      }),
      output: [],
      functionCalls: [],
      tokens: { prompt: 500, cached: 100, completion: 100, total: 600, reasoning: 0 },
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "prepared-configuration",
    message: "Is a King 12-inch All Foam Mattress compatible with Half Split Motion on the Premium Motion Adjustable Base?",
    context: {},
    shopify,
    runtime,
    env: ENV,
    toolOverrides,
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(calls, 1);
  assert.equal(result.telemetry.modelCallCount, 1);
  assert.equal(result.telemetry.toolCallCount, 0);
  assert.equal(result.telemetry.preparedContext.configurationPrepared, true);
  assert(result.telemetry.preparedContext.tools.some((item) => item.name === "quote_configuration"));
  assert.deepEqual(result.actions, []);
}

async function testPreparedPolicyUsesOneModelCall() {
  const message = "How long does delivery take after I place an order?";
  const result = await runSnoozerConversationCore({
    message, env: ENV, context: {}, shopify,
    toolOverrides: {
      ...toolOverrides,
      resolvePolicyTruth: async ({ topic, query }) => {
        assert.equal(topic, "delivery");
        assert.equal(query, message);
        return { known: true, topic, sourceKey: "delivery-policy", terms: ["3 to 7 business days"] };
      },
    },
    runtime: async ({ input }) => {
      const { preparedEvidence } = JSON.parse(input[0].content);
      assert.equal(preparedEvidence[0].tool, "get_policy");
      assert.equal(preparedEvidence[0].data.known, true);
      return {
        text: finalResponse({
          reply: "Standard delivery typically takes 3 to 7 business days.",
          productHandles: [], preferences: [], decisions: [],
          references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
          claims: [{ kind: "policy", value: "3 to 7 business days", sourceTool: "get_policy", sourceKey: "delivery-policy" }],
        }),
        output: [], functionCalls: [],
      };
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(result.telemetry.modelRounds.length, 1);
  assert.equal(result.telemetry.tools[0].prepared, true);
  assert.equal(result.telemetry.tools[0].afterModelCall, null);
  assert.equal(result.telemetry.toolRounds, 0);
}

async function testPreparedMattressOnlyQuoteOffersVerifiedCartAction() {
  let calls = 0;
  const handle = "12-dual-comfort-hybrid";
  const context = {
    snoozerConversationState: {
      references: {
        presentedProductHandles: [handle], comparisonProductHandles: [],
        lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
      },
      decisions: [], rejectedProductHandles: [], preferences: {},
    },
    askSnoozerWorkingMemory: {
      activeDeal: {
        activeProductHandle: handle,
        activeSize: "Queen",
        baseDecision: "mattress_only",
        activeBaseHandle: null,
        activeMotionKey: null,
        activeConfiguration: { productHandle: handle, size: "Queen", baseDecision: "mattress_only", baseHandle: null },
      },
    },
  };
  const runtime = async (request) => {
    calls += 1;
    const envelope = JSON.parse(request.input[0].content);
    const quoteEvidence = envelope.preparedEvidence.find((item) => item.tool === "quote_configuration");
    assert.equal(quoteEvidence?.data?.cartReady, true);
    assert.equal(quoteEvidence?.data?.baseHandle, null);
    assert.equal(quoteEvidence?.data?.items?.length, 1);
    return {
      text: finalResponse({
        reply: "Your verified Queen mattress-only subtotal is $2,499. This is for one Queen mattress with no adjustable base, and you can review the details in your cart when you’re ready.",
        productHandles: [handle], preferences: [], decisions: [], actionProposals: [],
        references: {
          presentedProductHandles: [handle], comparisonProductHandles: [],
          lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
        },
        claims: [{
          kind: "commerce", value: "The Queen mattress-only quote is ready.",
          sourceTool: "quote_configuration", sourceKey: `${handle}:queen:none`,
        }],
        monetaryClaims: [{
          semantic: "verified_bundle_subtotal", amount: 2499, currencyCode: "USD", productHandle: handle,
          sourceTool: "quote_configuration", sourceKey: `${handle}:queen:none`, shopperEvidence: null,
          evidence: "subtotal is $2,499",
        }],
      }),
      output: [], functionCalls: [], tokens: {},
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "prepared-mattress-only", message: "How much?", context, shopify, runtime, env: ENV, toolOverrides,
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(calls, 1);
  assert.equal(result.quote?.cartReady, true);
  assert.equal(result.quote?.items?.length, 1);
  assert.match(result.reply, /one Queen mattress with no adjustable base/);
  assert.match(result.speech, /subtotal is \$2,499/);
  assert(result.speech.length < result.reply.length);
  assert.equal(result.captions, result.speech);
  assert.equal(result.actions?.[0]?.type, "add_to_cart");
  assert.equal(result.actions?.[0]?.payload?.lines?.length, 1);
  assert.equal(result.actions?.[0]?.payload?.lines?.[0]?.handle, handle);
}

async function testSplitHeadComparisonPreparesNamedProductsAndBase() {
  const handles = ["12-inch-hybrid-mattress", "12-inch-dual-comfort-mattress", "flex-sh-adjustable-base"];
  const runtime = async ({ input }) => {
    const { preparedEvidence } = JSON.parse(input[0].content);
    const facts = preparedEvidence.find((item) => item.tool === "get_product_facts");
    assert.deepEqual(new Set(facts.data.productFacts.map(({ handle }) => handle)), new Set(handles));
    assert.equal(preparedEvidence.some(({ tool }) => tool === "quote_configuration"), false);
    return {
      text: finalResponse({
        reply: "Compare the mattress feel first, then use the base separately to compare elevation.",
        productHandles: [], preferences: [], decisions: [], claims: [],
        references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
      }),
      output: [], functionCalls: [],
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "split-head-comparison-evidence",
    message: "What's the difference between the 12-inch Hybrid and 12-inch Dual Comfort in Split Head Queen if we want one head up while the other stays flat?",
    context: { activeJourney: { activeConfiguration: { motionKey: "half_split" } } },
    env: ENV,
    shopify,
    runtime,
    toolOverrides: { ...toolOverrides, manifest: loadShowroomManifest() },
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(result.telemetry.modelCallCount, 1);
  assert.deepEqual(result.actions, []);
}

async function testRequestScopedEvidenceReuseAndParallelTelemetry() {
  let modelCalls = 0;
  let factExecutions = 0;
  let commerceExecutions = 0;
  const handle = "12-all-foam-mattress";
  const duplicateArguments = JSON.stringify({
    productHandles: [handle],
    factClasses: ["partner_fit", "temperature", "support", "comfort", "product_features"],
  });
  const runtime = async () => {
    modelCalls += 1;
    if (modelCalls === 1) return {
      text: "",
      output: [{ type: "function_call", name: "get_product_facts", call_id: "duplicate_facts", arguments: duplicateArguments }],
      functionCalls: [{ name: "get_product_facts", callId: "duplicate_facts", arguments: duplicateArguments }],
      tokens: {},
    };
    return {
      text: finalResponse({
        reply: "The 12-inch All Foam remains the grounded pressure-relief option for your Queen setup.",
        productHandles: [handle],
        preferences: [],
        decisions: [],
        references: {
          presentedProductHandles: [handle], comparisonProductHandles: [],
          lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
        },
        claims: [{ kind: "product", value: "Pressure relief construction.", sourceTool: "get_product_facts", sourceKey: handle }],
      }),
      output: [], functionCalls: [], tokens: {},
    };
  };
  const result = await runSnoozerConversationCore({
    requestId: "request-scoped-evidence-reuse",
    message: "Why is that Queen mattress still the better pressure-relief fit?",
    context: {
      snoozerConversationState: {
        preferences: {
          "shopper:size": { key: "size", subject: "shopper", value: "Queen", status: "active" },
        },
        references: {
          presentedProductHandles: [handle], comparisonProductHandles: [],
          lastDiscussedProductHandle: handle, lastDiscussedBaseHandle: null,
        },
      },
    },
    shopify: {
      fetchProductsByHandles: async ({ handles = [] } = {}) => {
        commerceExecutions += 1;
        await wait(70);
        return { items: catalogProducts.filter((item) => handles.includes(item.handle)) };
      },
    },
    runtime,
    env: ENV,
    toolOverrides: {
      manifest,
      loadTrustedAdvisorFactPack: async ({ productHandles = [] } = {}) => {
        factExecutions += 1;
        await wait(45);
        return {
          productFacts: productHandles.map((item) => ({
            handle: item, status: "verified_fact", facts: ["Pressure relief construction."],
          })),
        };
      },
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(factExecutions, 1, "equivalent prepared facts should execute once");
  assert.equal(commerceExecutions, 1, "prepared live commerce should execute once");
  assert.equal(result.telemetry.duplicateCallsAvoided, 1);
  assert.equal(result.telemetry.preparedEvidenceHits, 1);
  assert.equal(result.telemetry.toolExecutionCount, 2);
  assert.equal(result.telemetry.toolProposalCount, 3);
  assert(result.telemetry.retrievalWorkMs > result.telemetry.retrievalWallMs + 20, JSON.stringify(result.telemetry));
  assert(result.telemetry.tools.some((item) => item.reused && item.duplicateSuppressed));
  assert(result.telemetry.tools.every((item) => ["verified", "missing", "failed", "stale", "unknown", "unsupported"].includes(item.evidenceStatus)));
}

async function testTypedEvidenceAndAbortAwareDeadline() {
  const missingCommerce = await executeConversationTool("get_live_commerce", {
    productHandles: ["12-all-foam-mattress"], size: "Queen", motionKey: null,
  }, {
    manifest,
    shopify: { fetchProductsByHandles: async () => ({ items: [] }) },
  });
  assert.equal(missingCommerce.ok, true);
  assert.equal(missingCommerce.evidenceStatus, "missing");
  assert.deepEqual(missingCommerce.data.missingHandles, ["12-all-foam-mattress"]);

  const failedCommerce = await executeConversationTool("get_live_commerce", {
    productHandles: ["12-all-foam-mattress"], size: "Queen", motionKey: null,
  }, {
    manifest,
    shopify: { fetchProductsByHandles: async () => { throw Object.assign(new Error("timeout"), { code: "SHOPIFY_TIMEOUT" }); } },
  });
  assert.equal(failedCommerce.ok, false);
  assert.equal(failedCommerce.evidenceStatus, "failed");
  assert.equal(failedCommerce.errorType, "timeout");
  assert.equal(failedCommerce.retryable, true);

  let aborted = false;
  const timedOut = await withToolDeadline((signal) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => {
      aborted = true;
      reject(signal.reason);
    }, { once: true });
  }), 20, "abort_probe");
  assert.equal(timedOut.error, "tool_timeout");
  assert.equal(timedOut.aborted, true);
  assert.equal(aborted, true, "deadline must abort supported underlying work");
}

async function main() {
  assert.equal(getConversationCoreConfig({ ASK_SNOOZER_MODEL_ONLY: "cc_shadow", OPENAI_FINAL_MODEL: "gpt-6.1-sol" }).mode, "shadow");
  assert.equal(getConversationCoreConfig({ ASK_SNOOZER_MODEL_ONLY: "cc_active", OPENAI_FINAL_MODEL: "gpt-6.1-sol" }).mode, "active");
  const fastRollout = getConversationCoreConfig({ ASK_SNOOZER_MODEL_ONLY: "cc_active_fast" });
  assert.equal(fastRollout.mode, "active");
  assert.equal(fastRollout.serviceTier, "ultrafast");
  await testFreshDiscoveryAndState();
  await testInvalidUngroundedResponseFallsBack();
  testValidationAndHistoryDiscipline();
  await testInventedPriceIsRejected();
  await testFalseNoProductsFallbackIsCorrected();
  await testClaimProvenanceCorrectionUsesExistingEvidence();
  await testRejectedOriginalRecommendationRecallUsesHistoricalFacts();
  testClaimSourceAndJourneyProjectionIntegrity();
  await testModelIdentityGuard();
  await testToolArgumentBoundary();
  await testOperatingContractAndSessionGuidanceFastPath();
  await testFactsCardHydrationFormattingAndRepeatSuppression();
  await testPreparedExactConfigurationUsesOneModelCall();
  await testPreparedPolicyUsesOneModelCall();
  await testPreparedMattressOnlyQuoteOffersVerifiedCartAction();
  await testSplitHeadComparisonPreparesNamedProductsAndBase();
  await testRequestScopedEvidenceReuseAndParallelTelemetry();
  await testTypedEvidenceAndAbortAwareDeadline();
  console.log("Ask Snoozer Conversation Core tests passed (Sol guard, tool correlation, request-scoped evidence reuse, typed evidence, parallel telemetry, abort-aware deadlines, grounding, state validation, history precedence, and safe fallback).");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
