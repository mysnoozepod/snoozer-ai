import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(new URL("../omnia-journey/package.json", import.meta.url));
const { chromium, expect } = require("@playwright/test");
const app = "https://staging.d1yszajjlde5t5.amplifyapp.com";
const api = "https://u6zcsiqgj0.execute-api.us-east-1.amazonaws.com/prod";
const stationId = "welcome-01";
const [commit, lambdaVersion, outputDirectory, backendCommit = commit, mode] = process.argv.slice(2);
const orientation = mode === "--what-to-expect";

assert.match(commit || "", /^[a-f0-9]{40}$/, "Provide the deployed frontend Git SHA");
assert.match(backendCommit || "", /^[a-f0-9]{40}$/, "Provide the deployed backend Git SHA");
assert.match(lambdaVersion || "", /^\d+$/, "Provide the deployed immutable Lambda version");
assert(outputDirectory, "Provide a screenshot output directory");
const output = resolve(outputDirectory);
await mkdir(output, { recursive: true });

async function request(base, path, body) {
  const response = await fetch(base + path, body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store",
  });
  const data = await response.json();
  return { status: response.status, data: data.data || data.error || data };
}

const scratch = await mkdtemp(join(tmpdir(), "welcome-staging-"));
async function command(action, args = {}) {
  const input = join(scratch, "request.json");
  const output = join(scratch, "response.json");
  await writeFile(input, JSON.stringify({ showroomArrival: { stationId, action, ...args } }));
  const apiResult = JSON.parse(execFileSync("aws", [
    "lambda", "invoke", "--function-name", "snoozer-backend", "--region", "us-east-1",
    "--qualifier", lambdaVersion, "--payload", "fileb://" + input, "--output", "json", output,
  ], { encoding: "utf8" }));
  assert.equal(apiResult.FunctionError, undefined, "Trusted arrival invocation failed");
  assert.equal(apiResult.ExecutedVersion, lambdaVersion);
  return JSON.parse(await readFile(output, "utf8"));
}

let browser;
let provisioned = false;
try {
  const [backend, frontend] = await Promise.all([request(api, "/health"), request(app, "/pwa-release.json")]);
  assert.equal(backend.data.commit, backendCommit);
  assert.equal(frontend.data.commit, commit);
  browser = await chromium.launch({ channel: "chrome" });

  const sizes = [{ width: 1180, height: 820 }, { width: 1024, height: 768 }, { width: 1366, height: 768 }];
  for (const viewport of sizes) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce", deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(app + "/welcome?station=" + stationId);
    await expect(page.locator("[data-pwa-commit]")).toHaveAttribute("data-pwa-commit", commit);
    for (const label of ["Start Your Snooze Session", "Human Assistance"]) {
      await expect(page.getByRole("button", { name: label, exact: true })).toBeInViewport({ ratio: 1 });
    }
    await expect(page.locator("input[inputmode=numeric]")).toHaveCount(0);
    assert(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1), "Welcome must fit the kiosk viewport");
    await page.evaluate(async () => Promise.all([...document.querySelectorAll("[data-welcome-shell] img")].map((img) => img.decode())));
    if (!orientation) await page.screenshot({ path: join(output, "welcome-" + viewport.width + "x" + viewport.height + ".png") });
    if (viewport.width === 1180) {
      const voice = [];
      page.on("request", (event) => { if (event.url().endsWith("/hud/tts")) voice.push(event.url()); });
      await page.getByRole("button", { name: "Start Your Snooze Session" }).click();
      await expect(page.locator("#welcome-arrival-status")).toContainText("We couldn’t verify your arrival");
      assert.equal(voice.length, 0);
      await page.getByRole("button", { name: "Human Assistance", exact: true }).click();
      await expect(page.getByText("Your Snooze Session will stay right here.")).toBeVisible();
    }
    await context.close();
  }
  console.log("PASS staging revisions, all three Welcome viewport checks, unverified recovery and Human Assistance");

  const issued = await request(api, "/identity/snooze-code", {
    sessionId: randomUUID(), reason: "manual_create", sourceSurface: "welcome_staging_acceptance",
  });
  const code = issued.data.snoozeCode || issued.data.accessCode;
  assert.match(code || "", /^\d{6}$/, "A synthetic Snooze Profile could not be issued");
  const profileId = issued.data.profileId || ("shopper#" + code);
  const station = await command("provision");
  assert.equal(station.ok, true);
  provisioned = true;
  const credential = { stationId, token: station.token };
  assert.match(credential.token, /^[\w-]{43}$/);
  const context = await browser.newContext({ viewport: sizes[0], reducedMotion: "reduce" });
  await context.addInitScript((value) => {
    localStorage.setItem("snooze.welcome-station-credential.v1", JSON.stringify(value));
  }, credential);

  async function confirm(eventId, overrides = {}) {
    return command("confirm", { eventId, profileId, occurredAt: new Date().toISOString(), givenName: "Marcus", ...overrides });
  }

  if (orientation) await context.addInitScript(() => {
    const evidence = { played: 0, overlaps: 0, steps: [] };
    window.orientationEvidence = evidence;
    const liveMedia = new Set();
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.volume > 0.5 && this.src.startsWith("blob:")) {
        this.addEventListener("playing", () => {
          evidence.played += 1;
          if ([...liveMedia].some((audio) => audio !== this && !audio.paused && !audio.ended)) evidence.overlaps += 1;
          liveMedia.add(this);
        }, { once: true });
      }
      return original.call(this);
    };
    new MutationObserver(() => {
      const stage = document.querySelector("[data-narrated-step]")?.getAttribute("data-narrated-step");
      const caption = document.querySelector("[data-what-to-expect-guidance]")?.textContent;
      if (stage && caption && stage !== evidence.steps.at(-1)?.stage) evidence.steps.push({ stage, caption });
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-narrated-step"] });
  });
  const page = await context.newPage();
  let journeyId;
  for (const returning of [false, true]) {
    if (returning) {
      const assessed = await request(api, "/assessment", {
        shopperId: code, snoozeCode: code, sessionId: randomUUID(), origin: "welcome_staging_acceptance",
        answers: { size: "Queen", baseType: "Adjustable Base", motionMode: "Standard Motion", sleepPartner: "No",
          sleepPosition: "Side", temperature: "Hot", firmness: "Soft" },
      });
      assert.equal(assessed.status, 200);
    }
    const eventId = "welcome-staging-" + randomUUID();
    assert.equal((await confirm(eventId)).ok, true);
    assert.equal((await confirm(eventId)).duplicate, true);
    const greeting = returning ? "Welcome back, Marcus!" : "Welcome to MySnoozePod, Marcus!";
    const greetingRequests = [];
    const ttsRequests = [];
    const onRequest = (event) => {
      if (event.url().endsWith("/hud/tts") && event.method() === "POST") {
        ttsRequests.push(event);
        if (event.postDataJSON()?.text?.includes(greeting)) greetingRequests.push(event);
      }
    };
    page.on("request", onRequest);
    await page.goto(app + "/welcome?station=" + stationId);
    const response = page.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith("/welcome/arrival/start"));
    const polly = page.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith("/hud/tts") &&
      res.request().postDataJSON()?.text?.includes(greeting));
    const start = page.getByRole("button", { name: "Start Your Snooze Session" });
    await start.dblclick({ force: true });
    const reply = await response;
    assert.equal(reply.status(), 200, "Verified arrival did not activate");
    assert.equal(reply.headers()["cache-control"], "no-store");
    const { data } = await reply.json();
    assert.equal(data.identity.profileId, profileId);
    assert.equal(data.firstName, "Marcus");
    assert.equal(data.returning, returning);
    if (returning) assert.equal(data.activeJourney.journeyId, journeyId);
    else journeyId = data.activeJourney.journeyId;

    await expect(page).toHaveURL(/\/what-to-expect$/);
    await expect(page.locator("[data-what-to-expect-guidance]")).toContainText(greeting);
    const voice = await polly;
    assert.equal(voice.status(), 200, "Polly synthesis failed");
    if (!orientation) {
      const voiceBody = (await voice.json()).data;
      assert(voiceBody.audioBase64?.length > 1000, "Polly did not return audible data");
    }
    assert.equal(greetingRequests.length, 1);
    assert.equal(await page.evaluate(() => JSON.stringify(history.state).includes("Marcus")), false);
    const continueButton = page.getByRole("button", { name: returning ? "See Your Recommended Pods"
      : orientation ? "Start Your Sleep Assessment" : /^(?:Continue to Your Assessment|Start Your Sleep Assessment)$/ });
    if (orientation) {
      const expected = returning ? ["completed", "current", "upcoming", "upcoming"] : ["current", "upcoming", "upcoming", "upcoming"];
      await expect(page.getByRole("heading", { name: "Here’s how your Snooze Session works" })).toBeVisible();
      await expect(continueButton).toBeEnabled();
      await page.waitForFunction(() => window.orientationEvidence?.steps.length >= 4, { }, { timeout: 90000 });
      await expect(page.locator("[data-narrating=true]")).toHaveCount(0, { timeout: 35000 });
      await expect(page).toHaveURL(/\/what-to-expect$/);
      const evidence = await page.evaluate(() => window.orientationEvidence);
      assert.deepEqual(evidence.steps.map(({ stage }) => stage), ["1", "2", "3", "4"]);
      assert.equal(evidence.played, 5, "Welcome and all four orientation clips must play");
      assert.equal(evidence.overlaps, 0);
      assert.equal(ttsRequests.length, 5);
      for (const [{ caption }, request] of evidence.steps.map((step, index) => [step, ttsRequests[index + 1]])) {
        assert.equal(caption, request.postDataJSON().text);
        const polly = await request.response();
        assert.equal(polly?.status(), 200);
      }
      assert.match(evidence.steps[0].caption, returning ? /Your sleep profile is ready/ : /First, we’ll build your sleep profile/);
      assert.match(evidence.steps[3].caption, returning ? /recommend you try first/ : /start your sleep assessment/);
      for (const [index, state] of expected.entries()) {
        await expect(page.getByTestId("what-step-" + (index + 1))).toHaveAttribute("data-journey-state", state);
      }
      for (const viewport of returning ? [sizes[0]] : sizes) {
        await page.setViewportSize(viewport);
        for (const control of [continueButton, page.getByRole("button", { name: /Human Assistance/ }), page.getByRole("button", { name: "Open rewards" }), page.getByRole("button", { name: "End session", exact: true })]) {
          await expect(control).toBeInViewport({ ratio: 1 });
        }
        await expect(page.locator(".orientation-host__art")).toBeInViewport({ ratio: 1 });
        assert(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1 && document.scrollingElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: join(output, "what-to-expect-" + (returning ? "returning-" : "") + viewport.width + "x" + viewport.height + ".png") });
      }
      await page.setViewportSize(sizes[0]);
      await page.getByRole("button", { name: "Replay narration" }).click();
      await expect(page.getByTestId("what-step-1")).toHaveAttribute("data-narrating", "true");
      await expect.poll(() => page.evaluate(() => window.orientationEvidence.played)).toBe(6);
      console.log("PASS " + (returning ? "returning" : "first-time") + " orientation, four audible stages, matching captions, no overlap, current progress and replay");
    }
    page.off("request", onRequest);
    await continueButton.click();
    await expect(page).toHaveURL(returning ? /\/results$/ : /\/assessment$/);
    const repeat = await request(api, "/welcome/arrival/start", { ...credential, requestId: randomUUID() });
    assert.equal(repeat.status, 409);
    assert(!repeat.data.identity);
  }
  console.log("PASS new and returning greetings, real Polly, one Start per arrival, and saved journey continuity");

  const expired = await confirm("expired-" + randomUUID(), { occurredAt: new Date(Date.now() - 360_000).toISOString() });
  assert.equal(expired.ok, false);
  assert.equal((await confirm("overlap-a-" + randomUUID())).ok, true);
  assert.equal((await confirm("overlap-b-" + randomUUID())).code, "WELCOME_ARRIVAL_AMBIGUOUS");
  await page.goto(app + "/welcome");
  await page.getByRole("button", { name: "Start Your Snooze Session" }).click();
  await expect(page.locator("#welcome-arrival-status")).toContainText("We couldn’t verify your arrival");
  assert.equal(await page.getByText("Marcus").count(), 0);
  const storedShopper = await page.evaluate(() => JSON.parse(sessionStorage.getItem("snooze.sessionState.v1") || "{}").shopperId);
  assert(!storedShopper);
  console.log("PASS expired and overlapping arrivals fail safely and previous visitor state clears");
} finally {
  try {
    if (provisioned) {
      assert.equal((await command("revoke")).ok, true, "The staging fixture credential must be revoked");
      console.log("PASS staging fixture credential revoked");
    }
  } finally {
    await browser?.close();
    await rm(scratch, { recursive: true, force: true });
  }
}
