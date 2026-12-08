#!/usr/bin/env node
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { productFor } = require("../shared/merchandising.mjs");

const api = process.env.SHOWROOM_API_BASE || "https://u6zcsiqgj0.execute-api.us-east-1.amazonaws.com/prod";
const frontend = process.env.SHOWROOM_APP_BASE || "https://staging.d1yszajjlde5t5.amplifyapp.com";
const commit = process.env.SHOWROOM_RELEASE_COMMIT;
const testKey = "showroom-acceptance-" + randomUUID();
const samples = [];
const bed = "12-inch-memory-foam-mattress";
let snoozeCode = null;
let journey;
let cartAttempted = false;

async function request(path, body, name = path) {
  const started = performance.now();
  const response = await fetch(api + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "x-request-id": testKey + "-" + samples.length, "x-session-id": testKey,
      ...(snoozeCode ? { "x-snooze-code": snoozeCode } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(45000),
  });
  const outer = await response.json();
  const value = outer.data || outer;
  samples.push({ step: name, status: response.status, wallMs: Math.round(performance.now() - started),
    serverMs: value.metadata?.metrics?.totalMs ?? value.metrics?.totalMs,
    modelMs: value.metadata?.metrics?.modelMs, retrievalMs: value.metadata?.metrics?.retrievalMs,
    providerFailure: value.metadata?.conversationCore?.transportFailure?.kind,
    fallback: value.metadata?.metrics?.fallbackKind || undefined });
  return { status: response.status, value };
}

async function change(type, payload, name) {
  const response = await request("/journey/event", { snoozeCode, sessionId: testKey, surface: payload.surface || "pod",
    expectedJourneyId: journey.journeyId, expectedRevision: journey.revision, event: { type, payload } }, name || type);
  assert.equal(response.status, 200);
  journey = response.value.activeJourney;
  return journey;
}

async function ask(message, name) {
  const answer = await request("/ask-snoozer", { snoozeCode, sessionId: testKey, conversationId: testKey, mode: "ask_snoozer_page",
    surface: "react_app", message, page: { route: "/ask-snoozer" }, testCaseId: testKey }, name);
  assert.equal(answer.status, 200);
  assert.equal(answer.value.status, "answered", samples.at(-1).fallback || "Snoozer did not answer");
  assert.equal(answer.value.metadata?.metrics?.fallbackUsed, false);
  assert.equal(answer.value.activeJourney?.journeyId, journey.journeyId);
  journey = answer.value.activeJourney;
  return answer.value;
}

async function main() {
  assert.ok(commit, "Set SHOWROOM_RELEASE_COMMIT to the deployed Git SHA.");
  const health = await request("/health", null);
  assert.equal(health.value.commit, commit);
  const manifest = await fetch(frontend + "/pwa-release.json", { cache: "no-store", signal: AbortSignal.timeout(15000) }).then((result) => result.json());
  assert.equal(manifest.commit, commit);

  const initial = await request("/assessment", { shopperId: testKey, sessionId: testKey, origin: "showroom_release_acceptance",
    answers: { size: "Queen", sleepPosition: "Side", painPoints: ["shoulder"], firmness: "Medium Soft", baseType: "Mattress Only" } }, "welcome-kiosk-assessment");
  assert.equal(initial.status, 200);
  snoozeCode = initial.value.snoozeCode;
  journey = initial.value.activeJourney;
  assert.ok(snoozeCode && journey?.journeyId);

  await change("journey_surface_changed", { surface: "pod", podId: "pod-1" }, "pod-entry");
  assert.ok(journey.engagement.prompts.some(({ question }) => /shoulder/i.test(question)));
  await change("rest_test_feedback", { productHandle: bed, podId: "pod-1", status: "completed", completedAt: new Date().toISOString(),
    ratings: { comfort: 5, pressureRelief: 5, support: 4 }, observations: ["uncomfortable"], favorite: false }, "pod-feedback");
  assert.ok(journey.engagement.prompts.some(({ question }) => /discomfort/i.test(question)));

  await change("journey_surface_changed", { surface: "ask_snoozer" }, "ask-station");
  const clarification = await ask("What should I try next based on my Rest Test?", "ask-saved-feedback");
  assert.equal((clarification.reply.match(/\?/g) || []).length, 1);
  const guidance = await ask("The mattress felt fine when flat. I felt shoulder pressure only when the base was raised. What should I try next?", "ask-correction");
  assert.match(guidance.reply, /\bflat\b/i);
  assert.ok(!(guidance.actions || []).some(({ type }) => type === "add_to_cart"));
  await change("human_assistance_requested", { surface: "ask_snoozer", question: "Can I compare comfort with the base flat?" }, "staff-brief");
  const brief = journey.assistanceRequest;
  assert.equal(brief.status, "pending");
  assert.equal(brief.recentTests[0].podId, "pod-1");
  assert.equal(journey.engagement.idleNudgeAllowed, false);
  const revision = journey.revision;
  await change("human_assistance_requested", { surface: "ask_snoozer" }, "staff-brief-repeat");
  assert.equal(journey.assistanceRequest.id, brief.id);
  assert.equal(journey.revision, revision);

  await change("journey_surface_changed", { surface: "cart" }, "checkout-lounge");
  const variant = productFor(bed).variants.find((item) => item.size === "Queen");
  const add = { idempotencyKey: randomUUID(), lines: [{ merchandiseId: variant.variantGid, quantity: 1 }] };
  cartAttempted = true;
  const first = await request("/shopify/cart/owned/addLines", add, "cart-first-confirmed-add");
  assert.equal(first.status, 200, first.value.error);
  const duplicate = await request("/shopify/cart/owned/addLines", add, "cart-same-request-replay");
  assert.equal(duplicate.status, 200, duplicate.value.error);
  assert.equal(duplicate.value.replayed, true);
  assert.equal(duplicate.value.cart.lines.edges[0].node.quantity, 1);
  const discount = await request("/shopify/cart/owned/applyDiscount", { code: "UNMATCHED-" + randomUUID(), expectedCartId: duplicate.value.cartId }, "discount-rejected");
  assert.equal(discount.status, 200);
  assert.equal(discount.value.discountApplied, false);
  const handoff = await request("/shopify/cart/owned/prepareCheckout", {}, "shopify-handoff");
  assert.equal(handoff.status, 200);
  assert.match(handoff.value.checkoutUrl, /^https:\/\//);
  console.log(JSON.stringify({ passed: true, commit, assistanceReference: brief.id, modelTurns: 2, paymentSubmitted: false }));
}

(async () => {
  try {
    await main();
  } finally {
    if (snoozeCode && cartAttempted) {
      const clear = await request("/shopify/cart/owned/clear", {}, "test-cart-cleanup");
      assert.equal(clear.status, 200);
      assert.equal(clear.value.cart?.lines?.edges?.length ?? 0, 0);
    }
    console.log(JSON.stringify({ samples }, null, 2));
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
