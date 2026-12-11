const { test, expect } = require("@playwright/test");
const { handleActiveJourneyRoutes } = require("../../routes/activeJourneyRoutes");
const { createActiveJourneyService, hydrateAskContextFromActiveJourney } = require("../../services/activeJourney");
const { buildConversationEnvelope } = require("../../services/askSnoozerModelCore");
const manifest = require("../../services/showroomManifest").loadShowroomManifest();

const identity = { shopperId: "feedback-fixture-shopper", sessionId: "feedback-fixture-session" };
const question = "Snoozer, what should I try next?";
const reply = "Local test response.";
const expectedFeedback = {
  productHandle: "12-inch-dual-comfort-mattress",
  ratings: { comfort: 2, pressureRelief: 1 },
  observations: [],
  favorite: false,
};
const savedMessage = "Preferences saved.";

async function setup(page, { holdSave = false, restTest = true, stationFlow = false } = {}) {
  const records = new Map();
  const activeJourneyService = createActiveJourneyService({
    load: async (id) => records.get(id) || null,
    save: async ({ recordId, journey, expectedStoredRevision }) => {
      if ((records.get(recordId)?.activeJourney.revision ?? null) !== expectedStoredRevision) {
        throw Object.assign(new Error("conditional write"), { name: "ConditionalCheckFailedException" });
      }
      records.set(recordId, { activeJourney: structuredClone(journey) });
    },
  });
  const visitIdentity = stationFlow ? { ...identity, profileId: "feedback-fixture-profile", snoozeCode: "123456" } : identity;
  const { journey, recordId } = await activeJourneyService.resolve({ identity: visitIdentity, surface: "pod" });
  if (stationFlow) {
    await activeJourneyService.transition({
      recordId,
      journey,
      expectedRevision: journey.revision,
      manifest,
      event: { type: "rest_test_feedback", payload: {
        productHandle: "12-inch-dual-comfort-mattress", podId: "pod-3", status: "completed",
        completedAt: "2026-11-29T18:00:00Z", ratings: { comfort: 3, pressureRelief: 2 },
        preferredPosition: "zero_gravity", favorite: false,
      } },
    });
  }
  const feedbackWrites = [];
  const configurationWrites = [];
  const askReads = [];
  let acknowledgedRevision = null;
  let release;
  const firstSaveResult = new Promise((resolve) => { release = resolve; });
  const deps = {
    response: (_event, status, json) => ({ status, json }),
    safeJsonBody: (event) => event.body,
    cleanIdentityValue: (value) => String(value || "").trim(),
    deriveEffectiveThreadId: (_event, body) => body.sessionId,
    safeResolveSnoozeIdentity: async ({ shopperId, sessionId, snoozeCode }) =>
      stationFlow && snoozeCode === visitIdentity.snoozeCode ? { ...visitIdentity, sessionId } : { shopperId, sessionId },
    safeGetCustomerProfile: async ({ profileId }) => stationFlow && profileId === visitIdentity.profileId
      ? { profile: { profileId, shopperId: visitIdentity.shopperId } }
      : null,
    activeJourneyService,
    loadShowroomManifest: () => manifest,
    log: () => {},
  };
  async function attach(page, seedIdentity = true) {
    await page.addInitScript(({ identity, journey, seedIdentity }) => {
      globalThis.__SNOOZER_API_BASE__ = location.origin + "/dev";
      if (!seedIdentity) return;
      const key = "snooze.sessionState.v1";
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, JSON.stringify({ version: 2, ...identity, activeJourney: journey }));
      }
    }, { identity: visitIdentity, journey, seedIdentity });
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const endpoint = url.pathname.match(/^\/(?:dev|prod|staging)(\/.*)$/)?.[1];
      if (!endpoint) return url.hostname === "127.0.0.1" ? route.continue() : route.abort("blockedbyclient");
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const body = request.postDataJSON() || {};
      if (endpoint === "/journey/resolve" || endpoint === "/journey/event") {
        const isFeedback = body.event?.type === "rest_test_feedback";
        if (body.event?.type === "configuration_changed") configurationWrites.push(body);
        if (isFeedback) {
          feedbackWrites.push(body);
          if (holdSave && feedbackWrites.length === 1 && !await firstSaveResult) {
            return route.fulfill({ status: 503, headers, json: { ok: false, message: "Temporarily unavailable." } });
          }
        }
        const result = await handleActiveJourneyRoutes({ event: { body }, method: "POST", routePath: endpoint, deps });
        if (isFeedback && result.status === 200) acknowledgedRevision = result.json.transition.revisionAfter;
        return route.fulfill({ ...result, headers });
      }
      if (endpoint === "/identity/check-in" && stationFlow) {
        if (body.snoozeCode !== visitIdentity.snoozeCode) return route.fulfill({ status: 403, headers, json: { ok: false } });
        return route.fulfill({ headers, json: { ok: true, ...visitIdentity } });
      }
      if (endpoint === "/ask-snoozer") {
        const { journey: current } = await activeJourneyService.resolve({ identity: stationFlow ? visitIdentity : body, surface: "ask_snoozer" });
        const context = hydrateAskContextFromActiveJourney(body.context, current);
        const envelope = buildConversationEnvelope({ message: body.message, context, history: body.history, manifest });
        askReads.push({ message: body.message, revision: current.revision, restTest: envelope.journey.restTest, currentPod: envelope.journey.currentPod, podTests: envelope.journey.podTests });
        return route.fulfill({ headers, json: { ok: true, reply, activeJourney: current } });
      }
      return route.fulfill({ headers, json: { ok: true, items: [], sessionId: identity.sessionId } });
    });
  }
  await attach(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  if (!restTest) return { configurationWrites, askReads, attach, feedbackWrites, release };
  await page.goto("/pod/pod-4?podLayoutState=rest-selection&restTestState=completion");
  await page.getByRole("button", { name: "Overall comfort: 2 out of 5" }).click();
  await page.getByRole("button", { name: "Pressure relief: 1 out of 5" }).click();
  await page.getByTestId("rest-save-feedback").click();
  await expect.poll(() => feedbackWrites.length).toBe(1);
  expect(feedbackWrites[0].expectedJourneyId).toBe(journey.journeyId);
  expect(feedbackWrites[0].event.payload).toMatchObject(expectedFeedback);
  return {
    release, feedbackWrites, askReads,
    async expectGuidance() {
      await expect(page.getByText(reply, { exact: true })).toBeVisible();
      expect(askReads).toHaveLength(1);
      expect(askReads[0].message).toBe(question);
      expect(acknowledgedRevision).not.toBeNull();
      expect(askReads[0].revision).toBeGreaterThanOrEqual(acknowledgedRevision);
      expect(askReads[0].restTest).toMatchObject(expectedFeedback);
    },
  };
}

test("Dual Comfort saves each selected side and shows the vendor hold at checkout", async ({ page }) => {
  const { configurationWrites, askReads } = await setup(page, { restTest: false });
  await page.goto("/pod/pod-5?podLayoutState=build-comfort");
  const left = page.locator('[data-pod-comfort-side="left"]');
  const right = page.locator('[data-pod-comfort-side="right"]');
  await expect(left).toBeVisible();
  expect(configurationWrites.find(({ event }) => event.payload.comfortLeft || event.payload.comfortRight)).toBeUndefined();
  await left.getByRole("button", { name: "Soft", exact: true }).click();
  await right.getByRole("button", { name: "Firm", exact: true }).click();
  await expect.poll(() => configurationWrites.at(-1)?.event?.payload).toMatchObject({
    productHandle: "14-inch-dual-comfort-mattress",
    comfortLeft: "Soft",
    comfortRight: "Firm",
  });
  await expect(page.getByText("Verification needed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Selected Setup to Cart" })).toHaveCount(0);
  await page.goto("/checkout/guest");
  await expect(page.locator('[data-session-guide="configuration_hold"]')).toContainText("left Soft, right Firm");
  await page.locator('[data-session-guide="configuration_hold"]').getByRole("link", { name: "Ask Snoozer" }).click();
  await expect(page.getByRole("textbox", { name: "Ask Snoozer" })).toHaveValue(/review my selections/i);
  expect(askReads).toHaveLength(0);
});

async function askFromPod(page) {
  await page.locator("[data-pod-footer-nav]").getByRole("button", { name: "Ask Snoozer" }).click();
  const composer = page.getByRole("textbox", { name: "Ask Snoozer" });
  await composer.fill(question);
  await composer.press("Enter");
}

test("acknowledged feedback reaches Snoozer on the first question", async ({ page }) => {
  const fixture = await setup(page);
  await expect(page.getByText(savedMessage)).toBeVisible();
  await expect(page.getByTestId("rest-save-favorite")).toHaveAttribute("aria-pressed", "false");
  await askFromPod(page);
  await fixture.expectGuidance();
});

test("an offline Rest Test stays pending through reload and syncs on reconnect", async ({ page, context }) => {
  const fixture = await setup(page, { restTest: false });
  await page.goto("/pod/pod-4?podLayoutState=rest-selection&restTestState=completion");
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.getByRole("button", { name: "Overall comfort: 2 out of 5" }).click();
  await page.getByRole("button", { name: "Pressure relief: 1 out of 5" }).click();
  await context.setOffline(true);
  await page.getByTestId("rest-save-feedback").click();
  await expect(page.getByText("Your preferences are on this iPad and waiting to sync.")).toBeVisible();
  await expect(page.getByText(savedMessage)).toHaveCount(0);
  expect(fixture.configurationWrites).toHaveLength(0);
  await page.evaluate(() => history.replaceState(history.state, "", "/pod/pod-4?podLayoutState=rest-selection"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("Your preferences are on this iPad and waiting to sync.")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(savedMessage)).toBeVisible();
  await askFromPod(page);
  expect(fixture.askReads[0].restTest).toMatchObject(expectedFeedback);
});

test("a question asked during a delayed save waits for the acknowledged revision", async ({ page }) => {
  const fixture = await setup(page, { holdSave: true });
  try {
    await expect(page.getByText("Saving your preferences…")).toBeVisible();
    await expect(page.getByText(savedMessage)).toHaveCount(0);
    await askFromPod(page);
    await expect(page.getByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(fixture.askReads).toHaveLength(0);
  } finally {
    fixture.release(true);
  }
  await fixture.expectGuidance();
});

test("a failed save keeps the ratings and Ask Snoozer can retry before sending", async ({ page }) => {
  const fixture = await setup(page, { holdSave: true });
  try {
    await askFromPod(page);
    await expect(page.getByRole("button", { name: "Sending…" })).toBeDisabled();
  } finally {
    fixture.release(false);
  }
  await expect(page.getByText("Your Rest Test feedback couldn’t be saved.", { exact: false })).toBeVisible();
  expect(fixture.askReads).toHaveLength(0);
  const [draft] = await page.evaluate(() => JSON.parse(sessionStorage.getItem("snooze.feedbackOutbox.v2")));
  expect(draft.feedback).toMatchObject(expectedFeedback);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await fixture.expectGuidance();
  expect(fixture.feedbackWrites).toHaveLength(2);
  expect(fixture.feedbackWrites[1].event.payload).toEqual(fixture.feedbackWrites[0].event.payload);
});

test("switching Pod screens updates the verified pod without moving the last Rest Test", async ({ page }) => {
  const fixture = await setup(page);
  await expect(page.getByText(savedMessage)).toBeVisible();
  await page.goto("/pod/pod-5?podLayoutState=rest-selection&restTestState=entry");
  await askFromPod(page);
  await fixture.expectGuidance();
  expect(fixture.askReads[0].currentPod).toMatchObject({
    podId: "pod-5", displayMattressHandle: "14-inch-dual-comfort-mattress",
    displayedSize: "Split King", baseTitle: "Premium Motion Base",
  });
  expect(fixture.askReads[0].restTest.currentPod).toBe("pod-4");
});

test("the Pod offers retry without claiming a failed save succeeded", async ({ page }) => {
  const fixture = await setup(page, { holdSave: true });
  fixture.release(false);
  await expect(page.getByText("Couldn’t save your preferences. Your choices are still here.")).toBeVisible();
  await expect(page.getByText(savedMessage)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pressure relief: 1 out of 5" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Try saving again" }).click();
  await expect(page.getByText(savedMessage)).toBeVisible();
  await askFromPod(page);
  await fixture.expectGuidance();
});

test("a separately checked-in Ask station opens with a useful question from acknowledged Pod feedback", async ({ page, browser }, testInfo) => {
  const { attach, askReads, feedbackWrites, release } = await setup(page, { restTest: false, stationFlow: true, holdSave: true });
  const advisor = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  try {
    await page.addInitScript(() => {
      sessionStorage.setItem("snooze.pod.pod-6.guidedRestTest.v1", JSON.stringify({
        version: 1, phase: "completed", durationId: "quick", startedAt: "2026-11-29T18:25:00Z",
        completedAt: "2026-11-29T18:32:00Z", stageIndex: 5, stageRemainingSeconds: 0,
        completedStageIds: ["back_flat", "side_flat", "back_recalibration", "final_flat"],
      }));
    });
    await page.setViewportSize({ width: 1180, height: 820 });
    await page.goto("/pod/pod-6?station=pod-6-ipad-01");
    await page.getByRole("button", { name: "Overall comfort: 4 out of 5" }).click();
    await page.getByRole("button", { name: "Pressure relief: 5 out of 5" }).click();
    await page.getByTestId("rest-save-feedback").click();
    await expect.poll(() => feedbackWrites.length).toBe(1);
    await expect(page.getByRole("button", { name: "Continue at Ask Snoozer" })).toHaveCount(0);
    release(true);
    await expect(page.getByText(savedMessage)).toBeVisible();
    await page.getByRole("button", { name: "Continue at Ask Snoozer" }).click();
    const handoff = page.getByRole("dialog", { name: "Continue at Ask Snoozer" });
    await expect(handoff.getByText("123456", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/pod\/pod-6$/);
    await page.screenshot({ path: testInfo.outputPath("pod-ask-snoozer-handoff.png"), mask: [handoff.getByText("123456", { exact: true })], maskColor: "#dbe6ff" });

    const ask = await advisor.newPage();
    await attach(ask, false);
    await ask.goto("/ask-snoozer?station=ask-snoozer-01&prefill=Unverified");
    await expect(ask.getByRole("heading", { name: "Ask me anything about your sleep setup." })).toBeVisible();
    await expect(ask.locator("[data-ask-rest-test-starter]")).toHaveCount(0);
    await ask.getByRole("button", { name: "Continue with Snooze Code" }).click();
    await ask.getByRole("textbox", { name: "Snooze Code" }).fill("123456");
    await ask.getByRole("button", { name: "Continue session" }).click();
    const starter = ask.locator("[data-ask-rest-test-starter]");
    await expect(starter).toContainText("You rated pressure relief higher on SnoozePod 6 and preferred Zero Gravity on SnoozePod 3.");
    await expect(ask.getByRole("textbox", { name: "Ask Snoozer" })).toHaveValue("");
    expect(askReads).toHaveLength(0);
    await ask.screenshot({ path: testInfo.outputPath("ask-snoozer-verified-arrival.png") });

    await starter.getByRole("button", { name: "Use this question" }).click();
    const composer = ask.getByRole("textbox", { name: "Ask Snoozer" });
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(/SnoozePod 6.*compatible base.*Zero Gravity/);
    expect(askReads).toHaveLength(0);
    await composer.fill((await composer.inputValue()) + " I’m shopping for a Queen.");
    await ask.getByRole("button", { name: "Send" }).click();
    await expect(ask.getByText(reply, { exact: true })).toBeVisible();
    expect(askReads).toHaveLength(1);
    expect(askReads[0].message).toMatch(/I’m shopping for a Queen/);
    expect(askReads[0].restTest).toMatchObject({ currentPod: "pod-6", ratings: { comfort: 4, pressureRelief: 5 }, favorite: false });
    expect(askReads[0].podTests).toEqual(expect.arrayContaining([
      expect.objectContaining({ podId: "pod-3", preferredPosition: "zero_gravity" }),
      expect.objectContaining({ podId: "pod-6", preferredPosition: null }),
    ]));
    await ask.getByRole("button", { name: "End session", exact: true }).click();
    await ask.getByRole("button", { name: "End this visit" }).click();
    await expect(ask.locator("[data-ask-rest-test-starter]")).toHaveCount(0);
    await expect(ask.getByText(reply, { exact: true })).toHaveCount(0);
  } finally {
    release(false);
    await advisor.close();
  }
});
