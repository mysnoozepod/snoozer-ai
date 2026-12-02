import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { merchandising, showroomPods } from "../shared/merchandising.mjs";

const requireFrontend = createRequire(new URL("../omnia-journey/package.json", import.meta.url));
const { chromium } = requireFrontend("playwright");
const app = process.env.SHOWROOM_URL || "https://staging.d1yszajjlde5t5.amplifyapp.com";
const api = process.env.ASK_SNOOZER_API_BASE || "https://u6zcsiqgj0.execute-api.us-east-1.amazonaws.com/prod";
const commit = process.argv[2];
assert.match(commit || "", /^[a-f0-9]{40}$/, "Supply the exact deployed Git commit.");

async function request(path, body) {
  const start = performance.now();
  const response = await fetch(api + path, {
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(45_000),
  });
  const raw = await response.json();
  const result = raw.data || raw;
  assert.equal(response.status, 200, path + " returned " + (result.code || response.status));
  return { ...result, elapsedMs: Math.round(performance.now() - start) };
}

async function checkIn(page, snoozeCode) {
  await page.goto(app + "/welcome", { waitUntil: "domcontentloaded" });
  const digits = page.locator('input[aria-label^="Snooze Code digit"]');
  await digits.last().waitFor({ state: "visible", timeout: 30_000 });
  const completed = page.waitForResponse((response) => response.url().endsWith("/identity/check-in") && response.request().method() === "POST");
  for (const [index, digit] of Array.from(snoozeCode).entries()) await digits.nth(index).fill(digit);
  const response = await completed;
  assert.equal(response.status(), 200);
  const body = await response.json();
  return (body.data || body).activeJourney;
}

const health = await request("/health");
assert.equal(health.commit, commit);
const catalog = await request("/shopify/showroom/catalog", {});
assert.equal(catalog.catalog.products.length, 43);
assert.deepEqual(catalog.catalog.missingHandles, []);
const liveProducts = new Map(catalog.catalog.products.map((product) => [product.id, product]));
let variantCount = 0;
for (const product of merchandising.products) {
  const verified = liveProducts.get(product.productGid);
  assert.ok(verified, "Missing live product " + product.handle);
  const variants = new Set(verified.variants.map(({ id }) => id));
  for (const variant of product.variants) {
    assert.ok(variants.has(variant.variantGid), "Missing variant for " + product.handle);
    variantCount += 1;
  }
}
assert.equal(variantCount, 274);
const id = randomUUID();
const assessed = await request("/assessment", {
  shopperId: "phase2c-smoke-" + id,
  sessionId: "phase2c-smoke-session-" + id,
  answers: { size: "Queen", baseType: "Adjustable Base", motionMode: "Standard Motion", sleepPartner: "No", sleepPosition: "Side", temperature: "Hot", firmness: "Soft" },
  origin: "phase2c_deployment_smoke",
});
const snoozeCode = String(assessed.accessCode || assessed.snoozeCode || "");
assert.match(snoozeCode, /^\d{6}$/);
const journeyId = assessed.activeJourney?.journeyId;
assert.ok(journeyId);

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const desk = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const tablet = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  const page = await desk.newPage();
  const resumed = await tablet.newPage();
  assert.equal((await checkIn(page, snoozeCode)).journeyId, journeyId);
  await page.waitForFunction((revision) => window.__SNOOZE_BUILD_INFO?.commit === revision, commit);
  for (const pod of showroomPods) {
    const podId = "pod-" + pod.podId;
    await page.goto(app + "/pod/" + podId, { waitUntil: "domcontentloaded" });
    await page.locator("[data-pod-route-header]").getByText("SnoozePod " + pod.podId, { exact: true }).waitFor({ timeout: 30_000 });
    await page.waitForFunction(({ journeyId, podId }) => {
      const journey = JSON.parse(sessionStorage.getItem("snooze.sessionState.v1") || "{}").activeJourney;
      return journey?.journeyId === journeyId && journey.currentPod?.podId === podId;
    }, { journeyId, podId });
    const header = await page.locator("[data-pod-route-header]").innerText();
    assert.ok(header.includes(pod.displayedIn.size), podId + " displayed size");
  }

  const before = await request("/journey/resolve", { snoozeCode, surface: "pod" });
  const pod = showroomPods[5];
  const feedback = await request("/journey/event", {
    snoozeCode, surface: "pod", expectedJourneyId: journeyId, expectedRevision: before.activeJourney.revision,
    event: { type: "rest_test_feedback", payload: {
      podId: "pod-6", productHandle: pod.mattressHandle, status: "completed",
      ratings: { comfort: 2, pressureRelief: 1 }, observations: ["uncomfortable"], favorite: false,
      completedAt: new Date().toISOString(),
    } },
  });
  assert.deepEqual(feedback.activeJourney.podFeedback["pod-6"].ratings, { comfort: 2, pressureRelief: 1 });
  assert.deepEqual(feedback.activeJourney.rejectedProducts, []);
  assert.equal(feedback.activeJourney.podFeedback["pod-6"].favorite, false);
  const continued = await checkIn(resumed, snoozeCode);
  assert.equal(continued.journeyId, journeyId);
  assert.equal(continued.currentPod?.podId, "pod-6");

  await resumed.goto(app + "/ask-snoozer", { waitUntil: "domcontentloaded" });
  const composer = resumed.getByRole("textbox", { name: "Ask Snoozer" });
  await composer.fill("What should I try next based on the Rest Test I just saved?");
  const start = performance.now();
  const turn = resumed.waitForResponse((response) => response.url().endsWith("/ask-snoozer") && response.request().method() === "POST", { timeout: 45_000 });
  await composer.press("Enter");
  const response = await turn;
  assert.equal(response.status(), 200);
  const raw = await response.json();
  const answer = raw.data || raw;
  assert.equal(answer.status === "completed_with_fallback" || answer.meta?.metrics?.fallbackUsed === true, false,
    answer.meta?.metrics?.fallbackKind || "The live model should complete this turn.");
  const reply = answer.reply || answer.displayAnswer || "";
  assert.match(reply, /pressure/i);
  await resumed.getByText(reply.split("\n")[0].slice(0, 35), { exact: false }).last().waitFor({ timeout: 15_000 });
  assert.ok(!(answer.actions || []).some(({ type }) => type === "add_to_cart" || type === "checkout"));
  console.log(JSON.stringify({
    commit, pods: showroomPods.length, products: liveProducts.size, variants: variantCount,
    journeyResumedAcrossBrowsers: true, acknowledgedFeedback: true,
    healthMs: health.elapsedMs, catalogMs: catalog.elapsedMs, browserAskMs: Math.round(performance.now() - start),
    modelMs: answer.meta?.metrics?.modelMs, retrievalMs: answer.meta?.metrics?.retrievalMs,
    modelCalls: answer.meta?.metrics?.modelCallCount, reply, cartModified: false,
  }));
} finally {
  await browser.close();
}
