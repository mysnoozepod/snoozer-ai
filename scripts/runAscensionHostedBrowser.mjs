import assert from "node:assert/strict";
import { lockAscensionBench } from "./ascensionStationTestLease.mjs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(new URL("../omnia-journey/package.json", import.meta.url));
const { chromium, expect } = require("@playwright/test");
const { cases: heldOutCases } = require("../tests/academyIndependentCorpus");
const development = process.env.ASCENSION_BROWSER_ENV === "development";
const storefront = "https://" + (development ? "staging" : "ascension-rehearsal") + ".d1yszajjlde5t5.amplifyapp.com";
const gateway = "https://kk5q02okq4.execute-api.us-east-1.amazonaws.com/isolated" + (development ? "/dev" : "");
const expected = process.argv[2];
const expectedBackend = process.argv[4] || expected;
assert.match(expected || "", /^[a-f0-9]{40}$/);
assert(process.argv[3], "Supply an output directory for redacted timing evidence");
const output = resolve(process.argv[3]);
const trial = mkdtempSync(join(tmpdir(), "ascension-hosted-browser-"));
const role = { function: "snoozer-staging-rehearsal", alias: development ? "ascension-development" : "ascension-candidate" };
const hops = [
  ["welcome-01", "/welcome", "Welcome"],
  ["pod-6-ipad-01", "/pod/pod-6", "Pod"],
  ["ask-snoozer-01", "/ask-snoozer", "Ask Snoozer"],
  ["checkout-01", "/cart", "Checkout"],
];
const report = { expected, revisions: {}, browser: [], voice: [], scope: "Hosted " + (development ? "showroom development" : "isolated rehearsal") + " with synthetic visit" };
const enrollment = new Map();
let arrivalToken;
let ephemeralBrowser;
mkdirSync(output, { recursive: true });

function invoke(event, qualifier = role.alias) {
  const input = join(trial, "input.json");
  const result = join(trial, "result.json");
  writeFileSync(input, JSON.stringify(event));
  const meta = JSON.parse(execFileSync("aws", ["lambda", "invoke", "--function-name", role.function,
    "--qualifier", qualifier, "--region", "us-east-1", "--payload", "fileb://" + input, "--output", "json", result],
  { encoding: "utf8" }));
  assert.equal(meta.FunctionError, undefined);
  return JSON.parse(readFileSync(result, "utf8"));
}

async function newStation(id, path) {
  const context = await ephemeralBrowser.newContext({
    viewport: { width: 1180, height: 820 }, reducedMotion: "reduce", serviceWorkers: "block",
  });
  const token = enrollment.get(id);
  await context.addInitScript(({ id, token, arrivalToken }) => {
    localStorage.setItem("snooze.showroom-enrollment.v1", JSON.stringify({ stationId: id, token }));
    if (arrivalToken) localStorage.setItem("snooze.welcome-station-credential.v1", JSON.stringify({ stationId: id, token: arrivalToken }));
    window.snoozerTrial = { activeVoiceRequest: null, playing: {}, terminal: {} };
    window.addEventListener("mysnoozepod:ask-snoozer-voice-timing", ({ detail }) => {
      if (detail.phase === "tts_start" && detail.requestId) window.snoozerTrial.activeVoiceRequest = detail.requestId;
      if (detail.phase === "tts_complete" && detail.requestId) window.snoozerTrial.terminal[detail.requestId] = true;
    });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith("blob:") && !this.muted && this.volume > 0.25) {
        this.addEventListener("playing", () => {
          const requestId = window.snoozerTrial.activeVoiceRequest;
          if (requestId) window.snoozerTrial.playing[requestId] ??= performance.now();
        }, { once: true });
      }
      return play.call(this);
    };
  }, { id, token, arrivalToken: id === "welcome-01" ? arrivalToken : undefined });
  const page = await context.newPage();
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(gateway)) console.log("Browser request failed", id, request.method(), new URL(request.url()).pathname, request.failure()?.errorText);
  });
  page.on("response", (response) => {
    if (response.url().startsWith(gateway) && /\/visit\//.test(new URL(response.url()).pathname)) console.log("Hosted visit response", id, response.request().method(), new URL(response.url()).pathname, response.status());
  });
  await page.goto(storefront + path + "?station=" + id, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-pwa-commit]")).toHaveAttribute("data-pwa-commit", expected);
  return page;
}

async function gatewayReceipt(page, path, click) {
  const response = page.waitForResponse((candidate) => candidate.url() === gateway + path &&
    candidate.request().method() === "POST");
  const [result] = await Promise.all([response, click()]);
  assert.equal(result.status(), 200, path + " returned " + result.status());
  return (await result.json()).data;
}

async function oneVoiceTurn(page, message) {
  const composer = page.getByRole("textbox", { name: "Ask Snoozer" });
  await composer.fill(message);
  const start = Date.now();
  const browserStarted = await page.evaluate(() => performance.now());
  const match = page.waitForResponse((response) => response.url() === gateway + "/ask-snoozer" && response.request().method() === "POST");
  await composer.press("Enter");
  const response = await match;
  const responseMs = Date.now() - start;
  const body = await response.json();
  const meta = body.meta || body.data?.meta || body.metadata || {};
  const core = meta.conversationCore || {};
  const error = core.transportFailure?.kind || core.fallbackReason || meta.metrics?.fallbackKind || body.error?.code || null;
  const fallback = body.ok === false || body.status === "fallback" || !!meta.metrics?.fallbackUsed || !!core.fallbackReason;
  let firstSpeechMs = null;
  const requestId = meta.requestId || body.traceId || response.headers()["x-trace-id"];
  if (!fallback && requestId) {
    await page.waitForFunction((id) => Object.hasOwn(window.snoozerTrial.playing, id), requestId, { timeout: 12000 }).catch(() => {});
    firstSpeechMs = await page.evaluate(({ id, started }) => Object.hasOwn(window.snoozerTrial.playing, id) ?
      Math.round(window.snoozerTrial.playing[id] - started) : null, { id: requestId, started: browserStarted });
    if (firstSpeechMs !== null) await page.waitForFunction((id) => window.snoozerTrial.terminal[id], requestId, { timeout: 8000 }).catch(() => {});
  }
  return { status: response.status(), fallback, error, responseMs, firstSpeechMs,
    modelMs: core.modelMs ?? null, academyVersion: core.academy?.version ?? null, lessonIds: core.academy?.lessonIds || [] };
}

const releaseBench = lockAscensionBench();
try {
  const [frontend, backend] = await Promise.all([fetch(storefront + "/pwa-release.json"), fetch(gateway + "/health")]);
  assert.equal(frontend.status, 200);
  assert.equal(backend.status, 200);
  const manifest = await frontend.json();
  assert.equal(manifest.commit, expected);
  assert.equal((await backend.json()).data.commit, expectedBackend);
  report.revisions = { frontend: manifest.commit, cache: manifest.cacheRevision, backend: expectedBackend };
  const visit = randomUUID();
  const { profileId } = invoke({ showroomFixture: "synthetic-arrival" });
  assert.match(profileId || "", /^shopper#[0-9]{6}$/);
  for (const [stationId] of hops) {
    const result = invoke({ showroomStation: { action: "provision", stationId } });
    assert(result?.token, "Could not enroll " + stationId);
    enrollment.set(stationId, result.token);
  }
  const stationId = "welcome-01";
  arrivalToken = invoke({ showroomArrival: { stationId, action: "provision" } }).token;
  assert(arrivalToken, "Welcome kiosk did not enroll");
  assert(invoke({ showroomArrival: { stationId, action: "confirm", eventId: visit,
    occurredAt: new Date().toISOString(), givenName: "Avery", profileId } }).ok);

  ephemeralBrowser = await chromium.launch({ channel: "chrome" });
  let page = await newStation(stationId, "/welcome");
  const first = await gatewayReceipt(page, "/welcome/arrival/start", () => page.getByRole("button", { name: "Start Your Snooze Session" }).click());
  assert.equal(first.identity.profileId, profileId);
  await expect(page).toHaveURL(/\/what-to-expect/);
  report.browser.push("Verified Welcome started the synthetic visit and opened orientation");

  const destinations = process.env.ASCENSION_END_ONLY === "1" ? hops.slice(-1) : hops.slice(1);
  for (const [id, path, label] of destinations) {
    await page.getByRole("button", { name: "Move to another station" }).click();
    await page.getByLabel("Where are you headed?").selectOption(id);
    await gatewayReceipt(page, "/visit/handoff", () => page.getByRole("button", { name: "Create visit pass" }).click());
    const pass = await page.getByRole("textbox", { name: "One-time visit pass" }).inputValue();
    await page.context().close();
    page = await newStation(id, path);
    await page.getByRole("button", { name: "Continue your visit" }).click();
    assert.equal(pass.length, 66, "Issued pass length");
    await page.getByLabel("Visit pass").fill(pass);
    assert((await page.getByLabel("Visit pass").inputValue()) === pass, "The next station did not accept the typed pass");
    const resumed = await gatewayReceipt(page, "/visit/redeem", () => page.getByRole("button", { name: "Continue session" }).click());
    assert.equal(resumed.profileId, profileId);
    assert.equal(resumed.journeyId, first.activeJourney.journeyId);
    await expect(page.getByRole("button", { name: "Move to another station" })).toBeVisible();
    assert(await page.evaluate(() => Boolean(sessionStorage.getItem("snooze.showroom-visit.v1"))), label + " did not retain the verified station grant");
    report.browser.push(label + " resumed the same visit");
    if (id === "ask-snoozer-01" && process.env.ASCENSION_HOSTED_VOICE === "1") {
      const examples = [
        "What should I notice when I try the bed flat?",
        "What is the difference between a mattress and a motion base?",
        "How do I go about trying a different feel?",
        "One quick sentence please: why should I test lying on my side?",
        "Our preferences are different. What should we each compare?",
        "Would a split-head setup need different fitted bedding?",
        "I am not ready to buy. How can I leave without changing my choices?",
        "What is a useful next question for a sleep specialist?",
      ];
      const sample = process.env.ASCENSION_HOSTED_EXTENDED;
      const selectedCases = heldOutCases.filter(({ id }) => id.endsWith("-6"));
      const messages = sample === "30" ? [...examples, ...selectedCases.map(({ turns }) => turns[0]),
        "Can you show only a verified mattress price for Pod 5?", "Could you compare the configurations in Pods 2 and 3?"] :
        examples.slice(0, sample === "1" ? 8 : 2);
      let consecutiveFailures = 0;
      for (const [index, message] of messages.entries()) {
        let evidence;
        try { evidence = await oneVoiceTurn(page, message); }
        catch { evidence = { fallback: true, error: "browser_capture_failed", firstSpeechMs: null }; }
        report.voice.push({ index: index + 1, ...evidence });
        writeFileSync(join(output, "hosted-voice-progress.json"), JSON.stringify(report.voice, null, 2));
        consecutiveFailures = evidence.fallback || evidence.status !== 200 ? consecutiveFailures + 1 : 0;
        if (consecutiveFailures >= 4) break;
      }
    }
  }
  await page.getByRole("button", { name: "End session", exact: true }).click();
  const confirmEnd = page.getByRole("button", { name: "End this visit", exact: true });
  await expect(confirmEnd).toBeEnabled();
  const requestSeen = page.waitForRequest((request) => request.url() === gateway + "/visit/end", { timeout: 8000 }).catch(() => null);
  const done = page.waitForResponse((response) => response.url() === gateway + "/visit/end" && response.request().method() === "POST", { timeout: 10000 }).catch(() => null);
  const [request, response] = await Promise.all([requestSeen, done, confirmEnd.click()]);
  if (!response) {
    const receipt = await page.evaluate(() => ({
      path: location.pathname,
      hasVisitReceipt: Boolean(sessionStorage.getItem("snooze.showroom-visit.v1")),
      hasEndDialog: Array.from(document.querySelectorAll("dialog[open]")).some((dialog) => dialog.textContent.includes("End your visit")),
      reportedEndError: Array.from(document.querySelectorAll('[role="alert"]')).some((node) => node.textContent.includes("end your visit")),
    }));
    report.endDebug = { requestSeen: Boolean(request), ...receipt };
  }
  assert.equal(response?.status(), 200, "End Visit did not receive a successful gateway acknowledgement");
  await expect(page.getByRole("button", { name: "Continue your visit" })).toBeVisible();
  report.browser.push("Ending the visit cleared the checkout station");
} finally {
  if (ephemeralBrowser) await ephemeralBrowser.close();
  if (arrivalToken) invoke({ showroomArrival: { stationId: "welcome-01", action: "revoke" } });
  for (const [stationId] of enrollment) invoke({ showroomStation: { action: "revoke", stationId } });
  rmSync(trial, { recursive: true, force: true });
  writeFileSync(join(output, "hosted-browser.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
  releaseBench();
}
