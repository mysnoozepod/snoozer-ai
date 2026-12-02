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
const savedMessage = "Feedback saved. Snoozer can use it for your next step.";

async function setup(page, { holdSave = false, restTest = true } = {}) {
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
  const { journey } = await activeJourneyService.resolve({ identity, surface: "pod" });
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
    safeResolveSnoozeIdentity: async ({ shopperId, sessionId }) => ({ shopperId, sessionId }),
    safeGetCustomerProfile: async () => null,
    activeJourneyService,
    loadShowroomManifest: () => manifest,
    log: () => {},
  };
  await page.addInitScript(({ identity, journey }) => {
    globalThis.__SNOOZER_API_BASE__ = location.origin + "/dev";
    const key = "snooze.sessionState.v1";
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, JSON.stringify({ version: 2, ...identity, activeJourney: journey }));
    }
  }, { identity, journey });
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
    if (endpoint === "/ask-snoozer") {
      const { journey: current } = await activeJourneyService.resolve({ identity: body, surface: "ask_snoozer" });
      const context = hydrateAskContextFromActiveJourney(body.context, current);
      const envelope = buildConversationEnvelope({ message: body.message, context, history: body.history, manifest });
      askReads.push({ message: body.message, revision: current.revision, restTest: envelope.journey.restTest, currentPod: envelope.journey.currentPod });
      return route.fulfill({ headers, json: { ok: true, reply, activeJourney: current } });
    }
    return route.fulfill({ headers, json: { ok: true, items: [], sessionId: identity.sessionId } });
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  if (!restTest) return { configurationWrites, askReads };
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
  await expect(page.getByTestId("rest-save-favorite")).toHaveText("Favorite");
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
  await expect(page.getByText("Feedback is on this device and waiting to sync.")).toBeVisible();
  await expect(page.getByText(savedMessage)).toHaveCount(0);
  expect(fixture.configurationWrites).toHaveLength(0);
  await page.evaluate(() => history.replaceState(history.state, "", "/pod/pod-4?podLayoutState=rest-selection"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("Feedback is on this device and waiting to sync.")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(savedMessage)).toBeVisible();
  await askFromPod(page);
  expect(fixture.askReads[0].restTest).toMatchObject(expectedFeedback);
});

test("a question asked during a delayed save waits for the acknowledged revision", async ({ page }) => {
  const fixture = await setup(page, { holdSave: true });
  try {
    await expect(page.getByText("Saving feedback…")).toBeVisible();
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
  await expect(page.getByText("Couldn’t save feedback. Your ratings are still here.")).toBeVisible();
  await expect(page.getByText(savedMessage)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pressure relief: 1 out of 5" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Retry Feedback" }).click();
  await expect(page.getByText(savedMessage)).toBeVisible();
  await askFromPod(page);
  await fixture.expectGuidance();
});
