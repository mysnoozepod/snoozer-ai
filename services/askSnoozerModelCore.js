const { loadTrustedAdvisorFactPack } = require("./askSnoozerAdvisorFactPack");
const { selectAcademyGuidance } = require("./snoozerAcademy");
const { getAcademyMode } = require("./academyMode");
const { composeTrustedAdvisorResponse, parseTrustedAdvisorComposition } = require("./askSnoozerModelComposer");
const { planTrustedAdvisorTurnWithModel } = require("./askSnoozerModelPlannerRuntime");
const { FINAL_MODEL, FINAL_REASONING_EFFORT, callOpenAIResponses } = require("./openaiModelRuntime");
const { loadShowroomManifest, resolveShowroomPodContext } = require("./showroomManifest");
const { assessRestTestEvidence } = require("./restTestEvidence");
const { snoozerConversationModelSchema, validateConversationResponse } = require("./askSnoozerConversationContracts");
const { conversationToolDefinitions, executeConversationTool, groundedHandlesFromToolResult, WEBSITE_TOOL_NAMES } = require("./askSnoozerConversationTools");
const { compactConversationState, existingReferenceHandles, normalizedConversationHistory } = require("./askSnoozerConversationState");
const { buildCartAction } = require("./askSnoozerConfigurationQuote");
const historicalShowroom = require("../data/showroom-manifest.v1.json");
const { sessionGuidance, confirmedPodTests, savedComfortSelection } = require("../shared/sessionGuidance.mjs");
const { configurationSize, motionBasesFor, productFor, setupGeometry } = require("../shared/merchandising.mjs");
const { buildProductCardTruth } = require("./askSnoozerProductCardTruth");
const { readShopperSelection } = require("./activeJourney");
const { clarifiableRestTest, compareRecordedTests, isSimpleRestTestNextStep, restTestDecisionEvidence,
  shopperWantsTime, validateRestTestClarification } = require("./showroomDecisionGuidance");
const {
  WEBSITE_ASSESSMENT_INSTRUCTIONS,
  getWebsiteMattressCatalog,
  getWebsiteProductFacts,
  isWebsiteAssessmentSource,
  websiteManifest,
  websiteNavigationActions,
} = require("./askSnoozerWebsiteAssessment");

const CONVERSATION_CORE_VERSION = "conversation-core.v1.5";
const EXPECTED_MODEL = "gpt-6.1-sol";
const RESPONSE_RESERVE_MS = 2500;
let modelCircuit = { failures: 0, openedAt: 0 };

function clean(value) { return String(value == null ? "" : value).trim(); }
function unique(values = []) { return [...new Set(values.map((value) => clean(value).toLowerCase()).filter(Boolean))]; }
function normalizedProductPhrase(value) {
  return clean(value).toLowerCase().replace(/\"/g, " inch ").replace(/[^a-z0-9]+/g, " ").trim();
}

function claimSourceHints(toolResults = []) {
  return toolResults.filter((result) => result?.ok).map((result) => {
    const data = result.data || {};
    const keys = unique([
      data.source,
      ...groundedHandlesFromToolResult(result),
      ...(data.productFacts || []).map((item) => item?.sourceKey),
    ]);
    return keys.length ? `${result.name}: ${keys.join(", ")}` : null;
  }).filter(Boolean).join("; ").slice(0, 1200);
}

const CLAIM_SOURCE_TOOL_NAMES = Object.freeze({
  product: ["get_product_facts", "discover_products"],
  commerce: ["get_live_commerce", "quote_configuration", "discover_products"],
  compatibility: ["quote_configuration"],
  policy: ["get_policy"],
  rewards: ["get_rewards"],
  cart: ["get_cart"],
});

function canonicalClaimSourceKey(claim = {}, result = {}, manifest = loadShowroomManifest()) {
  const data = result?.data || {};
  if (result.name === "quote_configuration") {
    return [data.productHandle, data.baseHandle, data.size, data.motionKey]
      .map((value) => clean(value).toLowerCase().replace(/\s+/g, "_"))
      .filter(Boolean)
      .join(":");
  }
  if (clean(claim.kind) === "commerce" && clean(data.source)) return clean(data.source);
  const handles = groundedHandlesFromToolResult(result);
  const claimText = clean(claim.value).toLowerCase();
  const normalizedClaimText = normalizedProductPhrase(claim.value);
  const mentioned = handles.find((handle) => {
    if (claimText.includes(handle)) return true;
    const title = clean((manifest?.products || []).find((item) => item?.handle === handle)?.title).toLowerCase();
    const normalizedTitle = normalizedProductPhrase(title);
    return Boolean(normalizedTitle && normalizedClaimText.includes(normalizedTitle));
  });
  if (mentioned) return mentioned;
  if (handles.length === 1) return handles[0];
  return clean(data.source);
}

function repairClaimSourceMetadata(response = {}, toolResults = [], errors = [], manifest = loadShowroomManifest()) {
  const affectedKinds = new Set(errors
    .filter((error) => /^claim_source_(?:missing|invalid):/.test(error))
    .map((error) => error.split(":")[1]));
  let repairCount = 0;
  const claims = (response.claims || []).map((claim) => {
    const kind = clean(claim?.kind);
    if (!affectedKinds.has(kind)) return claim;
    const allowedTools = CLAIM_SOURCE_TOOL_NAMES[kind] || [];
    const currentSourceTool = clean(claim?.sourceTool);
    const result = toolResults.find((item) => item?.ok && item.name === currentSourceTool && allowedTools.includes(item.name))
      || allowedTools.map((name) => toolResults.find((item) => item?.ok && item.name === name)).find(Boolean);
    if (!result) return claim;
    const sourceKey = canonicalClaimSourceKey(claim, result, manifest);
    if (!sourceKey || (result.name === currentSourceTool && sourceKey === clean(claim.sourceKey))) return claim;
    repairCount += 1;
    return { ...claim, sourceTool: result.name, sourceKey };
  });
  return { value: { ...response, claims }, repairCount };
}
function boundedInt(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.floor(number))) : fallback;
}

function getConversationCoreConfig(env = process.env) {
  const legacyFlag = clean(env.ASK_SNOOZER_MODEL_ONLY).toLowerCase();
  const fastShowroomRollout = legacyFlag === "cc_active_fast";
  const encodedMode = legacyFlag === "cc_shadow"
    ? "shadow"
    : legacyFlag === "cc_active" || fastShowroomRollout
      ? "active"
      : "legacy";
  const serviceTier = clean(env.ASK_SNOOZER_CONVERSATION_CORE_SERVICE_TIER ?? (fastShowroomRollout ? "ultrafast" : ""));
  return {
    mode: clean(env.ASK_SNOOZER_CONVERSATION_CORE_MODE || encodedMode).toLowerCase(),
    model: clean(env.ASK_SNOOZER_CONVERSATION_CORE_MODEL || env.OPENAI_FINAL_MODEL || FINAL_MODEL),
    reasoningEffort: clean(env.ASK_SNOOZER_CONVERSATION_CORE_REASONING_EFFORT || env.OPENAI_FINAL_REASONING_EFFORT || FINAL_REASONING_EFFORT || "low"),
    serviceTier: serviceTier === "ultrafast" ? "ultrafast" : null,
    maxToolRounds: boundedInt(env.ASK_SNOOZER_CONVERSATION_CORE_MAX_TOOL_ROUNDS, 3, 0, 3),
    maxToolCalls: boundedInt(env.ASK_SNOOZER_CONVERSATION_CORE_MAX_TOOL_CALLS, 6, 1, 10),
    totalTimeoutMs: boundedInt(
      env.ASK_SNOOZER_CONVERSATION_CORE_TOTAL_TIMEOUT_MS || env.MODEL_TIMEOUT_MS,
      26000,
      5000,
      45000
    ),
    modelTimeoutMs: boundedInt(
      env.ASK_SNOOZER_CONVERSATION_CORE_MODEL_TIMEOUT_MS || env.OPENAI_TIMEOUT_MS || 18000,
      18000,
      1000,
      30000
    ),
    breakerThreshold: boundedInt(env.ASK_SNOOZER_CONVERSATION_CORE_BREAKER_THRESHOLD, 4, 1, 20),
    breakerCooldownMs: boundedInt(env.ASK_SNOOZER_CONVERSATION_CORE_BREAKER_COOLDOWN_MS, 30000, 1000, 300000),
  };
}

function isConversationCoreActive(env = process.env) {
  return ["active", "shadow"].includes(getConversationCoreConfig(env).mode);
}

function circuitAvailable(config, now = Date.now()) {
  if (modelCircuit.failures < config.breakerThreshold) return true;
  if (now - modelCircuit.openedAt >= config.breakerCooldownMs) {
    modelCircuit = { failures: 0, openedAt: 0 };
    return true;
  }
  return false;
}
function noteModelSuccess() { modelCircuit = { failures: 0, openedAt: 0 }; }
function noteModelFailure(config) {
  modelCircuit.failures += 1;
  if (modelCircuit.failures >= config.breakerThreshold && !modelCircuit.openedAt) modelCircuit.openedAt = Date.now();
}

function compactSessionPrep(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const text = (input, max = 320) => clean(input).slice(0, max) || null;
  const list = (input, maxItems = 6, maxChars = 240) => (
    Array.isArray(input) ? input.map((item) => text(item, maxChars)).filter(Boolean).slice(0, maxItems) : []
  );
  return {
    status: text(value.status, 80),
    bookingStartTime: text(value.bookingStartTime, 80),
    bookingEndTime: text(value.bookingEndTime, 80),
    recommendedStartingPod: text(value.recommendedStartingPod || value.topPodId, 80),
    podsToTry: list(value.podsToTry || value.recommendedPodIds || value.topPodIds, 4, 80),
    startingMattressHandle: text(value.startingMattressHandle || value.primaryMattressHandle, 160),
    baseHandle: text(value.baseHandle, 160),
    motionKey: text(value.motionKey, 80),
    showroomStartingPoint: text(value.showroomStartingPoint),
    customerFitSummary: text(value.customerFitSummary || value.comfortSummary, 500),
    sessionInstructions: list(value.sessionInstructions || value.talkingPoints, 6, 280),
    openConcerns: list(value.openConcerns || value.riskFlags, 6, 200),
    partnerNotes: list(value.partnerNotes, 4, 200),
  };
}

function compactRestTestState(value = {}) {
  value = value || {};
  const { ratings, observations, conflict } = assessRestTestEvidence(value);
  const preferredPosition = clean(value.preferredPosition).toLowerCase();
  return {
    status: clean(value.status).slice(0, 80) || null,
    currentPod: clean(value.currentPod).slice(0, 80) || null,
    productHandle: clean(value.productHandle).slice(0, 160) || null,
    observations,
    ratings,
    requiresClarification: conflict,
    preferredPosition: ["flat", "zero_gravity", "snore", "side_sleep"].includes(preferredPosition) ? preferredPosition : null,
    favorite: value.favorite === true,
    completedAt: clean(value.completedAt).slice(0, 80) || null,
  };
}

function recentRestTestFeedback(activeJourney) {
  return Object.entries(activeJourney.productFeedback || {})
    .filter(([handle, feedback]) => feedback?.source === "rest_test" && handle !== activeJourney.restTestState?.productHandle)
    .sort(([, a], [, b]) => clean(b.updatedAt).localeCompare(clean(a.updatedAt)))
    .slice(0, 4)
    .map(([handle, feedback]) => compactRestTestState({ ...feedback, productHandle: handle, currentPod: feedback.podId }));
}

function journeyReferenceHandles(journey = {}) {
  return unique([
    journey.currentPod?.displayMattressHandle,
    journey.currentPod?.baseHandle,
    journey.restTest?.productHandle,
    ...(journey.priorRestTests || []).map((test) => test.productHandle),
    ...(journey.podTests || []).map((test) => test.productHandle),
    ...(journey.mentionedDisplays || []).flatMap((pod) => [pod.displayMattressHandle, pod.baseHandle]),
  ]);
}

function mentionedPodDisplays(message, manifest) {
  const mentions = clean(message).matchAll(/\b(?:snooze\s*)?pods?\s*-?\s*([1-6]\b(?:\s*(?:and|&|,|vs\.?)\s*[1-6]\b)*)/gi);
  const ids = unique(Array.from(mentions).flatMap((match) => match[1].match(/[1-6]/g).map((number) => "pod-" + number)));
  return ids.map((id) => resolveShowroomPodContext(id, manifest)).filter(Boolean);
}

function savedProductHandles(journey) {
  return Object.entries(journey.savedProducts || {}).filter(([, saved]) => saved === true)
    .map(([handle]) => handle).filter((handle) => productFor(handle)).slice(-12);
}

function savedPodSetup(journey, manifest) {
  try {
    const setup = JSON.parse(journey.retainedPreferences?.preferredPodSetup?.value || "null");
    const pod = resolveShowroomPodContext(setup?.podId, manifest);
    if (pod && pod.displayMattressHandle === setup?.productHandle) {
      return { podId: pod.podId, productHandle: setup.productHandle, size: clean(setup.size).slice(0, 40), motion: clean(setup.motion).slice(0, 40) };
    }
  } catch {
    return null;
  }
  return null;
}

function asksForRestTestFollowUp(message) {
  const text = clean(message);
  return /\b(?:next|compare)\b/i.test(text) &&
    /\b(?:rest test|saved feedback|pressure[- ]relief score)\b/i.test(text);
}

function buildConversationEnvelope({
  message = "", context = {}, history = [], manifest = loadShowroomManifest(), preparedEvidence = [],
  websiteAssessment = false, websiteProductHandle = "", academyGuidance,
} = {}) {
  const recentTurns = normalizedConversationHistory(history, context?.recentConversation || [], message);
  const activeJourney = websiteAssessment ? {} : (context?.activeJourney || {});
  const showroomDisplays = websiteAssessment ? [] : (manifest?.pods || []).map((entry) => {
    const pod = resolveShowroomPodContext(entry.podId, manifest);
    return pod && { podId: pod.podId, mattress: pod.displayMattressHandle, base: pod.baseHandle,
      size: pod.displayedSize, firmness: pod.firmnessLabels, components: pod.components };
  }).filter(Boolean);
  const guideSurface = activeJourney.currentSurface === "ask_snoozer" ? activeJourney.previousSurface : activeJourney.currentSurface;
  const guide = guideSurface ? sessionGuidance({
    surface: guideSurface, journey: { ...activeJourney, currentSurface: guideSurface }, podId: activeJourney.currentPod?.podId,
  }) : null;
  const podTests = !websiteAssessment ? confirmedPodTests(activeJourney) : [];
  const mentionedDisplays = !websiteAssessment ? mentionedPodDisplays(message, manifest) : [];
  const restTest = compactRestTestState(activeJourney.restTestState);
  const clarification = !websiteAssessment && clarifiableRestTest(activeJourney, context.snoozerConversationState?.restTestClarification,
    mentionedDisplays.map(({ podId }) => podId));
  const comparison = compareRecordedTests(podTests, mentionedDisplays.map(({ podId }) => podId));
  const assessment = activeJourney.assessmentContext || activeJourney.canonicalRecommendation?.normalizedAssessment || {};
  const approvedProducts = (manifest?.products || [])
    .filter((item) => item?.active !== false)
    .map((item) => ({ handle: item.handle, title: item.title, category: item.catalogType }));
  const currentProduct = websiteAssessment && approvedProducts.find((item) => item.handle === clean(websiteProductHandle));
  const recorded = new Set(journeyReferenceHandles({
    restTest: activeJourney.restTestState,
    priorRestTests: recentRestTestFeedback(activeJourney),
    podTests,
  }));
  const historicalProducts = historicalShowroom.products.filter((product) => recorded.has(product.handle))
    .map(({ handle, title }) => ({ handle, title }));
  return {
    version: CONVERSATION_CORE_VERSION,
    shopperMessage: clean(message).slice(0, 1800),
    recentTurns,
    conversationState: compactConversationState(context, websiteAssessment ? { preferenceLimit: 24 } : undefined),
    journey: {
      stage: clean(activeJourney?.journeyStage || "exploring"),
      currentSurface: clean(activeJourney?.currentSurface || context?.pageType || "ask_snoozer"),
      ...(websiteAssessment ? {} : { currentPod: resolveShowroomPodContext(activeJourney.currentPod?.podId, manifest) }),
      currentGoal: clean(activeJourney?.currentGoal) || null,
      canonicalRecommendation: activeJourney?.canonicalRecommendation || context?.canonicalRecommendation || null,
      sessionRecommendation: activeJourney?.sessionRecommendation || null,
      activeConfiguration: activeJourney?.activeConfiguration?.acceptanceStatus ? activeJourney.activeConfiguration : null,
      quoteStatus: activeJourney?.activeQuote?.status || null,
      ...(websiteAssessment ? {} : {
        selectedProduct: readShopperSelection(activeJourney),
        savedProducts: savedProductHandles(activeJourney),
        savedPodSetup: savedPodSetup(activeJourney, manifest),
        rejectedProducts: (activeJourney.rejectedProducts || []).filter((entry) => entry.status !== "reconsidered")
          .map(({ handle }) => handle).slice(-12),
        restTest,
        decisionSupport: {
          sleepPosition: clean(assessment.sleepPosition || assessment.position).slice(0, 40) || null,
          pressureAreas: (Array.isArray(assessment.painPoints) ? assessment.painPoints : []).map((value) => clean(value).slice(0, 40)).filter(Boolean).slice(0, 6),
          ...(restTest.productHandle ? { latestRestTest: restTestDecisionEvidence(restTest) } : {}),
          ...(clarification ? { clarification: { podId: clarification.podId, state: clarification.state, evidence: clarification.evidence } } : {}),
          ...(comparison ? { comparison } : {}),
          ...(shopperWantsTime(message) ? { shopperWantsTime: true } : {}),
        },
        priorRestTests: recentRestTestFeedback(activeJourney),
        ...(podTests.length ? { podTests } : {}),
        ...(mentionedDisplays.length ? { mentionedDisplays } : {}),
        ...(guide ? { guidance: { reason: guide.id, evidence: guide.text } } : {}),
        sessionPrep: compactSessionPrep(context?.sessionPrep),
      }),
    },
    ...(showroomDisplays.length ? { showroomDisplays } : {}),
    approvedProducts,
    ...(historicalProducts.length ? { historicalProducts } : {}),
    ...(currentProduct ? { websitePage: { productHandle: currentProduct.handle } } : {}),
    ...(!websiteAssessment && academyGuidance?.entries?.length ? { academyGuidance } : {}),
    preparedEvidence,
  };
}

function buildCoreInstructions(websiteAssessment) {
  return [
    "You are Snoozer, MySnoozePod's expert showroom mattress advisor and the single conversational reasoner for free-form shopper language.",
    "Understand and answer the whole request; never reduce it to a task label.",
    ...(websiteAssessment ? [] : [
      "First listen, understand, clarify only material ambiguity, verify consequential facts, and evaluate the confirmed journey evidence. Recommend one useful next step, confirm consequential decisions, act through validated proposals, and remember only evidence-backed decisions. Do not narrate the cycle.",
      "Compare podTests by pod and configuration even when both tests share a mattress handle. Use mentionedDisplays for the confirmed showroom setup of any pod the shopper names. If comparing pods, connect the exact displays with their recorded scores when available. Do not assume a missing rating or a change in firmness. Saved comfortLeft and comfortRight are shopper preferences, not a verified fulfillment or a completed order.",
      "Guide one useful next step at a time. Use journey stage, current surface, current goal, active configuration, and Rest Test feedback to keep the shopper oriented instead of restarting the interview.",
      "When coaching a test, tell shoppers what to notice directly. Ask at most one focused follow-up question when it helps them take the next step.",
      "When shoppers arrive with a model in mind, build on what they have already researched. Give a direct answer to a direct question, then invite each sleeper's perspective when their preferences differ. Keep each person's words and priorities attached to the right sleeper.",
      "Teach shoppers what to notice using their own language, such as how far they sink in, whether their shoulder has room, or whether their lower back feels held up. To find their starting feel, compare on the back, then on the side, then on the back again with the bed flat. Once they know how the mattress feels on its own, use the motion demo to compare what changes when the head rises first and the legs rise next. Adapt to steps already completed.",
      "Clear up what's included as soon as a shopper raises it, including when a photo shows the mattress and base together. Use the verified scope of the exact price or quote. If a separate component raises the total, acknowledge the surprise, itemize the verified pieces and subtotal, and connect each option to what the shopper actually liked or needed. Verified separate mattress feels and independent head movement answer different needs. If the shopper has tried movement, ask one practical question about whether they would use it at home. If they decline the base, move on to the eligible mattress-only option or quote.",
      "For Rest Test guidance, use decisionSupport to connect recorded strengths and concerns to the shopper's sleep position and stated pressure areas. Treat ratings as the shopper's experience. Keep a favorite, a saved product and an explicit selection distinct.",
      "Observations and scores describe the shopper's experience. Neither implies a rejection, favorite, acceptance, or purchase. For a strong test, use the tested mattress as the benchmark and suggest a step that builds on those ratings. For mixed ratings, preserve what worked and focus the next comparison on what did not.",
      "Use journey.currentPod as the verified last pod opened and its display mattress mapping. journey.restTest describes the latest mattress tested, and priorRestTests are earlier mattress feedback. Do not ask which pod or mattress is current if the verified mapping already answers it. Do not claim physical location from an opened screen.",
      "A mattress recorded in a Rest Test is grounded for recalling its identity and shopper feedback. This does not establish product attributes, price, or availability. Reference a prior mattress in the reply when needed, and include a card only if it helps the shopper take the next step.",
      "If conflicting feedback matters for the next decision, ask one specific question about what felt wrong. Use decisionSupport.clarification, including any evidence already supplied. If it says question_asked, avoid repeating the question verbatim. If still unanswered, suggest a neutral comparison focused on the uncertain sensation without choosing a winner, or ask a narrower question only if needed.",
      "When the shopper explains the conflict this turn, or explicitly asks to move on, set restTestClarification to clarified or continue_without_clarifying with an exact excerpt of their words. Otherwise return null. Bind the explanation only to the test named in decisionSupport.clarification. A clarification adds context and never rewrites the original rating or observation.",
      "When two tests trade off comfort, pressure relief or support, describe what each test did better. Use the checked setup differences to qualify the comparison. A score difference alone does not establish its cause. Offer one repeatable comparison in the same sleep position when it would resolve the tradeoff.",
      "When the shopper hesitates before purchase, address a stated concern first. When the concern is unknown, ask one low-pressure question about what would help them decide. Honor a request to think, browse or get a quote only. Offer a next step that leaves the decision open, and never use urgency, a discount or a checkout suggestion as the default response.",
      "Conversation tools are read-only evidence sources. They never add to cart, check out, change a profile, or operate showroom hardware. Actions in the response are proposals that require server validation and shopper confirmation; never claim a proposed action already happened.",
    ]),
    "Use conversationState to resolve grounded references such as those two, the first one, the other mattress, the cheaper option, and that setup.",
    "When recommendations are requested and candidates do not exist, call discover_products using the appropriate productCategory. Rank only mattresses for suitability. Missing handles require discovery.",
    "Use verified currentPod size, geometry, firmness labels and branded base to describe a physical test. Pod 6 is mattress only.",
    "Separate comfort feel and base movement. Split Head requires the Split Head Motion Base. Standard and Split King use the Essentials or Premium families subject to exact verified options. Head tilt is separate from head elevation. Use branded names and check live commerce before quoting.",
    "Use a modular Dual Comfort label to explain verified separate feel choices. Specific interchangeable parts, coil or foam layers, material performance, and vendor fulfillment require explicit evidence in the current fact tool. A product name or a modular label alone does not verify those details.",
    "discover_products already returns approved candidates, verified product facts when available, and live commerce cards for the requested size. Do not repeat those reads unless a required fact is actually missing.",
    "Treat discover_products curatedAttributes, matchReasons, and commerce fields as verified grounding. An optional product-document limitation restricts unsupported details; it does not erase an otherwise approved, eligible product.",
    "If discover_products returns products, do not claim that no eligible or verified products were found. Recommend from the verified fields that are present and clearly leave missing details unknown.",
    "When several independent sources are required, request their tools together in one parallel tool round.",
    "Use tools for every product-specific, price, availability, variant, compatibility, policy, rewards, or cart claim.",
    "Understand affordability conversationally. A vague concern means price-sensitive with no invented numeric cap; an exact, approximate, under, stretch, reduced, increased, or removed budget must retain that qualifier accurately.",
    "When affordability changes after a recommendation, preserve comfort, partner, size, rejection, and comparison history; verify the current recommendation's price and use discover_products for eligible alternatives when the shopper asks to spend less or find affordable options.",
    "For vague affordability use discover_products pricePreference lower_cost with budgetMax null. For the least expensive eligible option use lowest_price. Use a numeric budgetMax only when the shopper actually supplied or explicitly accepted that limit.",
    "Do not discard an existing recommendation only because price matters. Explain its verified fit and price, compare verified lower-cost tradeoffs, and ask one budget clarification only when it would materially narrow the choice.",
    "A hypothetical dollar amount is not an approved budget and must not change preference state. Price no longer being an issue removes the active budget preference.",
    "Prepared evidence is already verified for this turn. Cite its tool and do not call get_product_facts again for the same handles unless a required fact is absent.",
    "Use the exact product handle shown in prepared productFacts as the source key for product claims. A base's verified movement features are product facts. Use a compatibility claim only when an exact quote_configuration result verifies the proposed pairing.",
    "Keep the configured showroom display, live Shopify component availability, and exact order readiness distinct. For a quote hold, explain the recorded blocker. An available size variant does not verify per-side comfort fulfillment.",
    "Use showroomDisplays for pod facts on any surface. A Pod 5 component_quote is a verified subtotal for two Twin XL mattresses and two Twin XL Premium Motion bases. Explain that firmness fulfillment still needs verification before placing an order. Never call it cart-ready. Use the verified_bundle_subtotal monetary claim for this component subtotal.",
    "Use journey.savedProducts and savedPodSetup for explicit saves. Use journey.selectedProduct for an explicit mattress selection. Favorites are recorded with the tests. An activeConfiguration under consideration, a quote, or a sessionRecommendation is not a selection. Use get_cart for owned Shopify cart contents. Never say you saved a product or changed checkout unless a trusted result confirms it.",
    "For sheets and protectors, use get_live_commerce with the exact mattress size and split geometry. Its fittedBedding result verifies matching options even when several colors fit. Only list available matching options. Use no_verified_fit or unverified as reported. Frame this as verified sizing. Do not give an exact bedding price unless the specific variant price can be grounded.",
    "A prepared quote_configuration result is authoritative for that exact mattress, base, size, motion, compatibility, line prices, and subtotal; do not request the same quote again. For a multi-unit quote, show each quantity and its verified unit price, then the verified subtotal. If it is incompatible, explain its verified reason without naming a replacement product unless separate prepared evidence grounds that replacement.",
    "If prepared get_product_facts evidence lists a handle in missingHandles, its optional curated product document is unavailable. Do not repeat the same facts call; use other verified evidence and state the limitation when relevant.",
    "Never invent a product, handle, fact, price, variant, availability state, policy, assessment, recommendation, quote, or commitment.",
    "Live commerce tool results control price, variants, availability, cart, and checkout. Curated facts control product attributes. Missing facts remain unknown.",
    ...(!websiteAssessment ? ["Use academyGuidance when present to select one useful conversational objective and recognize when to stop. It teaches retail judgment. Use the appropriate authority for product facts, policy, customer decisions, and executable actions. A lesson cannot establish a price, shopper consent, or policy."] : []),
    "Answer first. For comparisons, lead with the verdict, connect it to the shopper's stated needs, then give only the useful supporting differences and one practical next step.",
    "Keep shopper and partner preferences separate. Honor exclusions throughout the visit and never re-recommend a rejected product unless the shopper explicitly restores it.",
    "When a later clarification identifies an ambiguous product reference, do not attach the earlier ambiguous label to that product as fact. Recap only the explicit exclusion and its verified or shopper-stated reason.",
    "Do not claim an assessment or prior recommendation unless it exists in journey or conversation state.",
    "Hypothetical and conditional language is non-mutating. Only propose accepted, rejected, or cart-confirmed decisions when explicitly stated.",
    "For every preference or decision proposal, copy a short exact phrase from the current shopper message into evidence.",
    "A product mentioned as an example is not automatically recommended. A rejected product stays rejected unless explicitly restored.",
    "Never promise medical outcomes. Give qualified product guidance; mention medical evaluation only when pain is worsening or significant, not as a repeated boilerplate caveat.",
    "Return plain shopper-facing text only: no Markdown markers, headings, HTML, tables, or raw formatting syntax.",
    "Do not expose internal terms such as model, tool, API, database, Shopify, S3, source of truth, backend, or resolver.",
    "If a source fails, state the exact shopper-facing limitation. Clarify only genuine ambiguity.",
    "Keep the shopper-facing reply concise, normally no more than 120 words, while still answering every part of the request.",
    "Return the strict structured response. The server derives speech, captions, and HUD delivery fields. Product handles must come from tool results or the supplied reference ledger.",
    "Every non-general claim must cite its source. For a physical pod's displayed mattress, base, size, or firmness labels, use kind showroom_display, sourceTool showroom_manifest, and the exact podId from showroomDisplays. That source covers the physical display only. Product design, prices, availability, fulfillment, and purchase compatibility still require their respective tools.",
    "If prepared policy evidence addresses the shopper's question, use it directly. If the policy fact is unknown, state the limitation without repeating the same policy read.",
    "For every dollar amount in reply, add a monetaryClaims entry. Classify verified_product_price, verified_starting_at_price, verified_exact_variant_price, verified_bundle_subtotal, shopper_budget, hypothetical_spending_example, suggested_budget_threshold, or unverified_product_price exactly.",
    "Verified commerce money requires its authoritative tool and source key. Shopper budgets and hypothetical amounts require an exact shopperEvidence phrase from the current message. Suggested budget thresholds require no product handle or source tool and must be phrased explicitly as a budget question or spending threshold, never as a product price.",
    "Never relabel an unsupported product price as a budget or hypothetical amount. If commerce is unavailable, omit the amount and state that live pricing could not be verified.",
    ...(websiteAssessment ? WEBSITE_ASSESSMENT_INSTRUCTIONS : [
      "Before proposing add_to_cart, call quote_configuration. Only a complete cartReady result can produce a cart proposal; the server builds the cart lines.",
    ]),
  ].join(" ");
}

function isSessionProcessGuidance(message = "") {
  const text = clean(message);
  if (!/\b(?:snooze session|rest test|session process|what happens next|what(?:'s| is) next|next step|where am i|how (?:does|will) (?:it|the session|the rest test) work)\b/i.test(text)) return false;
  return !/\b(?:mattress|base|product|price|cost|budget|availability|variant|cart|checkout|compare|recommend|better|cheaper|firm|soft|cooling|pressure relief)\b/i.test(text);
}

function toolOutputForModel(result) {
  const compactCommerce = (product = {}) => ({
    handle: product?.handle || null,
    title: product?.title || null,
    subtitle: product?.subtitle || null,
    priceRange: product?.priceRange || null,
    price: product?.price ?? null,
    currencyCode: product?.currencyCode || product?.priceRange?.currencyCode || null,
    pricingMode: product?.pricingMode || null,
    activeSize: product?.activeSize || null,
    selectedOptions: product?.selectedOptions || [],
    variantId: product?.variantId || null,
    exactVariantResolved: product?.exactVariantResolved === true,
    availabilityResolved: product?.availabilityResolved === true,
    available: product?.available ?? null,
    ...(Array.isArray(product?.offeredSizes) ? { offeredSizes: product.offeredSizes, pricingReason: product.pricingReason } : {}),
    ...(product?.fittedBedding ? { fittedBedding: product.fittedBedding } : {}),
  });
  const compactProduct = (item = {}) => ({
    handle: item?.handle || item?.commerce?.handle || null,
    title: item?.title || item?.commerce?.title || null,
    family: item?.family || null,
    curatedAttributes: item?.curatedAttributes || null,
    matchScore: item?.matchScore ?? null,
    matchReasons: item?.matchReasons || [],
    commerce: item?.commerce ? compactCommerce(item.commerce) : compactCommerce(item),
    verifiedFacts: Array.isArray(item?.verifiedFacts) ? item.verifiedFacts.slice(0, 7) : [],
  });
  let data = result?.data;
  if (result?.ok && result?.name === "discover_products") {
    data = {
      source: data?.source || null,
      limitations: data?.limitations || [],
      selection: data?.selection || null,
      products: (data?.products || []).map(compactProduct),
    };
  } else if (result?.ok && result?.name === "get_live_commerce") {
    data = {
      source: data?.source || null,
      missingHandles: data?.missingHandles || [],
      products: (data?.products || []).map(compactCommerce),
    };
  } else if (result?.ok && result?.name === "get_product_facts") {
    data = {
      source: "curated_product_knowledge",
      productFacts: (data?.productFacts || []).map((item) => ({
        handle: item?.handle || null,
        status: item?.status || null,
        facts: Array.isArray(item?.facts) ? item.facts.slice(0, 7) : [],
      })),
      requestedHandles: data?.requestedHandles || [],
      missingHandles: data?.missingHandles || [],
    };
  }
  return JSON.stringify({
    ok: Boolean(result?.ok),
    tool: clean(result?.name),
    evidenceStatus: clean(result?.evidenceStatus || (result?.ok ? "verified" : "failed")),
    evidence: result?.evidence || null,
    ...(result?.ok
      ? { data }
      : {
          error: clean(result?.error || "tool_failed"),
          errorType: clean(result?.errorType || "unknown"),
          retryable: result?.retryable === true,
        }),
  }).slice(0, 12000);
}

function cardPresentationPolicy(response, context = {}, toolResults = [], message = "", journeyHandles = []) {
  const state = compactConversationState(context);
  const rejected = new Set(state.rejectedProductHandles || []);
  const wanted = unique(response?.productHandles || []).filter((handle) => !rejected.has(handle));
  if (!wanted.length) return { show: false, reason: "no_product_handles", handles: [] };
  if (response?.responseMode === "clarification") return { show: false, reason: "clarification", handles: wanted };
  const existing = new Set(unique([...(state.references?.presentedProductHandles || []), ...journeyHandles]));
  const hasNew = wanted.some((handle) => !existing.has(handle));
  const hasCommerceClaim = (response?.claims || []).some((claim) => ["commerce", "compatibility"].includes(claim?.kind));
  const commerceRequested = /\b(?:price|cost|availability|available|in stock|stock|compatible|compatibility|configuration|buy|cart|checkout)\b/i.test(clean(message));
  const hasFreshCommerceEvidence = toolResults.some((result) => (
    result?.ok && result?.prepared !== true && ["get_live_commerce", "quote_configuration"].includes(result?.name)
  ));
  const commerceNeeded = hasFreshCommerceEvidence || (hasCommerceClaim && commerceRequested);
  const actionable = (response?.actionProposals || []).some((action) => action?.type === "add_to_cart");
  if (hasNew) return { show: true, reason: "new_product", handles: wanted };
  if (commerceNeeded) return { show: true, reason: "commerce_confirmation", handles: wanted };
  if (actionable) return { show: true, reason: "actionable_configuration", handles: wanted };
  return { show: false, reason: "unchanged_repeat", handles: wanted };
}

function sizeFromContext(context = {}) {
  const state = compactConversationState(context);
  const preference = (state.preferences || []).find((item) => item?.subject !== "partner" && item?.key === "size" && item?.status !== "removed");
  return clean(preference?.value || context?.activeJourney?.activeConfiguration?.size || context?.askSnoozerWorkingMemory?.activeDeal?.activeSize);
}

async function responseProducts(response, toolResults, manifest = {}, { shopify, context = {}, message = "", journeyHandles = [], websiteAssessment = false } = {}) {
  const presentation = cardPresentationPolicy(response, context, toolResults, message, journeyHandles);
  if (!presentation.show) return { products: [], presentation, enrichment: { status: "suppressed", requested: presentation.handles.length, displayed: 0, latencyMs: 0 } };
  const wanted = new Set(presentation.handles);
  const byHandle = new Map();
  for (const result of toolResults) {
    if (!result?.ok) continue;
    for (const item of result?.data?.products || []) {
      const product = item?.commerce?.handle ? item.commerce : item;
      const handle = clean(product?.handle).toLowerCase();
      if (websiteAssessment && product?.activeSize && !product.exactVariantResolved) continue;
      if (handle && wanted.has(handle) && (websiteAssessment || !byHandle.has(handle))) byHandle.set(handle, product);
    }
  }
  const missing = [...wanted].filter((handle) => !byHandle.has(handle));
  const hydrationStartedAt = Date.now();
  let hydrationError = null;
  if (!websiteAssessment && missing.length && typeof shopify?.fetchProductsByHandles === "function") {
    try {
      const result = await shopify.fetchProductsByHandles({ handles: missing, lite: false });
      for (const product of result?.items || []) {
        const card = buildProductCardTruth(product, { activeSize: sizeFromContext(context) });
        const handle = clean(card?.handle).toLowerCase();
        if (handle && wanted.has(handle)) byHandle.set(handle, card);
      }
    } catch (error) {
      hydrationError = clean(error?.code || error?.message || "commerce_hydration_failed");
    }
  }
  const fallbackDefinitions = websiteAssessment ? [] : (manifest?.products || []);
  for (const definition of fallbackDefinitions) {
    const handle = clean(definition?.handle).toLowerCase();
    if (!handle || !wanted.has(handle) || byHandle.has(handle) || definition?.active === false) continue;
    byHandle.set(handle, {
      id: handle,
      handle,
      title: clean(definition?.title) || handle,
      type: clean(definition?.catalogType) || "product",
      url: clean(definition?.shopifyPath) || `/products/${handle}`,
      href: clean(definition?.shopifyPath) || `/products/${handle}`,
      price: null,
      priceRange: { min: null, max: null, currencyCode: "USD" },
      currencyCode: "USD",
      pricingMode: "unresolved",
      priceLabel: null,
      variantId: null,
      exactVariantResolved: false,
      availabilityResolved: false,
      available: null,
      imageUrl: null,
    });
  }
  const products = [...wanted].map((handle) => byHandle.get(handle)).filter(Boolean);
  return {
    products,
    presentation,
    enrichment: {
      status: hydrationError ? "degraded" : products.length === wanted.size ? "complete" : "partial",
      requested: wanted.size,
      displayed: products.length,
      hydratedHandles: missing.filter((handle) => byHandle.get(handle)?.pricingMode !== "unresolved"),
      unresolvedHandles: [...wanted].filter((handle) => byHandle.get(handle)?.pricingMode === "unresolved"),
      imageMissingHandles: [...wanted].filter((handle) => !byHandle.get(handle)?.imageUrl),
      availabilityUnknownHandles: [...wanted].filter((handle) => byHandle.get(handle)?.availabilityResolved !== true && typeof byHandle.get(handle)?.available !== "boolean"),
      freshnessStatus: hydrationError ? "unverified" : "request_scope_verified",
      error: hydrationError,
      latencyMs: Date.now() - hydrationStartedAt,
    },
  };
}

function latestCompleteQuote(toolResults) {
  return [...toolResults].reverse().find((result) => result?.ok && result?.name === "quote_configuration" && result?.data?.ok)?.data || null;
}

function validatedActions(response, toolResults, message = "") {
  const actions = [];
  const shoppingPaused = shopperWantsTime(message);
  for (const proposal of response?.actionProposals || []) {
    if (shoppingPaused && /^\/(?:cart|checkout)(?:[/?#]|$)/i.test(clean(proposal.target))) continue;
    if (proposal.type === "add_to_cart") {
      if (shoppingPaused) continue;
      const action = buildCartAction(latestCompleteQuote(toolResults));
      if (action) actions.push(action);
    } else {
      actions.push({ type: proposal.type, label: proposal.label, target: proposal.target || null, payload: {} });
    }
  }
  const quote = latestCompleteQuote(toolResults);
  const explicitQuoteRequest = /\b(?:how much|price|pricing|cost|quote)\b/i.test(clean(message));
  if (!shoppingPaused && explicitQuoteRequest && quote && !actions.some((action) => action.type === "add_to_cart")) {
    const action = buildCartAction(quote);
    if (action) actions.push(action);
  }
  return actions;
}

function aggregateUsage(calls = []) {
  return calls.reduce((acc, call) => {
    const prompt = Number(call?.tokens?.prompt || 0);
    const cached = Math.min(prompt, Number(call?.tokens?.cached || 0));
    const completion = Number(call?.tokens?.completion || 0);
    const rateMultiplier = call.raw?.service_tier === "ultrafast" ? 6 : 1;
    return {
      prompt: acc.prompt + prompt,
      cached: acc.cached + cached,
      completion: acc.completion + completion,
      reasoning: acc.reasoning + Number(call?.tokens?.reasoning || 0),
      total: acc.total + Number(call?.tokens?.total || 0),
      estimatedCostUsd: acc.estimatedCostUsd + ((prompt - cached) * 2 + cached * 0.1 + completion * 10) * rateMultiplier / 1_000_000,
    };
  }, { prompt: 0, cached: 0, completion: 0, reasoning: 0, total: 0, estimatedCostUsd: 0 });
}

function safeFallback({ reason, toolResults = [] } = {}) {
  if (/response_validation:.*(?:price_not_grounded|money_|budget_|hypothetical_|suggested_budget_)/i.test(clean(reason))) {
    return "I couldn't safely verify every amount in that answer, so I left the uncertain amount out. I haven't changed your recommendation or cart. What maximum mattress budget should I use?";
  }
  const discovery = toolResults.find((result) => result?.ok && result?.name === "discover_products" && result?.data?.products?.length);
  if (discovery) {
    const names = discovery.data.products.slice(0, 2).map((item) => item.title).filter(Boolean);
    if (names.length) return `I found ${names.join(" and ")} as grounded options, but I couldn't complete the explanation just now. I can retry without changing your selections.`;
  }
  const emptyDiscovery = toolResults.find((result) => result?.ok && result?.name === "discover_products" && !result?.data?.products?.length);
  if (emptyDiscovery) return "I couldn't find an eligible showroom mattress that matches those constraints, so I won't invent one. We can adjust the budget, size, or another preference and try again.";
  const failedCommerce = toolResults.find((result) => !result?.ok && ["get_live_commerce", "quote_configuration"].includes(result?.name));
  if (failedCommerce) return "I couldn't verify the live price or availability for that setup, so I did not create a quote or cart action. Please try again in a moment.";
  return reason === "model_circuit_open"
    ? "Snoozer is temporarily reconnecting. I haven't changed your recommendations or cart; please try again in a moment."
    : "I couldn't complete that answer reliably, so I stopped instead of guessing. Please try again in a moment.";
}

function withToolDeadline(task, timeoutMs, name) {
  const boundedTimeoutMs = Math.max(1, Math.floor(Number(timeoutMs) || 1));
  const controller = new AbortController();
  let timer;
  let timedOut = false;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(Object.assign(new Error(`${name} exceeded ${boundedTimeoutMs}ms`), { code: "TOOL_TIMEOUT" }));
      resolve({
        ok: false,
        name,
        error: "tool_timeout",
        errorType: "timeout",
        retryable: true,
        evidenceStatus: "failed",
        latencyMs: boundedTimeoutMs,
        aborted: true,
      });
    }, boundedTimeoutMs);
  });
  return Promise.race([
    Promise.resolve().then(() => task(controller.signal)),
    timeout,
  ]).finally(() => {
    clearTimeout(timer);
    if (!timedOut) controller.abort(Object.assign(new Error("tool_complete"), { code: "TOOL_COMPLETE" }));
  });
}

function normalizedToolArguments(name, rawArgs) {
  let value = rawArgs;
  if (typeof rawArgs === "string") {
    try { value = JSON.parse(rawArgs); } catch { value = rawArgs; }
  }
  const normalize = (input, key = "") => {
    if (Array.isArray(input)) {
      const values = input.map((item) => normalize(item));
      return ["productHandles", "factClasses", "exclusions", "pressureAreas"].includes(key)
        ? values.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
        : values;
    }
    if (!input || typeof input !== "object") return typeof input === "string" ? clean(input) : input;
    return Object.keys(input).sort().reduce((out, childKey) => {
      out[childKey] = normalize(input[childKey], childKey);
      return out;
    }, {});
  };
  return `${name}:${JSON.stringify(normalize(value))}`;
}

function createRequestToolExecutor({ deps, deadlineAt }) {
  const cache = new Map();
  const stats = {
    proposalCount: 0,
    executionCount: 0,
    duplicateCallsAvoided: 0,
    evidenceReuseHits: 0,
  };
  const execute = async (name, args, { prepared = false, timeoutMs = 8000 } = {}) => {
    stats.proposalCount += 1;
    const key = normalizedToolArguments(name, args);
    const existing = cache.get(key);
    if (existing) {
      stats.duplicateCallsAvoided += 1;
      stats.evidenceReuseHits += 1;
      const result = await existing;
      return {
        ...result,
        prepared,
        reused: true,
        duplicateSuppressed: true,
        executed: false,
        originalLatencyMs: Number((result.originalLatencyMs ?? result.latencyMs) || 0),
        latencyMs: 0,
      };
    }
    stats.executionCount += 1;
    const remainingMs = Math.max(1, deadlineAt - Date.now());
    const promise = withToolDeadline(
      (signal) => executeConversationTool(name, args, { ...deps, signal }),
      Math.min(timeoutMs, remainingMs),
      name
    ).then((result) => ({
      ...result,
      prepared,
      reused: false,
      duplicateSuppressed: false,
      executed: true,
      originalLatencyMs: Number(result?.latencyMs || 0),
    }));
    cache.set(key, promise);
    return promise;
  };
  return { execute, stats };
}

function normalizedReferenceText(value) {
  return clean(value).toLowerCase().replace(/["”″']/g, " inch ").replace(/[^a-z0-9]+/g, " ").trim();
}

function mentionedApprovedHandles(message = "", manifest = {}) {
  const normalizedMessage = normalizedReferenceText(message);
  if (!normalizedMessage) return [];
  const sentence = ` ${normalizedMessage} `;
  return unique((manifest?.products || [])
    .filter((item) => item?.active !== false)
    .filter((item) => {
      const title = normalizedReferenceText(item?.title);
      const handle = normalizedReferenceText(item?.handle);
      const namedMattress = item?.catalogType === "mattress" && /^\d+ inch .+ mattress$/.test(title)
        ? title.replace(/ mattress$/, "")
        : null;
      return [title, handle, namedMattress].some((name) => name && sentence.includes(` ${name} `));
    })
    .map((item) => item.handle));
}

function singleSizeInMessage(message) {
  const sizes = unique(Array.from(clean(message).matchAll(/\b(split\s*head\s*(?:queen|king)|twin\s*xl|california\s*king|cal\s*king|split\s*king|twin|full(?!\s+(?:price|cost|total|setup|bundle|amount|package|quote|system|split)\b)|queen|king)\b/gi),
    ([size]) => size.replace(/\s+/g, " ")));
  return sizes.length === 1 ? sizes[0] : null;
}

function preparedSize(message = "", context = {}) {
  const explicitSize = singleSizeInMessage(message);
  if (explicitSize) return explicitSize;
  const state = compactConversationState(context);
  const configured = clean(
    context?.activeJourney?.activeConfiguration?.size ||
    context?.askSnoozerWorkingMemory?.activeDeal?.activeConfiguration?.size ||
    Object.values(state.preferences || {}).find((item) => item?.key === "size" && item?.status !== "removed")?.value
  );
  return configured || null;
}

function preparedMotionKey(message = "", context = {}) {
  const configured = clean(
    context?.activeJourney?.activeConfiguration?.motionKey ||
    context?.activeJourney?.activeConfiguration?.motionConfiguration ||
    context?.askSnoozerWorkingMemory?.activeDeal?.activeConfiguration?.motionKey ||
    context?.askSnoozerWorkingMemory?.activeDeal?.activeConfiguration?.motionConfiguration
  ).toLowerCase();
  if (configured) return configured;
  const normalized = normalizedReferenceText(message);
  if (/\bhalf split motion\b/.test(normalized)) return "half_split";
  if (/\bfull split motion\b/.test(normalized)) return "full_split";
  if (/\bstandard motion\b/.test(normalized)) return "standard";
  return null;
}

function requestsMattressOnly(message = "") {
  return /\b(?:mattress[- ]only|just (?:the )?mattress|only (?:the )?mattress|without (?:(?:the|a|an) )?(?:(?:motion|adjustable) )?base|skip (?:the )?(?:(?:motion|adjustable) )?base)\b/i.test(clean(message));
}

function explicitConfigurationQuote(message, handles, definitions) {
  if (handles.length !== 2 || requestsMattressOnly(message) ||
      !/\b(?:compatib\w*|work with|fits?|pair with|price|cost|quote|subtotal|how much)\b/i.test(message)) return null;
  const mattressHandle = handles.find((handle) => definitions.get(handle)?.catalogType === "mattress");
  const baseHandle = handles.find((handle) => definitions.get(handle)?.catalogType === "base");
  const size = singleSizeInMessage(message);
  if (!mattressHandle || !baseHandle || !size) return null;
  const explicitMotion = preparedMotionKey(message);
  const geometry = setupGeometry(configurationSize(size, explicitMotion || "none"));
  const motionKey = { standard: "standard", split_head: "half_split", split_king: "full_split" }[geometry];
  if (!motionKey || (explicitMotion && explicitMotion !== motionKey)) return null;
  return { mattressHandle, baseHandle, size, motionKey };
}

function preparedConfiguration(message = "", context = {}, manifest = {}, handles = [], mentionedHandles = []) {
  const definitions = new Map((manifest?.products || []).map((item) => [clean(item?.handle).toLowerCase(), item]));
  const exact = explicitConfigurationQuote(message, mentionedHandles.filter((handle) => handles.includes(handle)), definitions);
  if (exact) return exact;
  const preferredHandles = [...mentionedHandles.filter((handle) => handles.includes(handle)), ...handles];
  const mattressHandle = preferredHandles.find((handle) => definitions.get(handle)?.catalogType === "mattress") || null;
  const baseHandle = preferredHandles.find((handle) => definitions.get(handle)?.catalogType === "base") || null;
  const size = preparedSize(message, context);
  const motionKey = preparedMotionKey(message, context);
  const deal = context?.askSnoozerWorkingMemory?.activeDeal || {};
  const baseDecision = clean(
    context?.activeJourney?.activeConfiguration?.baseDecision ||
    deal?.activeConfiguration?.baseDecision ||
    deal?.baseDecision
  ).toLowerCase();
  const mattressOnly = baseDecision === "mattress_only" || requestsMattressOnly(message);
  if (mattressHandle && size && mattressOnly) {
    return { mattressHandle, baseHandle: null, size, motionKey: "none" };
  }
  return mattressHandle && baseHandle && size && motionKey
    ? { mattressHandle, baseHandle, size, motionKey }
    : null;
}

const POLICY_QUESTION_TERMS = {
  delivery: /\b(?:delivery|deliver(?:ed)?|shipping|white glove)\b/i,
  returns: /\b(?:returns|refunds?|sleep trial|trial period|return policy|exchange policy|(?:return|exchange) (?:it|the (?:bed|mattress|base)))\b/i,
  warranty: /\b(?:warranty|warranties)\b/i,
  financing: /\b(?:financing|payment plans?|monthly payments?|pay over time|apr)\b/i,
};

function preparedPolicyTopic(message) {
  const topics = Object.keys(POLICY_QUESTION_TERMS).filter((topic) => POLICY_QUESTION_TERMS[topic].test(message));
  return topics.length === 1 ? topics[0] : null;
}

function savedConfigurationReview(message, journey) {
  const config = journey?.activeConfiguration;
  if (!["cart", "checkout"].includes(journey?.currentSurface) &&
      !["cart", "checkout"].includes(journey?.previousSurface)) return null;
  if (!/\b(?:quote|ready|order|checkout|check out)\b/i.test(message) || !config?.size) return null;
  const product = productFor(config.productHandle);
  if (product?.merchandising.configurationReadiness !== "PENDING_VENDOR_CONFIGURATION_MAP" ||
      !savedComfortSelection(config, product.handle)) return null;
  return { mattressHandle: product.handle, baseHandle: config.baseHandle || null,
    size: config.size, motionKey: config.motionConfiguration || (config.baseHandle ? "standard" : "none") };
}

function amountKey(value) {
  if (value == null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount.toFixed(2) : null;
}

function dollarAmounts(value) {
  return [...clean(value).matchAll(/\$\s*([0-9][0-9,]*(?:\.\d{1,2})?)/g)]
    .map((match) => amountKey(match[1].replace(/,/g, "")))
    .filter(Boolean);
}

function statementAmounts(value) {
  const text = clean(value).toLowerCase();
  const amounts = new Set(dollarAmounts(text));
  for (const match of text.matchAll(/\b([0-9][0-9,]{2,})(?:\.\d{1,2})?\b/g)) {
    const amount = amountKey(match[1].replace(/,/g, ""));
    if (amount) amounts.add(amount);
  }
  const small = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
    seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  };
  for (const match of text.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s+(grand|thousand|hundred)\b/g)) {
    const multiplier = match[2] === "hundred" ? 100 : 1000;
    amounts.add(amountKey(small[match[1]] * multiplier));
  }
  return amounts;
}

function replyHasEvidence(reply, evidence) {
  const haystack = clean(reply).toLowerCase().replace(/\s+/g, " ");
  const needle = clean(evidence).toLowerCase().replace(/\s+/g, " ");
  return Boolean(needle && haystack.includes(needle));
}

function shopperHasEvidence(message, evidence) {
  const haystack = clean(message).toLowerCase().replace(/\s+/g, " ");
  const needle = clean(evidence).toLowerCase().replace(/\s+/g, " ");
  return Boolean(needle && haystack.includes(needle));
}

function commerceCards(toolResults = [], sourceTool = "") {
  const cards = [];
  for (const result of toolResults) {
    if (!result?.ok || (sourceTool && result.name !== sourceTool)) continue;
    if (result.name === "quote_configuration") {
      for (const item of result?.data?.items || []) {
        cards.push({
          tool: result.name,
          card: {
            ...item,
            exactVariantResolved: true,
            priceRange: {
              min: item?.price,
              max: item?.price,
              currencyCode: item?.currencyCode || result?.data?.currencyCode || "USD",
            },
          },
        });
      }
      continue;
    }
    if (!["discover_products", "get_live_commerce"].includes(result.name)) continue;
    for (const item of result?.data?.products || []) {
      cards.push({ tool: result.name, card: item?.commerce?.handle ? item.commerce : item });
    }
  }
  return cards;
}

function verifiedMonetaryClaim(claim = {}, toolResults = []) {
  const semantic = clean(claim.semantic);
  const expected = amountKey(claim.amount);
  const sourceTool = clean(claim.sourceTool);
  const sourceKey = clean(claim.sourceKey).toLowerCase();
  const currencyCode = clean(claim.currencyCode).toUpperCase();
  if (!expected || !sourceTool || !sourceKey || !currencyCode) return false;
  if (semantic === "verified_bundle_subtotal") {
    return toolResults.some((result) => (
      result?.ok && result.name === sourceTool && result.name === "quote_configuration" &&
      result?.data?.ok === true && (result?.data?.cartReady === true || result?.data?.status === "component_quote") &&
      amountKey(result?.data?.subtotal) === expected &&
      clean(result?.data?.currencyCode || "USD").toUpperCase() === currencyCode
    ));
  }
  return commerceCards(toolResults, sourceTool).some(({ card }) => {
    const handle = clean(card?.handle).toLowerCase();
    if (!handle || ![sourceKey, clean(claim.productHandle).toLowerCase()].filter(Boolean).includes(handle)) return false;
    if (clean(card?.currencyCode || card?.priceRange?.currencyCode || "USD").toUpperCase() !== currencyCode) return false;
    const exact = card?.exactVariantResolved === true && amountKey(card?.price) === expected;
    const starting = card?.pricingMode === "starting_at" && amountKey(card?.priceRange?.min) === expected;
    const product = exact || (
      amountKey(card?.priceRange?.min) === expected &&
      amountKey(card?.priceRange?.max) === expected
    );
    if (semantic === "verified_exact_variant_price") return exact;
    if (semantic === "verified_starting_at_price") return starting;
    return semantic === "verified_product_price" && product;
  });
}

function quoteNarration(response, toolResults, message) {
  if (!/\b(?:quote|price|pricing|cost|subtotal|how much)\b/i.test(message) || response.fallback?.used) return null;
  const claims = response.monetaryClaims.filter((claim) => clean(claim.currencyCode).toUpperCase() === "USD");
  const quoteByConfiguration = new Map(toolResults
    .filter(({ name, ok, data }) => ok && name === "quote_configuration" && clean(data?.currencyCode).toUpperCase() === "USD")
    .map(({ data }) => [`${data.productHandle}:${data.baseHandle}:${data.size}:${data.motionKey}`, data]));
  const quotes = [...quoteByConfiguration.values()].filter((quote) =>
    quote.ok || quote.missing?.includes("verified_comfort_configuration"));
  if (!quotes.length || quotes.length > 2) return null;
  const usd = (price) => new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(price) ? 0 : 2,
  }).format(price);
  const amounts = quotes.map((quote) => {
    const mattress = quote.items?.find((item) => item.handle === quote.productHandle);
    const title = mattress?.title || productFor(quote.productHandle)?.title;
    if (!title) return null;
    if (quote.ok) {
      const claimed = claims.some((claim) => claim.semantic === "verified_bundle_subtotal" &&
        claim.sourceTool === "quote_configuration" && amountKey(claim.amount) === amountKey(quote.subtotal) &&
        (claim.productHandle === quote.productHandle || (!claim.productHandle &&
          quotes.filter((candidate) => amountKey(candidate.subtotal) === amountKey(quote.subtotal)).length === 1)));
      if (claimed) return `The ${title}${quote.baseHandle ? " setup" : ""} subtotal is ${usd(quote.subtotal)}.`;
    }
    const base = quote.items?.find((item) => item.handle === quote.baseHandle);
    const priced = (item) => item && claims.some((claim) =>
      ["verified_exact_variant_price", "verified_product_price"].includes(claim.semantic) &&
      [claim.productHandle, claim.sourceKey].includes(item.handle) && amountKey(claim.amount) === amountKey(item.price));
    if (!priced(mattress)) return null;
    return `The ${title} is ${usd(mattress.price)}${priced(base) ? `, and the base is ${usd(base.price)}` : ""}.`;
  });
  if (amounts.some((amount) => !amount)) return null;
  const caveat = quotes.some((quote) => quote.missing?.includes("verified_comfort_configuration"))
    ? "We still need to verify the exact firmness choices before ordering."
    : "See the breakdown on screen for what’s included.";
  const baseIsSeparate = /\b(?:included|comes? with)\b/i.test(message) && quotes.every((quote) => quote.baseHandle);
  return [...(baseIsSeparate ? ["The base is priced separately."] : []), ...amounts, caveat].join(" ");
}

function validateReplyMonetaryClaims(response = {}, toolResults = [], message = "") {
  const errors = [];
  const reply = clean(response?.reply);
  const replyAmounts = dollarAmounts(reply);
  const claims = Array.isArray(response?.monetaryClaims) ? response.monetaryClaims : [];
  const currentMessageAmounts = statementAmounts(message);
  const verifiedKinds = new Set([
    "verified_product_price", "verified_starting_at_price", "verified_exact_variant_price", "verified_bundle_subtotal",
  ]);
  for (const amount of replyAmounts) {
    if (!claims.some((claim) => amountKey(claim?.amount) === amount)) errors.push(`money_provenance_missing:${amount}`);
  }
  for (const claim of claims) {
    const semantic = clean(claim?.semantic);
    const amount = amountKey(claim?.amount);
    if (!amount) {
      errors.push("money_amount_invalid");
      continue;
    }
    if (!replyAmounts.includes(amount) || !replyHasEvidence(reply, claim?.evidence) || !dollarAmounts(claim?.evidence).includes(amount)) {
      errors.push(`money_reply_evidence_missing:${amount}`);
      continue;
    }
    if (verifiedKinds.has(semantic)) {
      if (!verifiedMonetaryClaim(claim, toolResults)) errors.push(`price_not_grounded:${amount}`);
      continue;
    }
    if (["shopper_budget", "hypothetical_spending_example"].includes(semantic)) {
      const shopperEvidence = clean(claim?.shopperEvidence);
      const replyEvidence = clean(claim?.evidence);
      if (
        clean(claim?.productHandle) || clean(claim?.sourceTool) || clean(claim?.sourceKey) ||
        !shopperHasEvidence(message, shopperEvidence) ||
        !statementAmounts(shopperEvidence).has(amount) ||
        !currentMessageAmounts.has(amount) ||
        !/\b(?:budget|maximum|under|below|up to|spend|range|target|cap|limit|hypothetical)\b/i.test(replyEvidence) ||
        /\b(?:costs?|priced|price is|sells? for)\b/i.test(replyEvidence)
      ) {
        errors.push(`budget_not_grounded:${amount}`);
      } else if (
        semantic === "hypothetical_spending_example" &&
        !/\b(?:what if|would|could|suppose|hypothetical|if i|if we)\b/i.test(message)
      ) {
        errors.push(`hypothetical_not_grounded:${amount}`);
      }
      continue;
    }
    if (semantic === "suggested_budget_threshold") {
      const evidence = clean(claim?.evidence);
      if (
        clean(claim?.productHandle) || clean(claim?.sourceTool) || clean(claim?.sourceKey) || clean(claim?.shopperEvidence) ||
        !/\b(?:budget|maximum|under|below|up to|spend|range|target|cap)\b/i.test(evidence) ||
        /\b(?:costs?|priced|price is|sells? for)\b/i.test(evidence)
      ) {
        errors.push(`suggested_budget_invalid:${amount}`);
      }
      continue;
    }
    errors.push(`${semantic === "unverified_product_price" ? "price_not_grounded" : "money_semantic_invalid"}:${amount}`);
  }
  return unique(errors);
}

function toolTelemetrySummary(result = {}) {
  const data = result?.data || {};
  if (result?.name === "discover_products") {
    return {
      productCount: Array.isArray(data.products) ? data.products.length : 0,
      productHandles: (data.products || []).map((item) => item?.handle || item?.commerce?.handle).filter(Boolean).slice(0, 6),
      limitationCount: Array.isArray(data.limitations) ? data.limitations.length : 0,
    };
  }
  if (result?.name === "get_product_facts") {
    return { productFactCount: Array.isArray(data.productFacts) ? data.productFacts.length : 0 };
  }
  if (result?.name === "get_live_commerce") {
    return {
      productCount: Array.isArray(data.products) ? data.products.length : 0,
      missingCount: Array.isArray(data.missingHandles) ? data.missingHandles.length : 0,
    };
  }
  if (result?.name === "quote_configuration") {
    return { status: data.status || null, cartReady: data.cartReady === true };
  }
  return null;
}

function hasUsableNonDiscoveryEvidence(result = {}) {
  if (!result?.ok) return false;
  const data = result.data || {};
  if (["get_policy", "get_rewards", "get_cart"].includes(result.name)) return Object.keys(data).length > 0;
  if (result.name === "quote_configuration") return Boolean(data.status || data.compatibility?.status);
  if (result.name === "get_live_commerce") return Array.isArray(data.products) && data.products.length > 0;
  if (result.name === "get_product_facts") return Array.isArray(data.productFacts) && data.productFacts.length > 0;
  return false;
}

async function runSnoozerConversationCore({
  requestId, message = "", history = [], context = {}, event = null, identity = null, source = "", websiteProductHandle,
  shopify, rewardsService = null, log = () => {}, runtime = callOpenAIResponses,
  env = process.env, toolOverrides = {}, remainingTimeMs = null,
} = {}) {
  const startedAt = Date.now();
  const config = getConversationCoreConfig(env);
  const lambdaBudgetMs = remainingTimeMs !== null && remainingTimeMs !== undefined && Number.isFinite(Number(remainingTimeMs))
    ? Math.max(0, Number(remainingTimeMs) - 5000)
    : Number.MAX_SAFE_INTEGER;
  const deadlineAt = startedAt + Math.min(config.totalTimeoutMs, lambdaBudgetMs);
  if (config.model !== EXPECTED_MODEL) {
    const error = new Error(`Conversation Core requires ${EXPECTED_MODEL}; configured model is ${config.model || "missing"}.`);
    error.code = "CONVERSATION_CORE_MODEL_MISMATCH";
    throw error;
  }
  if (lambdaBudgetMs < RESPONSE_RESERVE_MS + 750) {
    return fallbackResult("lambda_deadline_insufficient", [], [], config, startedAt);
  }
  if (!circuitAvailable(config)) return fallbackResult("model_circuit_open", [], [], config, startedAt);

  const websiteAssessment = isWebsiteAssessmentSource(source);
  let academyGuidance;
  let academyDiagnostics = null;
  const academyMode = getAcademyMode(env);
  if (!websiteAssessment && academyMode === "off") academyDiagnostics = { mode: "off", status: "disabled", bytes: 0 };
  if (!websiteAssessment && academyMode !== "off") {
    const academyStarted = performance.now();
    try {
      const priorMessage = normalizedConversationHistory(history, context.recentConversation, message)
        .findLast(({ role }) => role === "user")?.content;
      const select = toolOverrides.selectAcademyGuidance || (academyMode === "hybrid" ?
        require("./academyCandidate").selectAcademyCandidate : selectAcademyGuidance);
      academyGuidance = select({ message, journey: context.activeJourney, priorMessage });
      academyDiagnostics = { mode: academyMode, version: academyGuidance.version, lessonIds: academyGuidance.entries.map(({ id }) => id),
        bytes: academyGuidance.entries.length ? Buffer.byteLength(JSON.stringify(academyGuidance)) : 0,
        status: academyGuidance.entries.length ? "selected" : "no_match",
        selection: academyGuidance.diagnostics || null };
    } catch {
      academyDiagnostics = { mode: academyMode, status: "unavailable" };
    }
    academyDiagnostics.ms = Math.round((performance.now() - academyStarted) * 1000) / 1000;
  }
  const manifest = websiteAssessment ? websiteManifest : (toolOverrides.manifest || loadShowroomManifest());
  const toolDependencies = {
    event, identity, shopify, rewardsService, manifest, confirmedConfiguration: context.activeJourney?.activeConfiguration, ...toolOverrides,
    ...(websiteAssessment ? {
      websiteAssessment, manifest,
      getShowroomCommerceCatalog: getWebsiteMattressCatalog,
      loadTrustedAdvisorFactPack: getWebsiteProductFacts,
    } : {}),
  };
  const toolDefinitions = websiteAssessment
    ? conversationToolDefinitions.filter(({ name }) => WEBSITE_TOOL_NAMES.includes(name))
    : conversationToolDefinitions;
  const instructions = buildCoreInstructions(websiteAssessment);
  const toolResults = [];
  let toolExecutionMs = 0;
  const toolExecutor = createRequestToolExecutor({
    deps: toolDependencies,
    deadlineAt,
  });
  const rejected = new Set(compactConversationState(context).rejectedProductHandles || []);
  const explicitPods = websiteAssessment ? [] : mentionedPodDisplays(message, manifest);
  const candidateClarification = !websiteAssessment && clarifiableRestTest(context.activeJourney,
    context.snoozerConversationState?.restTestClarification, explicitPods.map(({ podId }) => podId));
  const restTestClarification = candidateClarification && !rejected.has(candidateClarification.productHandle) ? candidateClarification : null;
  const clarifyRestTest = restTestClarification?.state === "unaddressed" && isSimpleRestTestNextStep(message);
  const testedProduct = clean(context.activeJourney?.restTestState?.productHandle);
  const postRestTestGuidance = !websiteAssessment && testedProduct && asksForRestTestFollowUp(message);
  const historicalProductRecall = /\b(?:original|originally|assessment)\b.*\b(?:recommend|recommended|recommendation|suggested)\b|\b(?:recommend|recommended|recommendation|suggested)\b.*\b(?:original|originally|assessment)\b/i.test(message);
  const canonical = context.activeJourney?.canonicalRecommendation || context.canonicalRecommendation;
  const canonicalRecommendationHandles = historicalProductRecall || postRestTestGuidance ? [
    canonical?.primaryMattressHandle,
    ...(postRestTestGuidance ? [canonical?.baseHandle] : [context.canonicalRecommendation?.primaryMattressHandle]),
  ] : [];
  const returningRecall = /\b(?:pick up|left off|what did i (?:already )?(?:try|test)|resume)\b/i.test(message);
  const skipPreparedProductEvidence = !websiteAssessment && (clarifyRestTest ||
    (isSessionProcessGuidance(message) && !postRestTestGuidance && !returningRecall));
  const asksAboutDisplay = /\b(?:pod\s*-?\s*[1-6]|(?:am|are) (?:i|we) testing|this (?:pod|exact setup)|which (?:base|mattress) is installed|moved to)\b/i.test(message);
  const referencedPod = asksAboutDisplay && !websiteAssessment
    ? resolveShowroomPodContext(context?.activeJourney?.currentPod?.podId, manifest) : null;
  const quoteDisplay = explicitPods.length === 1 ? explicitPods[0] : explicitPods.length === 0 ? referencedPod : null;
  const choiceReview = !websiteAssessment && /\b(?:sav(?:e|ed)|select(?:ed|ion)|chos[en]+|favorite|decid(?:e|ed))\b/i.test(message);
  const savedChoiceHandles = choiceReview ? savedProductHandles(context.activeJourney || {}) : [];
  const selectedChoice = choiceReview ? readShopperSelection(context.activeJourney || {}) : null;
  const savedReview = websiteAssessment ? null : savedConfigurationReview(message, context.activeJourney);
  const recalledTests = returningRecall ? confirmedPodTests(context.activeJourney).map(({ productHandle }) => productHandle) : [];
  const mentionedHandles = mentionedApprovedHandles(message, manifest);
  const comparesMattresses = mentionedHandles.filter((handle) =>
    manifest.products.some((product) => product.handle === handle && product.catalogType === "mattress")).length > 1;
  const explicitSize = singleSizeInMessage(message);
  const splitHeadBase = !websiteAssessment && !requestsMattressOnly(message) && setupGeometry(explicitSize) === "split_head" &&
    /\b(?:base|motion|head up|heads? (?:moves?|movement|rise|raises?|adjust\w*))\b/i.test(message)
    ? motionBasesFor("split_head")[0]?.handle
    : null;
  const preparedHandles = websiteAssessment ? [] : unique([
    savedReview?.mattressHandle,
    savedReview?.baseHandle,
    referencedPod?.displayMattressHandle,
    referencedPod?.baseHandle,
    ...explicitPods.flatMap((pod) => [pod.displayMattressHandle, pod.baseHandle]),
    selectedChoice?.productHandle,
    ...savedChoiceHandles.slice(-2),
    ...recalledTests,
    referencedPod || postRestTestGuidance ? testedProduct : null,
    ...mentionedHandles,
    splitHeadBase,
    ...canonicalRecommendationHandles,
    ...existingReferenceHandles(context),
  ])
    .filter((handle) => historicalProductRecall || recalledTests.includes(handle) || !rejected.has(handle))
    .slice(0, skipPreparedProductEvidence ? 0 : 4);
  const activeSize = preparedSize(message, context);
  const requestsDisplayQuote = quoteDisplay?.baseHandle && !requestsMattressOnly(message) && /\b(?:quote|add|price|buy|order|cost|how much)\b/i.test(message)
    && (explicitPods.length === 1 || /\b(?:this|exact|pod)\b/i.test(message)) && !mentionedHandles.length;
  const activeConfiguration = explicitPods.length > 1 || comparesMattresses ? null : requestsDisplayQuote ? {
    mattressHandle: quoteDisplay.displayMattressHandle, baseHandle: quoteDisplay.baseHandle,
    size: quoteDisplay.displayedSize, motionKey: { split_head: "half_split", split_king: "full_split", standard: "standard" }[quoteDisplay.geometry],
  } : savedReview || preparedConfiguration(message, context, manifest, preparedHandles, mentionedHandles);
  const policyTopic = !websiteAssessment && !clarifyRestTest ? preparedPolicyTopic(message) : null;
  const preparedRequests = [
    ...(policyTopic ? [["get_policy", { topic: policyTopic, question: message }]] : []),
    ...(preparedHandles.length ? [
      ["get_product_facts", {
        productHandles: preparedHandles,
        factClasses: ["product_features", "comfort", "support", "temperature", "partner_fit"],
      }],
      ...(activeConfiguration ? [["quote_configuration", activeConfiguration]] : activeSize && !isSessionProcessGuidance(message) ? [["get_live_commerce", {
        productHandles: preparedHandles,
        size: activeSize,
        motionKey: null,
      }]] : []),
    ] : []),
  ];
  let preparedEvidence = [];
  if (preparedRequests.length) {
    const preparedStartedAt = Date.now();
    const preparedBudgetMs = Math.max(1, Math.min(8000, deadlineAt - Date.now() - RESPONSE_RESERVE_MS));
    const preparedResults = await Promise.all(preparedRequests.map(([name, args]) => (
      toolExecutor.execute(name, args, { prepared: true, timeoutMs: preparedBudgetMs })
    )));
    toolResults.push(...preparedResults);
    preparedEvidence = preparedResults.filter((result) => result.ok).map((result) => JSON.parse(toolOutputForModel(result)));
    toolExecutionMs += Date.now() - preparedStartedAt;
  }
  const preModelMs = Date.now() - startedAt;
  const envelope = buildConversationEnvelope({ message, context, history, manifest, preparedEvidence, websiteAssessment, websiteProductHandle, academyGuidance });
  const journeyHandles = journeyReferenceHandles(envelope.journey);
  const validationManifest = envelope.historicalProducts?.length
    ? { ...manifest, products: [...manifest.products, ...envelope.historicalProducts] } : manifest;
  const input = [{ role: "user", content: JSON.stringify(envelope) }];
  const modelCalls = [];
  let toolRounds = 0;
  let totalToolCalls = 0;
  let finalValidation = null;
  let failureReason = null;
  let recoveryAttempts = 0;
  let recoveryKind = null;
  let provenanceMetadataRepairs = 0;
  let validationMs = 0;
  let productHydrationMs = 0;
  let transportFailure = null;
  try {
    while (modelCalls.length < config.maxToolRounds + 2) {
      const remaining = deadlineAt - Date.now();
      if (remaining < RESPONSE_RESERVE_MS + 500) { failureReason = "conversation_core_deadline"; break; }
      const modelStartedAt = Date.now();
      const response = await runtime({
        reqId: `${requestId || "conversation_core"}_${modelCalls.length + 1}`,
        model: config.model,
        reasoningEffort: config.reasoningEffort,
        serviceTier: websiteAssessment ? null : config.serviceTier,
        instructions: clarifyRestTest
          ? `${instructions} For this turn return responseMode clarification. Acknowledge the conflicting feedback and ask exactly one focused question about what felt uncomfortable. Use no product recommendations, product cards, decisions, or actions.`
          : instructions,
        input,
        tools: toolDefinitions,
        text: {
          verbosity: "low",
          format: { type: "json_schema", name: "snoozer_conversation_response", strict: true, schema: snoozerConversationModelSchema },
        },
        maxOutputTokens: 1800,
        timeoutMs: Math.min(config.modelTimeoutMs, Math.max(500, remaining - RESPONSE_RESERVE_MS)),
        deadlineAt,
        telemetryContext: {
          circuitState: modelCircuit.openedAt ? "open" : modelCircuit.failures ? "degraded" : "closed",
          verifiedRetrievalCompleted: toolResults.some((result) => result?.ok),
          consequentialActionStarted: false,
          recoveryResult: recoveryAttempts ? "correction_in_progress" : null,
        },
        parallelToolCalls: true,
        store: false,
      });
      const modelCall = { ...response, latencyMs: Date.now() - modelStartedAt };
      modelCalls.push(modelCall);
      noteModelSuccess();
      if (response.functionCalls.length) {
        modelCall.continuation = "tool_requests";
        if (toolRounds >= config.maxToolRounds) { failureReason = "tool_round_limit"; break; }
        if (totalToolCalls + response.functionCalls.length > config.maxToolCalls) { failureReason = "tool_call_limit"; break; }
        toolRounds += 1;
        totalToolCalls += response.functionCalls.length;
        input.push(...response.output);
        const toolBudgetMs = Math.max(1, Math.min(8000, deadlineAt - Date.now() - RESPONSE_RESERVE_MS));
        const toolRoundStartedAt = Date.now();
        const results = await Promise.all(response.functionCalls.map((call) => (
          toolExecutor.execute(call.name, call.arguments, { timeoutMs: toolBudgetMs })
        )));
        toolExecutionMs += Date.now() - toolRoundStartedAt;
        toolResults.push(...results.map((result) => ({ ...result, afterModelCall: modelCalls.length })));
        response.functionCalls.forEach((call, index) => input.push({
          type: "function_call_output", call_id: call.callId, output: toolOutputForModel(results[index]),
        }));
        continue;
      }
      const validationStartedAt = Date.now();
      const validationOptions = {
        message,
        groundedProductHandles: unique(toolResults.flatMap(groundedHandlesFromToolResult)),
        existingReferenceHandles: unique([...existingReferenceHandles(context), ...journeyHandles]),
        rejectedProductHandles: compactConversationState(context).rejectedProductHandles,
        successfulTools: toolResults.filter((result) => result.ok).map((result) => result.name),
        successfulToolResults: toolResults.filter((result) => result.ok),
        showroomDisplayIds: (envelope.showroomDisplays || []).map(({ podId }) => podId),
        manifest: validationManifest,
        websiteAssessment,
      };
      finalValidation = validateConversationResponse(response.text, validationOptions);
      const provenanceErrors = unique(finalValidation.errors).filter((error) => /^claim_source_(?:missing|invalid):/.test(error));
      if (provenanceErrors.length) {
        const repaired = repairClaimSourceMetadata(finalValidation.value, toolResults, provenanceErrors, manifest);
        if (repaired.repairCount > 0) {
          provenanceMetadataRepairs += repaired.repairCount;
          finalValidation = validateConversationResponse(repaired.value, validationOptions);
        }
      }
      if (
        finalValidation.value?.fallback?.used === true &&
        toolResults.some(hasUsableNonDiscoveryEvidence)
      ) {
        finalValidation.value.fallback = { used: false, reason: null };
        finalValidation.value.responseMode = "answer";
        finalValidation.value.state = "speaking";
        finalValidation.value.priority = "normal";
        finalValidation.value.ttlMs = 5000;
      }
      const responseText = websiteAssessment ? clean(finalValidation.value?.reply) : clean(response.text);
      const assessmentHistory = websiteAssessment
        ? /\b(?:based on|from|you completed|you saved) (?:your|the) (?:snooze |sleep )?assessment\b/i
        : /\b(?:your|the) assessment\b|originally recommended from your assessment/i;
      const hasRecordedAssessment = context.assessment || (!websiteAssessment && Object.keys(context.activeJourney?.assessmentContext || {}).length > 0);
      if (!hasRecordedAssessment && assessmentHistory.test(responseText)) finalValidation.errors.push("fabricated_assessment_history");
      if (websiteAssessment && /https?:\/\/|\bwww\./i.test(responseText)) finalValidation.errors.push("use_structured_navigation");
      if (/\bi(?:(?:'ve|’ve| have)\s+|\s+)(?:just\s+)?(?:added\b[^.!?\n]{0,120}\bto your cart|applied\b[^.!?\n]{0,100}\b(?:reward|discount|code)|placed\s+(?:your|the) order|completed\s+(?:your|the) checkout)/i.test(clean(finalValidation.value?.reply))) {
        finalValidation.errors.push("unconfirmed_commerce_action");
      }
      if (/\b(?:will|guaranteed to) cure\b/i.test(responseText)) finalValidation.errors.push("medical_guarantee");
      finalValidation.errors.push(...validateReplyMonetaryClaims(finalValidation.value, toolResults, message));
      validationMs += Date.now() - validationStartedAt;
      const discoveredProducts = toolResults
        .filter((result) => result?.ok && result?.name === "discover_products")
        .flatMap((result) => result?.data?.products || []);
      if (finalValidation.value?.fallback?.used === true && discoveredProducts.length > 0) {
        finalValidation.errors.push("fallback_contradicts_grounded_products");
      }
      if (clarifyRestTest && (finalValidation.value?.responseMode !== "clarification" ||
          finalValidation.value?.productHandles?.length || finalValidation.value?.decisions?.length ||
          finalValidation.value?.actionProposals?.length || (finalValidation.value?.reply?.match(/\?/g) || []).length !== 1)) {
        finalValidation.errors.push("rest_test_clarification_required");
      }
      finalValidation.valid = finalValidation.errors.length === 0;
      if (!finalValidation.valid) {
        const monetaryErrors = unique(finalValidation.errors).filter((error) => (
          /^(?:price_not_grounded|money_|budget_|hypothetical_|suggested_budget_)/.test(error)
        ));
        if (
          monetaryErrors.length &&
          recoveryAttempts < 1 &&
          modelCalls.length < config.maxToolRounds + 1 &&
          deadlineAt - Date.now() >= 3000
        ) {
          recoveryAttempts += 1;
          recoveryKind = "monetary_claim_correction";
          modelCall.continuation = recoveryKind;
          input.push(...response.output);
          input.push({
            role: "user",
            content: `Correction required: ${monetaryErrors.join(", ")}. Rebuild the answer using the authoritative commerce evidence already supplied. Every dollar amount needs accurate monetaryClaims provenance. Do not relabel a product price as a budget or hypothetical amount. Omit any unsupported amount, preserve valid guidance and state proposals only if still supported, and return the strict structured response without requesting another tool unless evidence is actually missing.`,
          });
          continue;
        }
        const provenanceErrors = unique(finalValidation.errors).filter((error) =>
          /^claim_source_(?:missing|invalid):/.test(error) || (postRestTestGuidance && /^product_not_(?:grounded|approved):/.test(error)));
        if (
          provenanceErrors.length &&
          toolResults.some(hasUsableNonDiscoveryEvidence) &&
          recoveryAttempts < 1 &&
          modelCalls.length < config.maxToolRounds + 1 &&
          deadlineAt - Date.now() >= 3000
        ) {
          recoveryAttempts += 1;
          recoveryKind = "claim_provenance_correction";
          modelCall.continuation = recoveryKind;
          const sourceHints = claimSourceHints(toolResults);
          input.push(...response.output);
          input.push({
            role: "user",
            content: `Correction required: ${provenanceErrors.join(", ")}. Rebuild the answer using only the authoritative evidence already supplied. Every non-general claim must use the successful source tool and one of these exact allowed source keys: ${sourceHints || "none"}. For product-specific claims, prefer that product's exact handle. Compatibility claims require quote_configuration evidence for the exact mattress, base, size, and motion. Remove unsupported products from the reply and structured references. Keep the recorded feedback and the practical next step. Do not invent a source key, product fact, compatibility result, price, or availability. Return the strict structured response.`,
          });
          continue;
        }
        if (
          finalValidation.errors.includes("fallback_contradicts_grounded_products") &&
          modelCalls.length < config.maxToolRounds + 1 &&
          deadlineAt - Date.now() >= 2500
        ) {
          modelCall.continuation = "discovery_correction";
          input.push(...response.output);
          input.push({
            role: "user",
            content: "Correction required: discover_products returned approved eligible products. Do not use a no-products fallback. Answer from the verified fields already supplied, keep unknown details unknown, and return the strict structured response.",
          });
          continue;
        }
        noteModelFailure(config);
        failureReason = `response_validation:${unique(finalValidation.errors).join(",")}`;
        break;
      }
      const validated = finalValidation.value;
      const narration = websiteAssessment ? null : quoteNarration(validated, toolResults, message);
      const chips = shopperWantsTime(message) ? validated.chips.filter((chip) =>
        !/^\/(?:cart|checkout)(?:[/?#]|$)/i.test(clean(chip.target))) : validated.chips;
      const clarificationUpdate = validateRestTestClarification(restTestClarification, validated.restTestClarification, message)
        || (clarifyRestTest ? { testKey: restTestClarification.testKey, state: "question_asked" } : null);
      const hydrationStartedAt = Date.now();
      const productResult = await responseProducts(validated, toolResults, manifest, { shopify, context, message, journeyHandles, websiteAssessment });
      productHydrationMs += Date.now() - hydrationStartedAt;
      const finalTelemetry = telemetry({
        config, modelCalls, toolResults, toolRounds, totalToolCalls, startedAt, finalValidation,
        recoveryAttempts, recoverySucceeded: recoveryAttempts > 0, preModelMs, validationMs, productHydrationMs, toolExecutionMs,
        recoveryKind,
        toolExecutionStats: toolExecutor.stats,
      });
      finalTelemetry.academy = academyDiagnostics;
      finalTelemetry.cardPresentation = productResult.presentation;
      finalTelemetry.cardEnrichment = productResult.enrichment;
      finalTelemetry.provenanceMetadataRepairs = provenanceMetadataRepairs;
      finalTelemetry.preparedContext = {
        enabled: preparedRequests.length > 0,
        skippedReason: clarifyRestTest ? "rest_test_clarification" : skipPreparedProductEvidence ? "session_process_guidance" : null,
        handles: preparedHandles,
        size: activeSize,
        configurationPrepared: Boolean(activeConfiguration),
        tools: toolResults.filter((result) => result.prepared).map((result) => ({ name: result.name, ok: result.ok, latencyMs: result.latencyMs })),
        ok: toolResults.filter((result) => result.prepared).every((result) => result.ok),
        latencyMs: Math.max(0, ...toolResults.filter((result) => result.prepared).map((result) => Number(result.latencyMs || 0))),
      };
      return {
        ok: true,
        status: validated.fallback.used ? "fallback" : "answered",
        ...validated,
        ...(narration ? { speech: narration, captions: narration } : {}),
        chips,
        restTestClarification: clarificationUpdate,
        products: productResult.products,
        actions: websiteAssessment
          ? websiteNavigationActions(validated.actionProposals, toolResults)
          : validatedActions(validated, toolResults, message),
        ...(websiteAssessment ? { chips: chips.filter((chip) => chip.type === "prompt" && !chip.target) } : {}),
        quote: latestCompleteQuote(toolResults),
        toolResults,
        stateValidation: finalValidation.stateValidation,
        telemetry: finalTelemetry,
      };
    }
  } catch (error) {
    noteModelFailure(config);
    transportFailure = error?.openaiFailure || null;
    failureReason = transportFailure?.kind === "upstream_quota_exhausted"
      ? transportFailure.kind
      : clean(error?.code || error?.message || "model_failure");
    log("ask-snoozer.conversation-core", "model_failure", { requestId, failureReason, model: config.model, transportFailure });
  }
  const result = fallbackResult(
    failureReason || "conversation_core_failure", toolResults, modelCalls, config, startedAt,
    finalValidation, toolRounds, totalToolCalls, recoveryAttempts, {
      preModelMs, validationMs, productHydrationMs, toolExecutionMs, transportFailure,
      recoveryKind,
      toolExecutionStats: toolExecutor.stats,
    }
  );
  result.telemetry.academy = academyDiagnostics;
  return result;
}

function telemetry({
  config, modelCalls, toolResults, toolRounds, totalToolCalls, startedAt, finalValidation,
  fallbackReason = null, recoveryAttempts = 0, recoverySucceeded = false,
  recoveryKind = null,
  preModelMs = 0, validationMs = 0, productHydrationMs = 0, toolExecutionMs = 0, transportFailure = null,
  toolExecutionStats = {},
}) {
  const retrievalWorkMs = toolResults
    .filter((result) => result?.executed !== false)
    .reduce((sum, result) => sum + Number(result.originalLatencyMs ?? result.latencyMs ?? 0), 0);
  return {
    coreVersion: CONVERSATION_CORE_VERSION, mode: config.mode, model: config.model, reasoningEffort: config.reasoningEffort,
    modelCallCount: modelCalls.length, modelMs: modelCalls.reduce((sum, call) => sum + call.latencyMs, 0),
    modelRounds: modelCalls.map((call, index) => ({
      sequence: index + 1,
      latencyMs: call.latencyMs,
      serviceTier: call.raw?.service_tier || null,
      continuation: call.continuation || null,
    })),
    toolRounds,
    toolCallCount: totalToolCalls,
    toolProposalCount: Number(toolExecutionStats.proposalCount || totalToolCalls),
    toolExecutionCount: Number(toolExecutionStats.executionCount || 0),
    duplicateCallsAvoided: Number(toolExecutionStats.duplicateCallsAvoided || 0),
    preparedEvidenceHits: Number(toolExecutionStats.evidenceReuseHits || 0),
    tools: toolResults.map((result) => ({
      name: result.name,
      ok: result.ok,
      latencyMs: result.latencyMs,
      originalLatencyMs: result.originalLatencyMs ?? result.latencyMs,
      evidenceStatus: result.evidenceStatus || (result.ok ? "verified" : "failed"),
      errorType: result.ok ? null : result.errorType || "unknown",
      retryable: result.retryable === true,
      prepared: result.prepared === true,
      afterModelCall: result.afterModelCall ?? null,
      reused: result.reused === true,
      duplicateSuppressed: result.duplicateSuppressed === true,
      error: result.ok ? null : result.error,
      summary: result.ok ? toolTelemetrySummary(result) : null,
    })),
    retrievalMs: toolExecutionMs,
    retrievalWallMs: toolExecutionMs,
    retrievalWorkMs,
    totalMs: Date.now() - startedAt, usage: aggregateUsage(modelCalls),
    lifecycle: {
      preModelMs,
      toolExecutionMs,
      validationMs,
      productHydrationMs,
      postModelMs: Math.max(0, Date.now() - startedAt - modelCalls.reduce((sum, call) => sum + call.latencyMs, 0)),
    },
    transportFailure,
    validationErrors: finalValidation?.errors || [],
    acceptedStateProposals: finalValidation ? finalValidation.stateValidation.acceptedPreferenceCount + finalValidation.stateValidation.acceptedDecisionCount : 0,
    rejectedStateProposals: finalValidation ? finalValidation.stateValidation.rejectedPreferences.length + finalValidation.stateValidation.rejectedDecisions.length : 0,
    fallbackReason,
    recovery: {
      attempted: recoveryAttempts > 0,
      attempts: recoveryAttempts,
      succeeded: recoverySucceeded === true,
      kind: recoveryAttempts > 0 ? recoveryKind || "model_correction" : null,
    },
  };
}

function fallbackResult(reason, toolResults, modelCalls, config, startedAt, finalValidation = null, toolRounds = 0, totalToolCalls = 0, recoveryAttempts = 0, extraTelemetry = {}) {
  const reply = safeFallback({ reason, toolResults });
  const verifiedProducts = toolResults
    .filter((result) => result?.ok && ["discover_products", "get_live_commerce"].includes(result.name))
    .flatMap((result) => result?.data?.products || [])
    .map((item) => item?.commerce || item)
    .filter((item) => item?.handle)
    .slice(0, 2);
  return {
    ok: false, status: "fallback", reply, speech: reply, captions: reply, state: "warning", priority: "high", ttlMs: 7000,
    responseMode: "safe_fallback", productHandles: verifiedProducts.map((item) => item.handle), products: verifiedProducts, chips: [], actionProposals: [], actions: [], preferences: [], decisions: [], references: {}, claims: [], monetaryClaims: [],
    fallback: { used: true, reason }, quote: null, toolResults, stateValidation: finalValidation?.stateValidation || null,
    telemetry: telemetry({
      config, modelCalls, toolResults, toolRounds, totalToolCalls, startedAt, finalValidation,
      fallbackReason: reason, recoveryAttempts, recoverySucceeded: false, ...extraTelemetry,
    }),
  };
}

module.exports = {
  CONVERSATION_CORE_VERSION,
  EXPECTED_MODEL,
  buildConversationEnvelope,
  buildCoreInstructions,
  compactSessionPrep,
  compactRestTestState,
  cardPresentationPolicy,
  composeTrustedAdvisorResponse,
  getConversationCoreConfig,
  isConversationCoreActive,
  isSessionProcessGuidance,
  loadTrustedAdvisorFactPack,
  parseTrustedAdvisorComposition,
  planTrustedAdvisorTurnWithModel,
  responseProducts,
  runSnoozerConversationCore,
  validateReplyMonetaryClaims,
  withToolDeadline,
};
