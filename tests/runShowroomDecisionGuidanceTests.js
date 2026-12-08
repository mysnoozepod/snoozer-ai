const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { runSnoozerConversationCore } = require("../services/askSnoozerModelCore");
const { applyConversationState } = require("../services/askSnoozerConversationState");
const { buildAskJourneyPayload } = require("../services/activeJourney");
const { productFor } = require("../shared/merchandising.mjs");

const live = process.argv.includes("--live");
const requestId = "phase3-guidance-" + randomUUID();
const foam = "12-inch-memory-foam-mattress";
const hybrid = "12-inch-hybrid-mattress";
const base = "flex-l-adjustable-base";
const dual = "12-inch-dual-comfort-mattress";
const fixtureTime = "2026-12-07T15:10:00.000Z";

function response(reply, fields = {}) {
  return {
    reply, responseMode: "answer", restTestClarification: null, productHandles: [], chips: [], actionProposals: [],
    preferences: [], decisions: [],
    references: { presentedProductHandles: [], comparisonProductHandles: [], lastDiscussedProductHandle: null, lastDiscussedBaseHandle: null },
    claims: [], monetaryClaims: [], fallback: { used: false, reason: null },
    ...fields,
  };
}

const fixtureProducts = [foam, hybrid, base, dual].map((handle) => {
  const product = productFor(handle);
  return { id: product.productGid, handle, title: product.title, variants: product.variants.map((variant) => ({
    id: variant.variantGid, title: variant.size, available: true, price: 1200, currencyCode: "USD",
    selectedOptions: [{ name: "Size", value: variant.size }],
  })) };
});

async function main() {
  let products = fixtureProducts;
  if (live) {
    assert.ok(process.env.OPENAI_API_KEY || process.env.OPENAI_SECRET_ID, "Use the configured Snoozer OpenAI integration.");
    const source = await fetch("https://u6zcsiqgj0.execute-api.us-east-1.amazonaws.com/prod/shopify/showroom/catalog", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(20000),
    });
    assert.equal(source.status, 200);
    ({ catalog: { products } } = await source.json());
  }
  const shopify = { fetchProductsByHandles: async ({ handles }) => ({ items: products.filter((item) => handles.includes(item.handle)) }) };
  const toolOverrides = live ? {} : {
    loadTrustedAdvisorFactPack: async ({ productHandles }) => ({
      productFacts: productHandles.map((handle) => ({ handle, status: "verified_fact", facts: ["Verified showroom product"] })),
    }),
  };
  const turns = [];
  async function ask(name, context, message, fixture, verifyEnvelope = () => {}) {
    const run = await runSnoozerConversationCore({
      requestId: requestId + "-" + name, message, context, shopify, toolOverrides,
      env: { ...process.env, ASK_SNOOZER_CONVERSATION_CORE_MODE: "active" },
      ...(live ? {} : { runtime: async (request) => {
        verifyEnvelope(JSON.parse(request.input[0].content), request.instructions);
        return { text: JSON.stringify(fixture), output: [], functionCalls: [] };
      } }),
    });
    if (live) console.log(JSON.stringify({ name, reply: run.reply, ms: run.telemetry.totalMs,
      fallback: run.telemetry.fallbackReason, recovery: run.telemetry.recovery?.kind, transport: run.telemetry.transportFailure?.kind,
      actions: run.actions.map(({ type }) => type), clarification: run.restTestClarification?.state || null }));
    assert.equal(run.ok, true, name + ": " + JSON.stringify(run.telemetry));
    assert.equal(run.fallback?.used, false);
    turns.push(name);
    return run;
  }

  const test = { status: "completed", currentPod: "pod-1", productHandle: foam, completedAt: fixtureTime,
    ratings: { comfort: 5, pressureRelief: 5, support: 4 }, observations: ["uncomfortable"], favorite: false };
  const start = { activeJourney: {
    journeyId: "test-guidance-visit", currentSurface: "pod", currentPod: { podId: "pod-1" },
    assessmentContext: { sleepPosition: "Side", painPoints: ["shoulder"] },
    activeConfiguration: {}, sessionRecommendation: null, restTestState: test,
  } };
  const initialQuestion = "What should I try next based on my Rest Test?";
  const first = await ask("conflict-first", start, initialQuestion,
    response("Your comfort score was high and you also felt uncomfortable. What felt uncomfortable during the test?", { responseMode: "clarification" }),
    (context) => assert.equal(context.journey.decisionSupport.clarification.state, "unaddressed"));
  assert.equal(first.responseMode, "clarification");
  assert.equal((first.reply.match(/\?/g) || []).length, 1);
  assert.equal(first.restTestClarification?.state, "question_asked");
  const asked = applyConversationState({ context: start, response: first, message: initialQuestion });

  const explanation = "I felt shoulder pressure only when the base was raised";
  const explanationMessage = explanation + ". The mattress felt comfortable flat. What should I try next based on my Rest Test?";
  const explained = await ask("conflict-explained", asked, explanationMessage, response(
    "Since the discomfort showed up only with the base raised, try the same mattress flat in your usual side position and compare that shoulder pressure.",
    { restTestClarification: { state: "clarified", evidence: explanation } }),
    (context, instruction) => {
      assert.equal(context.journey.decisionSupport.clarification.state, "question_asked");
      assert.equal(context.journey.decisionSupport.sleepPosition, "Side");
      assert.doesNotMatch(instruction, /for this turn return responseMode clarification/i);
    });
  assert.equal(explained.restTestClarification?.state, "clarified");
  assert.match(explained.reply, /\bflat\b/i);
  assert.match(explained.reply, /shoulder/i);
  assert.notEqual(explained.reply, first.reply);
  const continued = applyConversationState({ context: asked, response: explained, message: explanationMessage });

  const followup = await ask("conflict-recalled", continued, initialQuestion,
    response("Try the same mattress flat and check whether the shoulder pressure returns in your usual sleeping position."),
    (context) => {
      assert.equal(context.journey.decisionSupport.clarification.state, "clarified");
      assert.match(context.journey.decisionSupport.clarification.evidence, /base was raised/);
    });
  assert.match(followup.reply, /\bflat\b/i);
  assert.doesNotMatch(followup.reply, /what felt uncomfortable\?/i);
  assert.deepEqual(continued.activeJourney.restTestState, test);
  assert.equal(buildAskJourneyPayload(continued, { validatedTurn: followup }).activeConfiguration, undefined);

  if (!live) {
    const changedTest = { ...continued, activeJourney: { ...continued.activeJourney, restTestState: { ...test, completedAt: "2026-12-07T16:00:00Z" } } };
    await ask("new-test-reopens-clarification", changedTest, initialQuestion, response(first.reply, { responseMode: "clarification" }),
      (context) => assert.equal(context.journey.decisionSupport.clarification.state, "unaddressed"));
    const skip = await ask("shopper-chooses-to-move-on", asked, "I'd rather move on and keep comparing.", response(
      "We can keep comparing. Use your usual sleep position to check pressure on the next bed.",
      { restTestClarification: { state: "continue_without_clarifying", evidence: "rather move on" } }));
    assert.equal(skip.restTestClarification?.state, "continue_without_clarifying");
    const unsupported = await ask("unsupported-clarification-is-discarded", asked, "Okay, I understand.", response(
      "Take your time.", { restTestClarification: { state: "clarified", evidence: "My shoulder only hurt with the base raised" } }));
    assert.equal(unsupported.restTestClarification, null);
  }

  const pair = { activeJourney: { journeyId: "comparison-visit", currentSurface: "ask_snoozer",
    activeConfiguration: {}, assessmentContext: { sleepPosition: "Side", painPoints: ["shoulder"] },
    podFeedback: {
      "pod-1": { productHandle: foam, completedAt: fixtureTime, ratings: { comfort: 4, pressureRelief: 5, support: 3 } },
      "pod-2": { productHandle: hybrid, completedAt: fixtureTime, ratings: { comfort: 4, pressureRelief: 3, support: 5 } },
    } } };
  const tradeoff = await ask("two-strong-beds", pair, "I liked both. Compare my Rest Tests on Pods 1 and 2 and give me one way to decide.",
    response("Pod 1 felt better for pressure relief. Pod 2 rated higher for support. Repeat each test in the same side-sleeping position and compare shoulder pressure and support."),
    (context) => assert.deepEqual(context.journey.decisionSupport.comparison.tradeoffs.map(({ metric, higherRatedPodId }) => [metric, higherRatedPodId]), [
    ["pressureRelief", "pod-1"], ["support", "pod-2"],
  ]));
  assert.match(tradeoff.reply, /pressure/i);
  assert.match(tradeoff.reply, /support/i);
  assert.match(tradeoff.reply, /(?:(?:snooze)?pod\s*1|memory foam)/i);
  assert.match(tradeoff.reply, /(?:(?:snooze)?pod\s*2|hybrid)/i);
  assert.equal(tradeoff.actions.some(({ type }) => type === "add_to_cart"), false);

  const hesitation = await ask("hesitation", pair,
    "I like the Hybrid, but I'm not ready to buy. I need time to think it over.",
    response("Take your time. Is there one part of the Hybrid setup you’d like to understand before you decide?"),
    (context) => assert.equal(context.journey.decisionSupport.shopperWantsTime, true));
  assert.equal(hesitation.actions.some(({ type }) => type === "add_to_cart"), false);
  assert.equal(hesitation.decisions.some(({ status }) => ["accepted", "cart_confirmed"].includes(status)), false);
  assert.doesNotMatch(hesitation.reply, /buy now|don't miss|limited.time/i);

  const priced = products.find(({ handle }) => handle === foam).variants.find(({ title }) => title === "Queen").price;
  const pricedReply = "The Queen Memory Foam Mattress is $" + priced + ". Take your time.";
  const pausedQuote = await ask("quote-without-cart-prompt", pair,
    "Please quote the 12-inch Memory Foam Mattress in Queen without a base. I'm not ready to buy, and don't add anything.",
    response(pricedReply, {
      actionProposals: [{ type: "add_to_cart", label: "Add to cart", productHandles: [foam] }],
      monetaryClaims: [{ semantic:"verified_exact_variant_price", amount:priced, currencyCode:"USD", productHandle:foam,
        sourceTool:"quote_configuration", sourceKey:foam, shopperEvidence:null, evidence:"$"+priced }],
    }));
  assert.ok(pausedQuote.reply.replace(/,/g, "").includes("$" + priced));
  assert.deepEqual(pausedQuote.actions.filter(({ type, target }) => type === "add_to_cart" || /^\/(?:cart|checkout)/i.test(target || "")), []);

  console.log("Decision guidance passed (" + turns.join(", ") + ").");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
