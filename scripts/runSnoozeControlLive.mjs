import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { showroomPods } from "../shared/merchandising.mjs";

const browserModules = createRequire(new URL("../omnia-journey/package.json", import.meta.url));
const { chromium } = browserModules("playwright");
const app = process.env.SHOWROOM_URL || "https://staging.d1yszajjlde5t5.amplifyapp.com";
const api = process.env.ASK_SNOOZER_API_BASE || "https://u6zcsiqgj0.execute-api.us-east-1.amazonaws.com/prod";
const [expectedFrontend, expectedBackend] = process.argv.slice(2);
for (const revision of [expectedFrontend, expectedBackend]) assert.match(revision || "", /^[a-f0-9]{40}$/);
const round = (value) => Math.round(value);

async function json(url, body) {
  const response = await fetch(url, {
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(45_000),
  });
  assert.equal(response.status, 200, new URL(url).pathname);
  const raw = await response.json();
  return raw.data || raw;
}

async function waitForWorker(page, release) {
  await page.waitForFunction((expected) => {
    const status = document.querySelector("[data-pwa-status]");
    return window.__SNOOZE_BUILD_INFO?.commit === expected.commit &&
      status?.getAttribute("data-pwa-worker") === expected.cacheRevision && Boolean(navigator.serviceWorker.controller);
  }, release, { timeout: 60_000 });
}

async function resumeVisit(page, code, journeyId) {
  const started = performance.now();
  await page.getByRole("button", { name: "Continue with Snooze Code" }).click();
  await page.getByRole("textbox", { name: "Snooze Code" }).fill(code);
  await page.getByRole("button", { name: "Continue session" }).click();
  await page.waitForFunction((id) => {
    const data = JSON.parse(sessionStorage.getItem("snooze.sessionState.v1") || "{}");
    return data.activeJourney?.journeyId === id;
  }, journeyId);
  return round(performance.now() - started);
}

async function ask(page, message) {
  const composer = page.getByRole("textbox", { name: "Ask Snoozer" });
  await composer.fill(message);
  const start = performance.now();
  const pending = page.waitForResponse((response) => response.url().endsWith("/ask-snoozer") && response.request().method() === "POST", { timeout: 45_000 });
  await composer.press("Enter");
  const response = await pending;
  assert.equal(response.status(), 200);
  const raw = await response.json();
  const answer = raw.data || raw;
  const reply = answer.reply || answer.displayAnswer || "";
  assert.ok(reply && !/couldn.t complete that answer reliably|temporarily unavailable/i.test(reply), "Snoozer did not complete the live turn.");
  await page.locator('[data-ask-message="latest-answer"]').getByText(reply.split("\n")[0].slice(0, 30), { exact: false }).last().waitFor();
  return { latencyMs: round(performance.now() - start), reply };
}

const release = await json(app + "/pwa-release.json");
assert.equal(release.commit, expectedFrontend);
const health = await json(api + "/health");
assert.equal(health.commit, expectedBackend);
const manifest = await json(app + "/manifest.webmanifest");
assert.equal(manifest.display, "standalone");
assert.equal(manifest.start_url, "/");
const worker = await fetch(app + "/sw.js", { cache: "no-store" });
assert.match(worker.headers.get("content-type") || "", /javascript/i);
assert.ok((await worker.text()).includes(release.cacheRevision));
const catalog = await json(api + "/shopify/showroom/catalog", {});
assert.equal(catalog.catalog.products.length, 43);
assert.equal(catalog.catalog.products.flatMap(({ variants }) => variants).length, 274);

const token = randomUUID();
const assessment = await json(api + "/assessment", {
  shopperId: "phase2d-smoke-" + token,
  sessionId: "phase2d-smoke-session-" + token,
  answers: { size: "Queen", baseType: "Adjustable Base", motionMode: "Standard Motion", sleepPartner: "No", sleepPosition: "Side", temperature: "Hot", firmness: "Soft" },
  origin: "phase2d_deployment_smoke",
});
const journeyId = assessment.activeJourney?.journeyId;
const code = String(assessment.accessCode || assessment.snoozeCode || "");
assert.ok(journeyId);
assert.match(code, /^\d{6}$/);

const browser = await chromium.launch({ channel: "chrome", headless: true });
const browserErrors = [];
const podTimes = [];
try {
  const installContext = await chromium.launchPersistentContext("", { channel: "chrome", headless: true });
  try {
    const installPage = installContext.pages()[0];
    await installPage.goto(app + "/", { waitUntil: "domcontentloaded" });
    await waitForWorker(installPage, release);
    const cdp = await installContext.newCDPSession(installPage);
    const installability = await cdp.send("Page.getInstallabilityErrors");
    assert.deepEqual(installability.installabilityErrors, []);
  } finally {
    await installContext.close();
  }
  let podContext;
  let podPage;
  let coldHudMs;
  for (const pod of showroomPods) {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
    await context.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
    const page = await context.newPage();
    page.on("pageerror", (error) => browserErrors.push(error.name));
    const podId = "pod-" + pod.podId;
    const start = performance.now();
    await page.goto(app + "/?station=" + podId + "-ipad-01", { waitUntil: "domcontentloaded" });
    await page.getByTestId("persistent-snoozer-hud").waitFor({ state: "attached" });
    if (pod.podId === "1") coldHudMs = round(performance.now() - start);
    const hero = page.locator("[data-pod-route-header]");
    await hero.getByText("SnoozePod " + pod.podId, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Continue with Snooze Code" }).waitFor();
    assert.ok((await hero.innerText()).includes(pod.displayedIn.size));
    assert.equal(new URL(page.url()).pathname, "/pod/" + podId);
    podTimes.push({ pod: pod.podId, coldUsableMs: round(performance.now() - start) });
    if (pod.podId === "6") { podContext = context; podPage = page; }
    else await context.close();
  }
  await waitForWorker(podPage, release);
  const cachedAssets = await podPage.evaluate(async () => {
    const cacheNames = (await caches.keys()).filter((name) => name.startsWith("snooze-control-shell-"));
    const cache = await caches.open(cacheNames.at(-1));
    return (await cache.keys()).map(({ url }) => new URL(url).pathname);
  });
  assert.equal(cachedAssets.length, release.assetCount);
  assert.ok(cachedAssets.every((path) => !/\/shopify\/|\/journey\/|\/identity\//.test(path)));
  const warm = performance.now();
  await podPage.reload({ waitUntil: "domcontentloaded" });
  await podPage.locator("[data-pod-route-header]").waitFor();
  const warmLaunchMs = round(performance.now() - warm);
  const learnStarted = performance.now();
  await podPage.locator("[data-pod-footer-nav]").getByRole("button", { name: "Learn", exact: true }).click();
  await podPage.locator("[data-pod-learn-layout]").waitFor();
  const routeTransitionMs = round(performance.now() - learnStarted);
  const podRestoreMs = await resumeVisit(podPage, code, journeyId);
  await podPage.waitForFunction(() => JSON.parse(sessionStorage.getItem("snooze.sessionState.v1") || "{}").activeJourney?.currentPod?.podId === "pod-6");
  const afterCheckIn = await json(api + "/journey/resolve", { snoozeCode: code, surface: "pod" });
  assert.equal(afterCheckIn.activeJourney.currentPod?.podId, "pod-6");

  // Seed the terminal timer state for a synthetic test, then use the same ratings UI as a shopper.
  await podPage.evaluate(() => {
    const now = new Date().toISOString();
    sessionStorage.setItem("snooze.pod.pod-6.guidedRestTest.v1", JSON.stringify({
      version: 1, phase: "completed", durationId: "quick", startedAt: now, completedAt: now, ratings: {}, stageIndex: 5,
    }));
  });
  await podPage.reload({ waitUntil: "domcontentloaded" });
  await podPage.getByRole("button", { name: "Overall comfort: 2 out of 5" }).click();
  await podPage.getByRole("button", { name: "Pressure relief: 1 out of 5" }).click();
  await podContext.setOffline(true);
  await podPage.getByTestId("rest-save-feedback").click();
  await podPage.getByText(/waiting to sync/).first().waitFor();
  const offline = performance.now();
  await podPage.reload({ waitUntil: "domcontentloaded" });
  await podPage.getByText("Feedback is on this device and waiting to sync.").waitFor();
  const offlineLaunchMs = round(performance.now() - offline);
  const reconnect = performance.now();
  await podContext.setOffline(false);
  await podPage.getByText("Feedback saved. Snoozer can use it for your next step.").waitFor();
  const feedbackSyncMs = round(performance.now() - reconnect);
  const confirmed = await json(api + "/journey/resolve", { snoozeCode: code, surface: "pod" });
  assert.deepEqual(confirmed.activeJourney.restTestState.ratings, { comfort: 2, pressureRelief: 1 });
  assert.equal(confirmed.activeJourney.restTestState.favorite, false);

  const askContext = await browser.newContext({ viewport: { width: 834, height: 1194 }, hasTouch: true });
  await askContext.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  const askPage = await askContext.newPage();
  askPage.on("pageerror", (error) => browserErrors.push(error.name));
  await askPage.goto(app + "/?station=ask-snoozer-01", { waitUntil: "domcontentloaded" });
  const askRestoreMs = await resumeVisit(askPage, code, journeyId);
  const turns = [];
  for (const message of [
    "What should I try next based on the Rest Test I just saved?",
    "What should I pay attention to during a Snooze Session?",
    "Which has massage, the Essentials Motion Base or the Premium Motion Base?",
    "What mattress is on Pod 6, and does it have a base?",
    "What moves separately with Split Head compared with Split King?",
  ]) turns.push(await ask(askPage, message));
  assert.match(turns[0].reply, /pressure/i);
  assert.deepEqual(browserErrors, []);

  const sorted = turns.map(({ latencyMs }) => latencyMs).sort((a, b) => a - b);
  console.log(JSON.stringify({
    release, backendCommit: health.commit, podTimes, coldHudMs, warmLaunchMs, routeTransitionMs, offlineLaunchMs, feedbackSyncMs,
    podRestoreMs, askRestoreMs, turnLatenciesMs: sorted, p50Ms: sorted[Math.ceil(sorted.length / 2) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], fallbacks: 0, clientErrors: browserErrors.length,
    feedbackReply: turns[0].reply, catalogProducts: 43, catalogVariants: 274, chromiumInstallable: true,
  }));
} finally {
  await browser.close();
}
