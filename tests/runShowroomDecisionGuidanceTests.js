const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { runSnoozerConversationCore } = require("../services/askSnoozerModelCore");
const { applyConversationState } = require("../services/askSnoozerConversationState");
const { buildAskJourneyPayload } = require("../services/activeJourney");
const { productFor } = require("../shared/merchandising.mjs");
const salesFloor = require("./fixtures/snoozer-academy-sales-floor.v1.json");
const { callOpenAIResponses } = require("../services/openaiModelRuntime");

const live = process.argv.includes("--live");
const ultrafast = process.argv.includes("--ultrafast");
const requestId = "phase3-guidance-" + randomUUID();
const foam = "12-inch-memory-foam-mattress";
const hybrid = "12-inch-hybrid-mattress";
const base = "flex-l-adjustable-base";
const dual = "12-inch-dual-comfort-mattress";
const dualSplit = "14-inch-dual-comfort-mattress";
const premiumBase = "flex-lsx-adjustable-base";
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

const fixtureProducts = [foam, hybrid, base, dual, dualSplit, premiumBase].map((handle) => {
  const product = productFor(handle);
  return { id: product.productGid, handle, title: product.title, variants: product.variants.map((variant) => ({
    id: variant.variantGid, title: variant.size, available: true, price: handle === premiumBase ? 900 : 1200, currencyCode: "USD",
    selectedOptions: [{ name: "Size", value: variant.size }],
  })) };
});

async function main() {
  assert.ok(!ultrafast || live, "--ultrafast requires --live");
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
  async function ask(name, context, message, fixture, verifyEnvelope = () => {}, history = []) {
    const run = await runSnoozerConversationCore({
      requestId: requestId + "-" + name, message, context, history, shopify, toolOverrides,
      env: { ...process.env, ASK_SNOOZER_CONVERSATION_CORE_MODE: "active" },
      ...(live && ultrafast ? { runtime: (request) => callOpenAIResponses({ ...request, serviceTier: "ultrafast" }) } : {}),
      ...(!live ? { runtime: async (request) => {
        verifyEnvelope(JSON.parse(request.input[0].content), request.instructions);
        return { text: JSON.stringify(fixture), output: [], functionCalls: [] };
      } } : {}),
    });
    if (live) console.log(JSON.stringify({ name, reply: run.reply, ms: run.telemetry.totalMs,
      modelMs: run.telemetry.modelMs, modelCalls: run.telemetry.modelCallCount,
      modelRounds: run.telemetry.modelRounds,
      tools: run.telemetry.tools.map(({ name, latencyMs, evidenceStatus, prepared, afterModelCall }) =>
        ({ name, latencyMs, evidenceStatus, prepared, afterModelCall })),
      preModelMs: run.telemetry.lifecycle.preModelMs, retrievalMs: run.telemetry.retrievalWallMs,
      validationMs: run.telemetry.lifecycle.validationMs, hydrationMs: run.telemetry.lifecycle.productHydrationMs,
      inputTokens: run.telemetry.usage.prompt, outputTokens: run.telemetry.usage.completion,
      fallback: run.telemetry.fallbackReason, recovery: run.telemetry.recovery?.kind, transport: run.telemetry.transportFailure?.kind,
      actions: run.actions.map(({ type }) => type), clarification: run.restTestClarification?.state || null }));
    assert.equal(run.ok, true, name + ": " + JSON.stringify(run.telemetry));
    assert.equal(run.fallback?.used, false);
    turns.push(name);
    return run;
  }

  if (process.argv.includes("--tool-rounds")) {
    assert.ok(live, "--tool-rounds requires --live");
    const questions = [
      ["display-compare", "Compare Pod 2 and Pod 6. Which would be a useful second test if I feel like I sink in too far?", /\bpod 6\b/i],
      ["exact-compatibility", "Will the Queen 12-inch Hybrid Mattress work with the Queen Essentials Motion Base? Just checking compatibility.", /\bqueen\b/i],
      ["delivery-timing", "How long does delivery take after I place an order?", /\bdeliver\w*\b/i],
      ["component-quote", "What's the mattress price, base price and subtotal for Pod 5? Just give me the quote.", /\$[\d,]+/],
      ["orientation", "I just got here. How does the Rest Test work?", /\b(?:flat|side|feel|comfort)\b/i],
    ];
    let failures = 0;
    const samples = Number(process.env.TOOL_ROUND_SAMPLES || 1);
    assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 10);
    for (let index = 1; index <= samples; index += 1) {
      for (const [name, message, expected] of questions) {
        try {
          const result = await ask(name + "-" + index, { activeJourney: { currentSurface: "ask_snoozer" } }, message);
          assert.match(result.reply, expected);
          if (name === "component-quote") {
            assert.equal(result.quote?.status, "component_quote");
            assert.ok(result.reply.includes("$" + result.quote.subtotal.toLocaleString("en-US")));
            assert.ok(!result.actions.some(({ type }) => type === "add_to_cart"));
          }
          if (name === "exact-compatibility") assert.ok(!result.actions.some(({ type }) => type === "add_to_cart"));
        } catch (error) {
          failures += 1;
          console.error(name, error.message);
        }
      }
    }
    assert.equal(failures, 0, "Tool-round replay failures");
    return;
  }

  if (process.argv.includes("--academy-only")) {
    await runSalesFloorCase(ask, products);
    console.log("Snoozer Academy passed (" + turns.join(", ") + ").");
    return;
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

async function runSalesFloorCase(ask, products) {
  let context = { activeJourney: { journeyId: salesFloor.id, currentSurface: "pod", currentPod: { podId: "pod-5" },
    activeConfiguration: { productHandle: dualSplit, baseHandle: premiumBase, size: "Split King", motionConfiguration: "full_split" } } };
  const history = [];
  const money = (amount) => "$" + Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 });
  function price(handle, size) {
    const product = products.find((item) => item.handle === handle);
    const variant = product?.variants.find((item) => item.selectedOptions?.some(({ name, value }) => /size/i.test(name) && value === size));
    assert.ok(variant && Number.isFinite(Number(variant.price)), "Missing price for " + handle + " in " + size);
    return Number(variant.price);
  }
  function claim(handle, amount, semantic = "verified_exact_variant_price") {
    return { semantic, amount, currencyCode: "USD", productHandle: handle, sourceTool: "quote_configuration",
      sourceKey: handle, shopperEvidence: null, evidence: money(amount) };
  }
  async function turn(index, fixture, verifyEnvelope) {
    const { id, message } = salesFloor.turns[index];
    const result = await ask(id, context, message, fixture, verifyEnvelope, history);
    history.push({ role: "user", content: message }, { role: "assistant", content: result.reply });
    context = applyConversationState({ context, response: result, quote: result.quote, message });
    assert.doesNotMatch(result.reply, /Sleep Number|\bi8\b/i);
    assert.ok((result.reply.match(/\?/g) || []).length <= 1, id + " should ask at most one focused question");
    assert.ok(!result.actions.some(({ type, target }) => type === "add_to_cart" || /^\/(?:cart|checkout)/i.test(target || "")));
    assert.ok(!result.decisions.some(({ status }) => ["accepted", "rejected", "cart_confirmed"].includes(status)));
    return result;
  }

  const included = await turn(0, response(
    "No, the base in the photo is a separate purchase. Since you prefer firmer and your partner likes to sink in a little, try each side flat to see how those two feels suit you.",
  ), (_, instructions) => assert.match(instructions, /build on what they have already researched/));
  assert.match(included.reply.split(/[.!?]/)[0], /\bno\b|\bseparat\w+\b|\bnot included\b/i);
  assert.match(included.reply, /firm/i);
  assert.match(included.reply, /partner|both/i);
  assert.match(included.reply, /sink|softer|soft/i);

  const coached = await turn(1, response(
    "Start flat on your back. See if your lower back feels held up. Roll onto your side and notice if your shoulder has room to sink in, then roll back onto your back. In Zero Gravity the head rises first. See how that feels across your shoulders, then notice what changes for your lower back when your legs rise.",
  ), (envelope, instructions) => {
    assert.equal(envelope.recentTurns[0].content, salesFloor.turns[0].message);
    assert.match(instructions, /compare on the back, then on the side, then on the back again/);
  });
  assert.match(coached.reply, /\bbacks?\b[\s\S]*\bsides?\b[\s\S]*\bbacks?\b/i);
  assert.match(coached.reply, /\bhead\b[\s\S]*\b(?:legs|feet)\b/i);
  assert.match(coached.reply, /shoulder|sink|held up/i);

  const mattress = price(dualSplit, "Twin XL");
  const motion = price(premiumBase, "Twin XL");
  const subtotal = (Math.round(mattress * 100) + Math.round(motion * 100)) * 2 / 100;
  const quoted = await turn(2, response(
    "I can see why that changes the decision. It's " + money(mattress) + " each for the two mattresses and " + money(motion) +
    " each for the two bases. That's " + money(subtotal) + " before tax, with the firmness choices still to verify. You can care about different feels even if separate head movement isn't something you'd use at home. Would you use it regularly?",
    { monetaryClaims: [claim(dualSplit, mattress), claim(premiumBase, motion), claim(dualSplit, subtotal, "verified_bundle_subtotal")] },
  ), (envelope) => assert.equal(envelope.journey.decisionSupport.shopperWantsTime, true));
  assert.equal(quoted.quote?.status, "component_quote");
  assert.equal(quoted.quote?.subtotal, subtotal);
  const amounts = [...quoted.reply.matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)/g)].map(([, value]) => Number(value.replace(/,/g, "")));
  assert.ok(amounts.includes(mattress) || amounts.includes(mattress * 2), "Include the verified mattress price");
  assert.ok(amounts.includes(motion) || amounts.includes(motion * 2), "Include the verified base price");
  assert.ok(amounts.includes(subtotal), "Include the verified component subtotal");
  assert.match(quoted.reply, /firmness|comfort|feel/i);

  const value = await turn(3, response(
    "No. You liked the firmer feel and your partner liked sinking in a little. Those are mattress choices. The base earns its place if you'd use the separate head movement you both enjoyed. Would either of you raise your side while the other stayed flat at home?",
  ));
  assert.match(value.reply.split(/[.!?]/)[0], /\bno\b|\bdon't\b|\bdon’t\b|\bdo not\b/i);
  assert.match(value.reply, /\b(?:firmness|feel|softer|firmer)\b/i);
  assert.match(value.reply, /\b(?:movement|motion|rais\w*|elevat\w*)\b/i);
  assert.match(value.reply, /\b(?:home|use|night|often|regularly)\b/i);

  const mattressOnly = price(foam, "Queen");
  const declined = await turn(4, response("The Queen 12-inch Memory Foam Mattress is " + money(mattressOnly) + " on its own.",
    { actionProposals: [{ type: "add_to_cart", label: "Add to cart", productHandles: [foam] }],
      monetaryClaims: [claim(foam, mattressOnly)] }));
  assert.equal(declined.quote?.productHandle, foam);
  assert.equal(declined.quote?.baseHandle, null);
  assert.equal(declined.quote?.subtotal, mattressOnly);
  assert.match(declined.reply, /queen/i);
  assert.ok(declined.reply.includes(money(mattressOnly)));
  assert.doesNotMatch(declined.reply, /reconsider|give the base another|are you sure/i);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
