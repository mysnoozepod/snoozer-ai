const { getShowroomCommerceCatalog } = require("./showroomCommerceCatalog");
const { productFor, configurationSize, setupGeometry, motionBasesFor } = require("../shared/merchandising.mjs");
const { buildProductCardTruth } = require("./askSnoozerProductCardTruth");
const { loadTrustedAdvisorFactPack } = require("./askSnoozerAdvisorFactPack");
const { resolveAskSnoozerPolicyTruth } = require("./askSnoozerPolicy");
const { quoteConfiguration } = require("./askSnoozerConfigurationQuote");
const shopperCart = require("./shopperCart");
const { fittedBeddingTruth } = require("./showroomProductTruth");
const { websiteProductCard } = require("./askSnoozerWebsiteAssessment");

const CONVERSATION_TOOL_CONTRACTS = Object.freeze({
  discover_products: Object.freeze({
    authority: "approved_showroom_catalog+curated_product_knowledge+shopify_commerce",
    access: "read",
    identityRequired: false,
    purpose: "Rank eligible carried mattresses from shopper-stated needs without inventing products or prices.",
  }),
  get_product_facts: Object.freeze({
    authority: "curated_product_knowledge",
    access: "read",
    identityRequired: false,
    purpose: "Read approved descriptive product facts for allowlisted showroom handles.",
  }),
  get_live_commerce: Object.freeze({
    authority: "shopify_commerce",
    access: "read",
    identityRequired: false,
    purpose: "Read Shopify-authoritative variants, availability, and prices for allowlisted handles.",
  }),
  quote_configuration: Object.freeze({
    authority: "shopify_commerce+configuration_rules",
    access: "read",
    identityRequired: false,
    purpose: "Validate an exact configuration and return a complete quote; it never changes the cart.",
  }),
  get_policy: Object.freeze({
    authority: "approved_policy_knowledge",
    access: "read",
    identityRequired: false,
    purpose: "Read an approved delivery, returns, warranty, or financing policy answer.",
  }),
  get_rewards: Object.freeze({
    authority: "rewards_repository",
    access: "read",
    identityRequired: true,
    purpose: "Read the resolved shopper's rewards summary and offers.",
  }),
  get_cart: Object.freeze({
    authority: "shopify_cart",
    access: "read",
    identityRequired: true,
    purpose: "Read the resolved shopper's current Shopify cart; it never mutates cart lines.",
  }),
});

const TOOL_NAMES = Object.freeze(Object.keys(CONVERSATION_TOOL_CONTRACTS));
const WEBSITE_TOOL_NAMES = ["discover_products", "get_product_facts", "get_live_commerce", "get_policy"];

function clean(value) {
  return String(value == null ? "" : value).trim();
}

function unique(values = []) {
  return [...new Set(values.map((value) => clean(value).toLowerCase()).filter(Boolean))];
}

function schema(properties, required = Object.keys(properties)) {
  return { type: "object", properties, required, additionalProperties: false };
}

function nullableString(description) {
  return { type: ["string", "null"], description };
}

const conversationToolDefinitions = [
  {
    type: "function",
    name: "discover_products",
    description: "Find approved carried products by category. Mattresses are ranked for fit; bases and accessories use their separate category. Returns approved handles with live catalog data and verified product facts when available.",
    strict: true,
    parameters: schema({
      productCategory: { type: ["string", "null"], enum: ["mattresses", "bases", "pillows", "sheets_bedding", "protectors", "furniture", null] },
      sleepPosition: nullableString("side, back, stomach, combination, or null"),
      temperature: nullableString("cooler, neutral, warmer, sleeps_hot, or null"),
      pressureAreas: { type: "array", items: { type: "string" }, maxItems: 6 },
      firmness: nullableString("soft, medium, firm, or null"),
      partnerConsiderations: nullableString("Partner needs or null."),
      size: nullableString("Requested mattress size or null."),
      budgetMax: { type: ["number", "null"], minimum: 0 },
      pricePreference: { type: "string", enum: ["fit", "lower_cost", "lowest_price"] },
      exclusions: { type: "array", items: { type: "string" }, maxItems: 8 },
      limit: { type: "integer", minimum: 1, maximum: 4 },
    }),
  },
  {
    type: "function",
    name: "get_product_facts",
    description: "Retrieve curated, approved product knowledge for known showroom product handles.",
    strict: true,
    parameters: schema({
      productHandles: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4 },
      factClasses: { type: "array", items: { type: "string" }, maxItems: 8 },
    }),
  },
  {
    type: "function",
    name: "get_live_commerce",
    description: "Retrieve Shopify-authoritative variants, availability, and price status for approved handles.",
    strict: true,
    parameters: schema({
      productHandles: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 6 },
      size: nullableString("Exact requested size or null for starting-at pricing."),
      motionKey: nullableString("Motion configuration or null."),
    }),
  },
  {
    type: "function",
    name: "quote_configuration",
    description: "Validate mattress/base compatibility and retrieve a complete live Shopify configuration quote. Never returns a subtotal for a partial setup.",
    strict: true,
    parameters: schema({
      mattressHandle: { type: "string" },
      baseHandle: nullableString("Approved base handle, or null for mattress only."),
      size: { type: "string" },
      motionKey: { type: "string" },
    }),
  },
  {
    type: "function",
    name: "get_policy",
    description: "Retrieve an approved delivery, returns, warranty, or financing policy fact.",
    strict: true,
    parameters: schema({
      topic: { type: "string", enum: ["delivery", "returns", "warranty", "financing"] },
      question: { type: "string" },
    }),
  },
  {
    type: "function",
    name: "get_rewards",
    description: "Retrieve the authorized shopper's current rewards summary and offers.",
    strict: true,
    parameters: schema({ reason: { type: "string" } }),
  },
  {
    type: "function",
    name: "get_cart",
    description: "Read the authorized shopper's current Shopify cart. This tool cannot mutate it.",
    strict: true,
    parameters: schema({ reason: { type: "string" } }),
  },
];

function approvedProductMap(manifest = {}) {
  return new Map((manifest?.products || [])
    .filter((item) => item?.active !== false)
    .map((item) => [clean(item.handle).toLowerCase(), item]));
}

function normalizeArgs(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(clean(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function classifyToolError(error) {
  const code = clean(error?.code || error?.message || error).toUpperCase();
  if (code.includes("TIMEOUT") || code.includes("ABORT")) return { errorType: "timeout", retryable: true };
  if (code.includes("IDENTITY") || code.includes("UNAUTHORIZED") || code.includes("AUTHORIZATION")) {
    return { errorType: "authorization", retryable: false };
  }
  if (code.includes("NOT_APPROVED") || code.includes("NOT_ALLOWLISTED") || code.includes("ARGUMENT")) {
    return { errorType: "unsupported", retryable: false };
  }
  if (/SHOPIFY|S3|UPSTREAM|ECONN|HTTP|REWARDS/.test(code)) return { errorType: "upstream", retryable: true };
  return { errorType: "unknown", retryable: false };
}

function evidenceMetadata(name, data = {}, args = {}) {
  const products = Array.isArray(data.products) ? data.products : [];
  const productFacts = Array.isArray(data.productFacts) ? data.productFacts : [];
  const missingHandles = unique(data.missingHandles || []);
  let status = data?.stale === true ? "stale" : "verified";
  if (name === "get_product_facts" && !productFacts.length) status = missingHandles.length ? "missing" : "unknown";
  if (name === "get_live_commerce" && !products.length) status = missingHandles.length ? "missing" : "unknown";
  if (name === "discover_products" && !products.length) status = "missing";
  if (name === "get_policy" && data?.known === false) status = "unknown";
  return {
    status,
    source: clean(data.source || data.sourceKind || (
      name === "get_live_commerce" ? "shopify_storefront" :
      name === "get_product_facts" ? "curated_product_knowledge" :
      name === "quote_configuration" ? "shopify_configuration_quote" : ""
    )) || null,
    sourceVersion: clean(data.catalogVersion || data.sourceVersion || data.version || data.shopifyMeta?.apiVersion) || null,
    configuration: {
      productHandles: unique(args.productHandles || [args.mattressHandle, args.baseHandle]),
      size: clean(args.size) || null,
      motionKey: clean(args.motionKey) || null,
      currencyCode: clean(data.currencyCode || products[0]?.currencyCode || products[0]?.commerce?.currencyCode) || null,
    },
    missingHandles,
  };
}

const TOOL_ARGUMENT_KEYS = Object.freeze({
  discover_products: ["productCategory", "sleepPosition", "temperature", "pressureAreas", "firmness", "partnerConsiderations", "size", "budgetMax", "pricePreference", "exclusions", "limit"],
  get_product_facts: ["productHandles", "factClasses"],
  get_live_commerce: ["productHandles", "size", "motionKey"],
  quote_configuration: ["mattressHandle", "baseHandle", "size", "motionKey"],
  get_policy: ["topic", "question"],
  get_rewards: ["reason"],
  get_cart: ["reason"],
});

function validateToolArguments(name, args) {
  const expected = TOOL_ARGUMENT_KEYS[name];
  if (!expected || !args || typeof args !== "object" || Array.isArray(args)) return "tool_arguments_invalid";
  const keys = Object.keys(args);
  if (keys.some((key) => !expected.includes(key)) || expected.some((key) => key !== "productCategory" && !keys.includes(key))) return "tool_arguments_shape_invalid";
  const nullableStringKeys = {
    discover_products: ["sleepPosition", "temperature", "firmness", "partnerConsiderations", "size"],
    get_live_commerce: ["size", "motionKey"],
    quote_configuration: ["baseHandle"],
  }[name] || [];
  if (nullableStringKeys.some((key) => args[key] !== null && typeof args[key] !== "string")) return "tool_arguments_type_invalid";
  if (name === "discover_products") {
    if (args.productCategory != null && !["mattresses", "bases", "pillows", "sheets_bedding", "protectors", "furniture"].includes(args.productCategory)) return "tool_arguments_type_invalid";
    if (
      !Array.isArray(args.pressureAreas) ||
      args.pressureAreas.length > 6 ||
      args.pressureAreas.some((value) => typeof value !== "string" || clean(value).length > 80) ||
      !Array.isArray(args.exclusions) ||
      args.exclusions.length > 8 ||
      args.exclusions.some((value) => typeof value !== "string" || clean(value).length > 160)
    ) return "tool_arguments_type_invalid";
    if (nullableStringKeys.some((key) => typeof args[key] === "string" && clean(args[key]).length > 240)) return "tool_arguments_type_invalid";
    if (args.budgetMax !== null && (!Number.isFinite(Number(args.budgetMax)) || Number(args.budgetMax) < 0)) return "tool_arguments_type_invalid";
    if (!["fit", "lower_cost", "lowest_price"].includes(args.pricePreference)) return "tool_arguments_type_invalid";
    if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 4) return "tool_arguments_type_invalid";
  }
  if (["get_product_facts", "get_live_commerce"].includes(name)) {
    const maxHandles = name === "get_product_facts" ? 4 : 6;
    if (
      !Array.isArray(args.productHandles) ||
      args.productHandles.length < 1 ||
      args.productHandles.length > maxHandles ||
      args.productHandles.some((handle) => typeof handle !== "string" || !clean(handle) || clean(handle).length > 160)
    ) return "tool_arguments_type_invalid";
  }
  if (
    name === "get_product_facts" &&
    (
      !Array.isArray(args.factClasses) ||
      args.factClasses.length > 8 ||
      args.factClasses.some((factClass) => typeof factClass !== "string" || clean(factClass).length > 80)
    )
  ) return "tool_arguments_type_invalid";
  if (name === "quote_configuration" && ["mattressHandle", "size", "motionKey"].some((key) => typeof args[key] !== "string" || !clean(args[key]))) return "tool_arguments_type_invalid";
  if (
    name === "get_policy" &&
    (
      !["delivery", "returns", "warranty", "financing"].includes(args.topic) ||
      typeof args.question !== "string" ||
      !clean(args.question) ||
      clean(args.question).length > 500
    )
  ) return "tool_arguments_type_invalid";
  if (
    ["get_rewards", "get_cart"].includes(name) &&
    (typeof args.reason !== "string" || !clean(args.reason) || clean(args.reason).length > 240)
  ) return "tool_arguments_type_invalid";
  if (name === "get_live_commerce" && [args.size, args.motionKey].some((value) => typeof value === "string" && clean(value).length > 160)) return "tool_arguments_type_invalid";
  if (name === "quote_configuration" && [args.mattressHandle, args.baseHandle, args.size, args.motionKey].some((value) => typeof value === "string" && clean(value).length > 160)) return "tool_arguments_type_invalid";
  return null;
}

function scoreProduct(definition = {}, input = {}) {
  let score = 0;
  const reasons = [];
  const position = clean(input.sleepPosition).toLowerCase();
  const temperature = clean(input.temperature).toLowerCase();
  const firmness = clean(input.firmness).toLowerCase();
  const pressure = unique(input.pressureAreas || []);
  if (position === "side" && ["foam", "dual"].includes(definition.family)) {
    score += 24;
    reasons.push(definition.productGid ? "compare cushioning in your side-sleeping position" : "approved side-sleeper pressure-relief rule");
  }
  if (["back", "stomach"].includes(position) && definition.family === "hybrid") {
    score += 22;
    reasons.push(definition.productGid ? "compare hybrid construction during your Rest Test" : "approved back/stomach support rule");
  }
  if (["sleeps_hot", "cooler", "hot"].includes(temperature) && definition?.attributes?.cooling === true) {
    score += 26;
    reasons.push("curated cooling attribute");
  }
  if (firmness === "firm" && (definition.productGid ? definition.attributes?.dualComfort : definition.family === "hybrid")) {
    score += 16;
    reasons.push(definition.productGid ? "separate firmness choices are available to try" : "approved firmer-hybrid rule");
  }
  if (firmness === "soft" && ["foam", "dual"].includes(definition.family)) {
    score += 14;
    reasons.push("approved softer foam/dual rule");
  }
  if (pressure.length && ["foam", "dual"].includes(definition.family)) {
    score += 12;
    reasons.push("foam candidate for pressure-relief rest testing");
  }
  if (clean(input.partnerConsiderations) && definition?.attributes?.preferredForPartnerSleep === true) {
    score += 20;
    reasons.push("curated partner-sleep attribute");
  }
  return { score, reasons };
}

async function discoverProducts(args, deps) {
  if (deps.signal?.aborted) throw Object.assign(new Error("Tool request aborted."), { code: "TOOL_ABORTED" });
  const category = args.productCategory || "mattresses";
  const catalog = await (deps.getShowroomCommerceCatalog || getShowroomCommerceCatalog)({}, {
    shopify: deps.shopify,
    showroomManifest: deps.manifest,
    categoryIds: [category],
    signal: deps.signal,
  });
  const definitions = approvedProductMap(deps.manifest);
  const productCard = deps.websiteAssessment ? websiteProductCard : buildProductCardTruth;
  const exclusions = new Set(unique(args.exclusions || []));
  const limit = Math.max(1, Math.min(4, Number(args.limit) || 2));
  let ranked = (catalog.products || [])
    .filter((product) => {
      const definition = definitions.get(clean(product.handle).toLowerCase());
      if (category === "mattresses") return definition?.catalogType === "mattress" && definition.recommendable !== false;
      return definition && (product.commerceCategoryId === category || (category === "bases" && definition.catalogType === "base"));
    })
    .filter((product) => !exclusions.has(clean(product.handle).toLowerCase()))
    .map((product, index) => {
      const definition = definitions.get(clean(product.handle).toLowerCase());
      const dualComfortMatch = args.partnerConsiderations && definition.attributes?.dualComfort;
      const scored = deps.websiteAssessment
        ? { score: dualComfortMatch ? 1 : 0, reasons: dualComfortMatch ? ["verified separate comfort choices"] : [] }
        : category === "mattresses" ? scoreProduct(definition, args) : { score: 0, reasons: [] };
      return { product, definition, score: scored.score, reasons: scored.reasons, index };
    })
    .map((candidate) => ({
      ...candidate,
      commerce: productCard(candidate.product, { activeSize: clean(args.size) }),
    }));

  if (deps.websiteAssessment && args.size) {
    ranked = ranked.filter(({ commerce }) => commerce.exactVariantResolved && commerce.available === true);
  }

  if (args.budgetMax !== null && args.budgetMax !== undefined && Number.isFinite(Number(args.budgetMax)) && args.size) {
    ranked = ranked.filter(({ commerce }) => (
      commerce?.exactVariantResolved === true &&
      Number.isFinite(commerce.price) &&
      Number(commerce.price) <= Number(args.budgetMax)
    ));
  }
  const pricePreference = clean(args.pricePreference || "fit");
  ranked.sort((left, right) => {
    if (pricePreference !== "fit") {
      const leftPrice = Number(left.commerce?.price);
      const rightPrice = Number(right.commerce?.price);
      const leftResolved = left.commerce?.exactVariantResolved === true && Number.isFinite(left.commerce.price);
      const rightResolved = right.commerce?.exactVariantResolved === true && Number.isFinite(right.commerce.price);
      if (leftResolved !== rightResolved) return leftResolved ? -1 : 1;
      if (leftResolved && rightResolved && leftPrice !== rightPrice) return leftPrice - rightPrice;
    }
    return right.score - left.score || left.index - right.index;
  });
  ranked = ranked.slice(0, limit);
  const handles = ranked.map((item) => clean(item.product.handle).toLowerCase());
  const factPack = await (deps.loadTrustedAdvisorFactPack || loadTrustedAdvisorFactPack)({
    productHandles: handles,
    query: "product discovery",
    requestedFacts: ["product_features"],
    includeAdvisorGuidance: false,
    productFactsOverride: deps.productFactsOverride,
    signal: deps.signal,
  });
  const factsByHandle = new Map((factPack?.productFacts || []).map((item) => [clean(item.handle).toLowerCase(), item]));
  return {
    source: deps.websiteAssessment ? "website_catalog" : "approved_showroom_catalog",
    catalogVersion: catalog.catalogVersion,
    selection: {
      pricePreference,
      budgetMax: args.budgetMax == null ? null : Number(args.budgetMax),
      size: clean(args.size) || null,
      eligibleCount: ranked.length,
    },
    limitations: handles.filter((handle) => !factsByHandle.has(handle)).map((handle) => ({ handle, reason: "curated_product_document_unavailable" })),
    products: ranked.map(({ product, definition, score, reasons, commerce }) => ({
      handle: clean(product.handle).toLowerCase(),
      title: clean(product.title || definition.title),
      family: definition.family,
      curatedAttributes: definition.attributes || {},
      matchScore: score,
      matchReasons: reasons,
      commerce,
      verifiedFacts: factsByHandle.get(clean(product.handle).toLowerCase())?.facts || [],
    })),
  };
}

async function executeConversationTool(name, rawArgs, deps = {}) {
  const startedAt = Date.now();
  const args = normalizeArgs(rawArgs);
  if (!(deps.websiteAssessment ? WEBSITE_TOOL_NAMES : TOOL_NAMES).includes(name)) {
    return {
      ok: false, name, error: "tool_not_allowlisted", errorType: "unsupported", retryable: false,
      evidenceStatus: "unsupported", latencyMs: Date.now() - startedAt,
    };
  }
  const contract = CONVERSATION_TOOL_CONTRACTS[name];
  const argumentError = validateToolArguments(name, args);
  if (argumentError) return {
    ok: false, name, contract, error: argumentError, errorType: "validation", retryable: false,
    evidenceStatus: "unsupported", latencyMs: Date.now() - startedAt,
  };
  const definitions = approvedProductMap(deps.manifest);
  const assertHandles = (handles) => {
    const normalized = unique((handles || []).map((handle) => productFor(handle)?.handle || handle));
    if (!normalized.length || normalized.some((handle) => !definitions.has(handle))) {
      throw Object.assign(new Error("One or more product handles are not approved."), { code: "TOOL_PRODUCT_NOT_APPROVED" });
    }
    return normalized;
  };
  try {
    if (deps.signal?.aborted) throw Object.assign(new Error("Tool request aborted."), { code: "TOOL_ABORTED" });
    if (contract.identityRequired && !deps.identity?.profileId && name !== "get_cart") {
      throw Object.assign(new Error("Resolved shopper identity is required."), { code: "TOOL_IDENTITY_REQUIRED" });
    }
    let data;
    if (name === "discover_products") {
      data = await discoverProducts(args, deps);
    } else if (name === "get_product_facts") {
      const handles = assertHandles(args.productHandles);
      const factPack = await (deps.loadTrustedAdvisorFactPack || loadTrustedAdvisorFactPack)({
        productHandles: handles,
        query: "product facts",
        requestedFacts: Array.isArray(args.factClasses) ? args.factClasses : [],
        includeAdvisorGuidance: false,
        productFactsOverride: deps.productFactsOverride,
        signal: deps.signal,
      });
      const returnedHandles = new Set(unique((factPack?.productFacts || []).map((item) => item?.handle)));
      data = {
        ...factPack,
        requestedHandles: handles,
        missingHandles: handles.filter((handle) => !returnedHandles.has(handle)),
      };
    } else if (name === "get_live_commerce") {
      const handles = assertHandles(args.productHandles);
      const result = await deps.shopify.fetchProductsByHandles({ handles, lite: false, signal: deps.signal });
      const items = (result?.items || []).filter((item) => {
        const handle = clean(item?.handle).toLowerCase();
        const gid = definitions.get(handle)?.productGid;
        return handles.includes(handle) && (!gid || gid === item.id);
      });
      const productCard = deps.websiteAssessment ? websiteProductCard : buildProductCardTruth;
      data = {
        source: "shopify_storefront",
        products: items.map((product) => {
          const card = productCard(product, {
            activeSize: clean(args.size),
            motionType: clean(args.motionKey || "standard"),
          });
          const fittedSize = configurationSize(args.size, args.motionKey);
          const fittedBedding = !deps.websiteAssessment && fittedBeddingTruth(product, fittedSize);
          return fittedBedding ? { ...card, fittedBedding } : card;
        }),
        missingHandles: handles.filter((handle) => !items.some((item) => clean(item?.handle).toLowerCase() === handle)),
      };
    } else if (name === "quote_configuration") {
      const [mattressHandle, explicitBaseHandle] = assertHandles([args.mattressHandle, ...(args.baseHandle ? [args.baseHandle] : [])]);
      const geometry = setupGeometry(configurationSize(args.size, args.motionKey));
      const baseHandle = explicitBaseHandle || (productFor(mattressHandle) && geometry === "split_head" ? motionBasesFor(geometry)[0].handle : "");
      data = await (deps.quoteConfiguration || quoteConfiguration)({
        mattressHandle,
        baseHandle,
        size: args.size,
        motionKey: args.motionKey,
        confirmedConfiguration: deps.confirmedConfiguration,
        fetchProductsByHandles: (input) => deps.shopify.fetchProductsByHandles({ ...input, signal: deps.signal }),
        manifest: deps.manifest,
      });
    } else if (name === "get_policy") {
      data = await (deps.resolvePolicyTruth || resolveAskSnoozerPolicyTruth)({ topic: args.topic, query: args.question, signal: deps.signal });
    } else if (name === "get_rewards") {
      if (!deps.identity?.profileId || !deps.rewardsService) throw Object.assign(new Error("Rewards identity is unavailable."), { code: "REWARDS_IDENTITY_MISSING" });
      const [summary, offers] = await Promise.all([
        deps.rewardsService.getRewardSummary(deps.identity),
        deps.rewardsService.getRewardOffers(deps.identity),
      ]);
      data = { source: "rewards_repository", summary, offers: Array.isArray(offers) ? offers : [] };
    } else if (name === "get_cart") {
      data = await (deps.resolveShopperCart || shopperCart.resolveShopperCart)(deps.event, { shopify: deps.shopify });
    }
    const evidence = evidenceMetadata(name, data, args);
    return {
      ok: true,
      name,
      data,
      contract,
      evidenceStatus: evidence.status,
      evidence,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const classification = classifyToolError(error);
    return {
      ok: false,
      name,
      contract,
      error: clean(error?.code || error?.message || "tool_failed").slice(0, 160),
      errorType: classification.errorType,
      retryable: classification.retryable,
      evidenceStatus: classification.errorType === "unsupported" ? "unsupported" : "failed",
      latencyMs: Date.now() - startedAt,
    };
  }
}

function groundedHandlesFromToolResult(result = {}) {
  if (!result?.ok) return [];
  const data = result.data || {};
  return unique([
    ...(data.products || []).map((item) => item?.handle || item?.commerce?.handle),
    ...(data.productFacts || []).map((item) => item?.handle),
    ...(data.items || []).map((item) => item?.handle),
    data.productHandle,
    data.baseHandle,
  ]);
}

module.exports = {
  CONVERSATION_TOOL_CONTRACTS,
  TOOL_NAMES,
  WEBSITE_TOOL_NAMES,
  conversationToolDefinitions,
  executeConversationTool,
  groundedHandlesFromToolResult,
  scoreProduct,
  validateToolArguments,
};
