const { test, expect } = require("@playwright/test");

const WELCOME_CODE = "246810";
const WELCOME_VIEWPORTS = [
  { name: "primary-1180x820", width: 1180, height: 820 },
  { name: "compact-1024x768", width: 1024, height: 768 },
  { name: "wide-1366x768", width: 1366, height: 768 },
];

const ASSESSMENT_QUESTIONS = [
  { id: "size", text: "What size are you shopping for?", options: ["Twin", "Full", "Queen", "King"], required: true },
  { id: "motionMode", text: "Choose your motion style.", options: ["Standard Motion", "Half Split Motion", "Full Split Motion"], required: true },
  { id: "sleepPartner", text: "Do you regularly share the bed with a partner?", options: ["Yes", "No"], required: true },
  { id: "sleepPosition", text: "How do you mostly sleep: on your side, back, stomach, or a mix?", options: ["Side", "Back", "Stomach", "Mix / Combination"], required: true },
  { id: "motionSensitivity", text: "How sensitive are you to movement in the bed?", options: ["Low — movement rarely bothers me", "Medium — I notice it but can deal with it", "High — I wake up easily from movement"] },
  { id: "temperature", text: "Do you usually sleep hot, cold, or pretty neutral at night?", options: ["Hot", "Cold", "Neutral"], required: true },
  { id: "firmness", text: "If you had to choose, do you lean soft, medium, or firm for comfort?", options: ["Soft", "Medium", "Firm"], required: true },
  { id: "snore", text: "Do you personally snore or use a CPAP / sleep apnea device?", options: ["Yes", "No", "Not sure"] },
  { id: "painPoints", text: "Any back pain, pressure points, or other issues you hope the mattress can help with? (Choose all that apply or skip if none.)", options: ["Lower back", "Upper back", "Hips", "Shoulders", "Neck", "Sciatica", "General pressure relief", "Other / not listed"], multi: true, zohoType: "multiselect" },
];

const RESULTS_IMAGE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='960' height='520' viewBox='0 0 960 520'%3E%3Crect width='960' height='520' rx='40' fill='%23eef3ff'/%3E%3Cpath d='M160 330h640v70H160z' fill='%23ffffff'/%3E%3Cpath d='M205 205h550c34 0 62 28 62 62v70H143v-70c0-34 28-62 62-62z' fill='%23dbe5ff'/%3E%3C/svg%3E";

function buildCanonicalResultsFixture({ profile = "partner", imageMode = "loaded" } = {}) {
  const isPartnerProfile = profile === "partner";
  const pods = isPartnerProfile
    ? [
        {
          podId: "4",
          name: "SnoozePod 4",
          rank: 1,
          mattressHandle: "12-dual-comfort-hybrid",
          baseHandle: "premium-motion-adjustable-base",
          baseTypeKey: "adjustable",
          defaultMotionKey: "half_split",
          displayedIn: { size: "Queen", motionLabel: "Half Split Motion" },
          reasonKeys: ["partner_friendly"],
        },
        {
          podId: "1",
          name: "SnoozePod 1",
          rank: 2,
          mattressHandle: "14-hybrid",
          baseHandle: "platform-base",
          baseTypeKey: "platform",
          defaultMotionKey: "none",
          displayedIn: { size: "Queen", motionLabel: "No Motion" },
          reasonKeys: ["primary_mattress_family"],
        },
        {
          podId: "2",
          name: "SnoozePod 2",
          rank: 3,
          mattressHandle: "12-all-foam-mattress",
          baseHandle: "platform-base",
          baseTypeKey: "platform",
          defaultMotionKey: "none",
          displayedIn: { size: "Queen", motionLabel: "No Motion" },
          reasonKeys: ["fixture_size_match"],
        },
      ]
    : [
        {
          podId: "2",
          name: "SnoozePod 2",
          rank: 1,
          mattressHandle: "12-all-foam-mattress",
          baseHandle: "platform-base",
          baseTypeKey: "platform",
          defaultMotionKey: "none",
          displayedIn: { size: "Queen", motionLabel: "No Motion" },
          reasonKeys: ["side_sleeper_pressure_relief"],
        },
        {
          podId: "3",
          name: "SnoozePod 3",
          rank: 2,
          mattressHandle: "10-all-foam-mattress",
          baseHandle: "platform-base",
          baseTypeKey: "platform",
          defaultMotionKey: "none",
          displayedIn: { size: "Queen", motionLabel: "No Motion" },
          reasonKeys: ["primary_mattress_family"],
        },
        {
          podId: "1",
          name: "SnoozePod 1",
          rank: 3,
          mattressHandle: "14-hybrid",
          baseHandle: "platform-base",
          baseTypeKey: "platform",
          defaultMotionKey: "none",
          displayedIn: { size: "Queen", motionLabel: "No Motion" },
          reasonKeys: ["simple_non_motion_option"],
        },
      ];

  pods.forEach((pod, index) => {
    const shouldLoadImage =
      imageMode === "loaded" || (imageMode === "mixed" && index === 2);
    if (shouldLoadImage) pod.mattressImageUrl = RESULTS_IMAGE;
  });

  const products = [
    { handle: "12-dual-comfort-hybrid", title: '12" Dual Comfort Hybrid' },
    { handle: "14-hybrid", title: '14" Hybrid' },
    { handle: "12-all-foam-mattress", title: '12" All Foam' },
    { handle: "10-all-foam-mattress", title: '10" All Foam' },
  ];

  return {
    manifestVersion: "results-pass-4-test",
    normalizedAssessment: {
      size: "Queen",
      motionKey: isPartnerProfile ? "half_split" : "none",
      motionLabel: isPartnerProfile ? "Half Split Motion" : "No Motion",
      firmness: isPartnerProfile ? "Medium" : "Soft",
      position: "side",
      hasPartner: isPartnerProfile,
      baseType: isPartnerProfile ? "adjustable" : "none",
    },
    recommendation: {
      topPodId: pods[0].podId,
      topPodIds: pods.map((pod) => pod.podId),
      primaryMattressHandle: pods[0].mattressHandle,
      primaryMattressFamily: isPartnerProfile ? "dual-comfort" : "all-foam",
      baseHandle: isPartnerProfile ? "premium-motion-adjustable-base" : null,
      motionKey: isPartnerProfile ? "half_split" : "none",
      motionLabel: isPartnerProfile ? "Half Split Motion" : "No Motion",
      reasonKeys: pods[0].reasonKeys,
      warnings: [],
    },
    products,
    pods,
  };
}

async function stubResultsBackend(
  page,
  { profile = "partner", imageMode = "loaded", recommendationDelayMs = 0, forceFailure = false, verified = false } = {}
) {
  const fixture = buildCanonicalResultsFixture({ profile, imageMode });
  const assessment = {
    size: "Queen",
    motionMode: profile === "partner" ? "Half Split Motion" : "No Motion",
    firmness: profile === "partner" ? "Medium" : "Soft",
    sleepPosition: "Side",
    sleepPartner: profile === "partner" ? "Yes" : "No",
    baseType: profile === "partner" ? "Adjustable Base" : "No Base",
  };

  await page.addInitScript(
    ({ seededAssessment, shouldFail, verified }) => {
      sessionStorage.setItem("snooze.assessment", JSON.stringify(seededAssessment));
      sessionStorage.setItem(
        "snooze.sessionState.v1",
        JSON.stringify({
          version: 2,
          shopperId: "987654",
          ...(verified ? { profileId: "shopper#987654", snoozeCode: "987654" } : {}),
          activeJourney: shouldFail
            ? { canonicalRecommendation: { pods: [{ podId: "broken" }] } }
            : null,
        })
      );
    },
    { seededAssessment: assessment, shouldFail: forceFailure, verified }
  );

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = request.url();
    if (/\/recommendations\/resolve(?:\?|$)/i.test(url)) {
      if (recommendationDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, recommendationDelayMs));
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(fixture),
      });
      return;
    }
    if (/\/shopify\/listProducts(?:\?|$)/i.test(url)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [] }),
      });
      return;
    }
    if (/execute-api\.us-east-1\.amazonaws\.com/i.test(url)) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, message: "test fallback" }),
      });
      return;
    }
    await route.continue();
  });
}

async function stubAssessmentBackend(page, submissionsOrOptions = []) {
  const options = Array.isArray(submissionsOrOptions)
    ? { submissions: submissionsOrOptions }
    : submissionsOrOptions || {};
  const {
    submissions = [],
    questionGate,
    questionStatus = 200,
    questionPayload = { title: "Snooze Assessment", questions: ASSESSMENT_QUESTIONS },
  } = options;

  await page.addInitScript(() => {
    sessionStorage.setItem(
      "snooze.sessionState.v1",
      JSON.stringify({ version: 1, shopperId: "987654" })
    );
  });

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = request.url();
    if (/\/assessment-questions(?:\?|$)/i.test(url)) {
      if (questionGate) await questionGate;
      await route.fulfill({
        status: questionStatus,
        contentType: "application/json",
        body: JSON.stringify(questionPayload),
      });
      return;
    }
    if (request.method() === "POST" && /\/assessment$/i.test(url)) {
      submissions.push(request.postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, shopperId: "987654" }),
      });
      return;
    }
    if (/execute-api\.us-east-1\.amazonaws\.com/i.test(url)) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, message: "test fallback" }),
      });
      return;
    }
    await route.continue();
  });
}

async function selectAssessmentAnswer(page, label) {
  const choice = page.getByRole("button", { name: label, exact: true });
  await expect(choice).toBeVisible();
  await choice.click({ position: { x: 12, y: 24 } });
}

async function expectAssessmentQuestion(page, index, count, id) {
  await expect(page.locator(`[data-assessment-question-id="${id}"]`)).toBeVisible();
  await expect(page.locator('[data-assessment-question-count="true"]')).toHaveText(
    `Question ${index} of ${count}`
  );
}

async function stubBackendFailures(page, { hudTtlMs = null, requests = [] } = {}) {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (/\/hud\/tts$/i.test(url)) requests.push("hud-tts");
    if (hudTtlMs && /\/hud\/script$/i.test(url)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          speech: "Welcome to your Snooze Session. Test caption completion.",
          captions: "Welcome to your Snooze Session. Test caption completion.",
          state: "speaking",
          priority: "normal",
          ttlMs: hudTtlMs,
          voiceStyle: "default",
          actions: [],
        }),
      });
      return;
    }
    if (/execute-api\.us-east-1\.amazonaws\.com/i.test(url)) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, message: "test fallback" }),
      });
      return;
    }
    await route.continue();
  });
}

async function expectNoDocumentScroll(page) {
  const metrics = await page.evaluate(() => ({
    clientWidth: document.scrollingElement.clientWidth,
    scrollWidth: document.scrollingElement.scrollWidth,
    clientHeight: document.scrollingElement.clientHeight,
    scrollHeight: document.scrollingElement.scrollHeight,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1);
}

async function seedWhatToExpectState(page, assessmentComplete) {
  await page.addInitScript((complete) => {
    const shopperId = complete ? "246810" : "987654";
    sessionStorage.setItem(
      "snooze.sessionState.v1",
      JSON.stringify({ version: 1, shopperId })
    );
    sessionStorage.setItem(
      "snooze.snapshot",
      JSON.stringify({
        shopperId,
        exists: complete,
        shopperState: complete ? "ASSESSED" : "NEW",
        assessment: complete ? { answers: { firmness: "Soft" } } : null,
      })
    );
  }, assessmentComplete);
}

async function enrollArrival(page) {
  await page.addInitScript(() => {
    localStorage.setItem("snooze.welcome-station-credential.v1", JSON.stringify({
      stationId: "welcome-01", token: "a".repeat(43),
    }));
  });
}

async function expectWelcomeAcceptance(page) {
  const start = page.getByRole("button", { name: /Start.*Session/i });
  const help = page.getByRole("button", { name: "Human Assistance", exact: true });
  for (const control of [start, help]) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = await control.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  expect((await start.boundingBox()).y + (await start.boundingBox()).height).toBeLessThan((await help.boundingBox()).y);
  const character = page.locator("[data-welcome-avatar-panel]");
  const logo = page.getByRole("img", { name: "MySnoozePod" });
  const heading = page.getByRole("heading", { name: "Welcome To MySnoozePod!", exact: true });
  await expect(character).toBeInViewport({ ratio: 1 });
  await expect(logo).toBeInViewport({ ratio: 1 });
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Meet Snoozer, your personal sleep assistant. Let’s get you sleeping better.", { exact: true })).toBeVisible();
  const [characterBox, logoBox, startBox] = await Promise.all([character.boundingBox(), logo.boundingBox(), start.boundingBox()]);
  expect(characterBox.width).toBeGreaterThanOrEqual(495);
  expect(characterBox.height).toBeGreaterThanOrEqual(565);
  expect(logoBox.width).toBeGreaterThanOrEqual(375);
  expect(characterBox.x + characterBox.width).toBeLessThan(logoBox.x);
  expect(characterBox.x + characterBox.width).toBeLessThan(startBox.x);
  await expectNoDocumentScroll(page);
}

for (const viewport of WELCOME_VIEWPORTS) {
  test("Welcome fits " + viewport.name + " and exposes one primary Start action", async ({ page }) => {
    await page.setViewportSize(viewport);
    const requests = [];
    await stubBackendFailures(page, { requests });
    await page.goto("/welcome");
    await expectWelcomeAcceptance(page);
    await expect(page.locator('input[inputmode="numeric"]')).toHaveCount(0);
    await expect(page.getByText(/Snooze Code|Personalize Your Experience/)).toHaveCount(0);
    const start = page.getByRole("button", { name: "Start Your Snooze Session" });
    await start.focus();
    expect(await start.evaluate((node) => getComputedStyle(node).outlineWidth)).toBe("3px");
    expect(requests).toEqual([]);
  });
}

for (const returning of [false, true]) {
  test("Welcome activates a verified " + (returning ? "returning" : "first-time") + " shopper once and continues during voice", async ({ page }) => {
    await enrollArrival(page);
    await stubBackendFailures(page);
    const requests = [];
    const voiceRequests = [];
    const fixtureIdentity = { shopperId: WELCOME_CODE, snoozeCode: WELCOME_CODE, profileId: "shopper#" + WELCOME_CODE, sessionId: "verified-welcome-session" };
    const fixtureJourney = { journeyId: returning ? "existing-journey" : "new-journey", revision: returning ? 7 : 1 };
    let ready;
    const activationGate = new Promise((resolve) => { ready = resolve; });
    await page.route("**/welcome/arrival/start", async (route) => {
      requests.push(route.request().postDataJSON());
      await activationGate;
      await route.fulfill({ json: { ok: true, data: {
        ok: true, identity: fixtureIdentity, activeJourney: fixtureJourney, firstName: "Marcus", returning,
      } } });
    });
    let finishPolly;
    const pollyGate = new Promise((resolve) => { finishPolly = resolve; });
    await page.route("**/hud/tts", async (route) => {
      const text = route.request().postDataJSON().text;
      voiceRequests.push(text);
      if (!returning && text.includes("Marcus")) await pollyGate;
      await route.fulfill({ status: 503, json: { ok: false } });
    });
    await page.route(/\/assessment\/\d+$/, (route) => route.fulfill({ json: {
      exists: returning, shopperState: returning ? "ASSESSED" : "NEW",
      assessment: returning ? { answers: { firmness: "Soft" } } : null,
    } }));
    await page.route("**/journey/resolve", (route) => route.fulfill({ json: { activeJourney: fixtureJourney } }));

    await page.goto("/welcome?station=welcome-01");
    const start = page.getByRole("button", { name: "Start Your Snooze Session" });
    await start.evaluate((node) => { node.click(); node.click(); });
    await expect(page.getByRole("button", { name: "Starting Your Session…" })).toBeDisabled();
    await expectWelcomeAcceptance(page);
    await expect.poll(() => requests.length).toBe(1);
    expect(Object.keys(requests[0]).sort()).toEqual(["requestId", "stationId", "token"]);
    ready();

    await expect(page).toHaveURL(/\/what-to-expect$/);
    const caption = returning ? "Welcome back, Marcus!" : "Welcome to MySnoozePod, Marcus!";
    await expect(page.locator("[data-what-to-expect-guidance]")).toContainText(caption);
    await expect.poll(() => voiceRequests.filter((text) => text.includes("Marcus")).length).toBe(1);
    await expect(page.locator("[data-what-to-expect-guidance]")).toContainText(caption);
    const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem("snooze.sessionState.v1")));
    expect(stored.shopperId).toBe(WELCOME_CODE);
    expect(stored.activeJourney?.journeyId).toBe(fixtureJourney.journeyId);
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain("Marcus");
    await page.getByRole("button", { name: returning ? "See Your Recommended Pods" : "Start Your Sleep Assessment" }).click();
    await expect(page).toHaveURL(returning ? /\/results$/ : /\/assessment$/);
    finishPolly();
  });
}

test("Welcome clears the previous shopper and offers recovery for an unavailable arrival", async ({ page }) => {
  await enrollArrival(page);
  await seedWhatToExpectState(page, true);
  await page.addInitScript(() => { localStorage.setItem("snooze.sessionId", "previous-visitor"); });
  const requests = [];
  await stubBackendFailures(page, { requests });
  await page.route("**/welcome/arrival/start", (route) => route.fulfill({ status: 409, json: { ok: false } }));
  await page.goto("/welcome?station=welcome-01&snoozeCode=246810&name=Previous");
  await page.getByRole("button", { name: "Start Your Snooze Session" }).click();
  await expect(page.locator("#welcome-arrival-status")).toContainText("We couldn’t verify your arrival");
  await expect(page).toHaveURL(/\/welcome/);
  await expect(page.getByText(/Previous|246810/)).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("snooze.snapshot"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("snooze.sessionId"))).toBeNull();
  expect(requests).toEqual([]);
  await expectWelcomeAcceptance(page);
  await page.getByRole("button", { name: "Human Assistance", exact: true }).click();
  await expect(page.getByText("Your Snooze Session will stay right here.")).toBeVisible();
});

test("Welcome omits idle animation when reduced motion is requested", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubBackendFailures(page);
  await page.goto("/welcome");
  expect(await page.getByRole("img", { name: "Snoozer" }).evaluate((node) => getComputedStyle(node).animationName)).toBe("none");
});


for (const viewport of WELCOME_VIEWPORTS) {
  test("What To Expect fits " + viewport.name + " with a vertical journey and accessible controls", async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await seedWhatToExpectState(page, false);
    await stubBackendFailures(page);
    await page.goto("/what-to-expect");
    for (const locator of [
      page.getByRole("heading", { name: "Here’s how your Snooze Session works" }),
      page.getByRole("img", { name: "MySnoozePod" }),
      page.getByRole("button", { name: "Start Your Sleep Assessment" }),
      page.getByRole("button", { name: "Open rewards" }),
      page.getByRole("button", { name: /Human Assistance/ }),
      page.getByRole("list", { name: "Your Snooze Session stages" }),
      page.locator(".orientation-host__art"),
    ]) await expect(locator).toBeInViewport({ ratio: 1 });

    const host = await page.locator(".orientation-host").boundingBox();
    const content = await page.locator(".orientation-content").boundingBox();
    expect(host.x + host.width).toBeLessThan(content.x);
    await expect(page.getByRole("list", { name: "Your Snooze Session stages" }).getByRole("listitem")).toHaveCount(4);
    await expect(page.getByTestId("what-step-1")).toHaveAttribute("aria-current","step");
    await expect(page.getByTestId("what-step-3")).toContainText("Ask Snoozer");
    await expect(page.getByTestId("what-step-4")).toContainText("Visit Checkout Lounge");
    await expectNoDocumentScroll(page);
  });
}

function shortOrientationAudio() {
  const frames = 7800;
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write("RIFF");
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(16000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(frames * 2, 40);
  return { audioBase64: buffer.toString("base64"), contentType: "audio/wav" };
}

for (const returning of [false, true]) {
  test("What To Expect narrates all four stages in order for a " + (returning ? "returning" : "first-time") + " shopper", async ({ page }) => {
    await enrollArrival(page);
    await stubBackendFailures(page);
    const code = WELCOME_CODE;
    const speech = [];
    const fixtureIdentity = { shopperId: code, snoozeCode: code, profileId: "shopper#" + code, sessionId: "orientation-playback" };
    const activeJourney = { journeyId: "orientation-playback", revision: 1, currentSurface: "what_to_expect" };
    await page.route("**/welcome/arrival/start", (route) => route.fulfill({ json: {
      ok: true, identity: fixtureIdentity, activeJourney, firstName: "Marcus", returning,
    } }));
    await page.route(/\/assessment\/\d+$/, (route) => route.fulfill({json: {
      exists: returning, shopperState: returning ? "ASSESSED" : "NEW",
      assessment: returning ? { answers: { firmness: "Soft" } } : null,
    }}));
    await page.route("**/journey/resolve", (route) => route.fulfill({json: { activeJourney }}));
    await page.route("**/hud/tts", (route) => {
      speech.push(route.request().postDataJSON().text);
      return route.fulfill({ json: shortOrientationAudio() });
    });
    await page.goto("/welcome?station=welcome-01");
    await page.getByRole("button", { name: "Start Your Snooze Session" }).click();
    await expect(page).toHaveURL(/\/what-to-expect$/);
    const next = page.getByRole("button", { name: returning ? "See Your Recommended Pods" : "Start Your Sleep Assessment" });
    await expect(next).toBeEnabled();

    for (const [index, phrase] of ([
      returning ? "Your sleep profile is ready" : "First, we’ll build your sleep profile",
      "guided Rest Test", "Ask Snoozer", "Checkout Lounge",
    ]).entries()) {
      await expect(page.getByTestId("what-step-" + (index + 1))).toHaveAttribute("data-narrating", "true");
      await expect(page.locator("[data-what-to-expect-guidance]")).toContainText(phrase);
      await expect(page.getByTestId("what-step-" + (returning ? "2" : "1"))).toHaveAttribute("aria-current","step");
    }
    await expect(page.locator("[data-narrating=true]")).toHaveCount(0);
    expect(speech).toHaveLength(5);
    expect(speech[0]).toMatch(/Welcome (to MySnoozePod|back), Marcus!/);
    expect(speech.slice(1).every((line) => !line.includes("Marcus"))).toBe(true);
    await expect(page).toHaveURL(/\/what-to-expect$/);
    await page.getByRole("button", { name: "Replay narration" }).click();
    await expect(page.getByTestId("what-step-1")).toHaveAttribute("data-narrating", "true");
    await expect.poll(() => page.locator("[data-snoozer-voice-audio]").evaluate((audio) => audio.volume)).toBe(1);
    await next.click();
    await expect(page).toHaveURL(returning ? /\/results$/ : /\/assessment$/);
  });
}

test("What To Expect keeps captions, reduced motion, and Human Assistance available when voice fails", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seedWhatToExpectState(page, true);
  await stubBackendFailures(page);
  await page.goto("/what-to-expect");
  const step = page.getByTestId("what-step-1");
  await expect(step).toHaveAttribute("data-narrating", "true");
  await expect(step).toHaveAttribute("data-journey-state", "completed");
  await expect(page.locator("[data-what-to-expect-guidance]")).toContainText("Your sleep profile is ready");
  expect(await step.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");
  const mute = page.getByRole("button", { name: "Mute Snoozer" });
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-what-to-expect-guidance]")).toContainText("Your sleep profile is ready");
  await page.getByRole("button", { name: /Human Assistance/ }).click();
  await expect(page.getByText("Please ask Brandy or a sleep specialist. Your session will stay open.")).toBeVisible();
  await expect(page.locator("[data-narrating=true]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "See Your Recommended Pods" })).toBeEnabled();
});


test("What To Expect keeps later progress separate from the narrated step", async ({ page }) => {
  await stubBackendFailures(page);
  const activeJourney = {
    journeyId: "confirmed-progress", revision: 8, currentSurface: "what_to_expect",
    canonicalRecommendation: { snapshotId: "confirmed-assessment" },
    podFeedback: { "pod-1": { completedAt: "2026-12-04T01:00:00Z" } },
    fieldRevisions: { currentGoal: 8 },
  };
  await page.addInitScript((journey) => {
    sessionStorage.setItem("snooze.sessionState.v1", JSON.stringify({
      version: 2, shopperId: "246810", snoozeCode: "246810", sessionId: "showroom-progress", activeJourney: journey,
    }));
  }, activeJourney);
  await page.route("**/journey/resolve", (route) => route.fulfill({ json: { activeJourney } }));
  await page.route("**/identity/check-in", (route) => route.fulfill({ json: { ok: true, shopperId: "246810", snoozeCode: "246810" } }));
  await page.goto("/what-to-expect");
  await expect(page.getByTestId("what-step-1")).toHaveAttribute("data-narrating", "true");
  for (const index of [1, 2, 3]) {
    await expect(page.getByTestId("what-step-" + index)).toHaveAttribute("data-journey-state", "completed");
  }
  await expect(page.getByTestId("what-step-4")).toHaveAttribute("aria-current", "step");
  await expect(page.getByRole("button", { name: "See Your Recommended Pods" })).toBeEnabled();
});

test("Assessment keeps a complete recovery shell visible while realistic questions initialize", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  let finishLoading;
  const questionGate = new Promise((resolve) => { finishLoading = resolve; });
  await stubAssessmentBackend(page, { questionGate });
  await page.goto("/assessment", { waitUntil: "domcontentloaded" });

  const loadingShell = page.locator('[data-assessment-loading="true"]');
  await expect(loadingShell).toBeVisible();
  await expect(loadingShell.locator('[data-assessment-layout="true"]')).toBeVisible();
  await expect(loadingShell.locator('[data-assessment-coach="true"]')).toBeVisible();
  await expect(loadingShell.locator('[data-assessment-snoozer="true"]')).toBeVisible();
  await expect(loadingShell.locator('[data-assessment-question-panel="true"]')).toBeVisible();
  await expect(loadingShell.locator('[data-assessment-question-count="true"]')).toHaveText(
    "Preparing"
  );
  await expect(page.getByRole("progressbar", { name: "Assessment progress" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preparing your first question…" })).toBeVisible();
  await expect(page.getByTestId("persistent-human-assistance")).toBeVisible();
  await expect(page.locator('[data-rewards-placement="inline"]')).toBeVisible();
  await expectNoDocumentScroll(page);

  finishLoading();
  await expectAssessmentQuestion(page, 1, 9, "size");
  await expect(page.locator('[data-assessment-choice="true"]')).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "What mattress size are you shopping for?" })).toBeVisible();
  await expect(loadingShell).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test("Assessment shows an explicit retry state when the questions request fails", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await stubAssessmentBackend(page, {
    questionStatus: 503,
    questionPayload: { message: "Assessment questions are temporarily unavailable." },
  });
  await page.goto("/assessment", { waitUntil: "domcontentloaded" });

  const errorShell = page.locator('[data-assessment-error="true"]');
  await expect(errorShell).toBeVisible();
  await expect(errorShell.locator('[data-assessment-layout="true"]')).toBeVisible();
  await expect(errorShell.locator('[data-assessment-coach="true"]')).toBeVisible();
  await expect(errorShell.locator('[data-assessment-snoozer="true"]')).toBeVisible();
  await expect(errorShell.locator('[data-assessment-question-panel="true"]')).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(
    "Assessment questions are temporarily unavailable."
  );
  await expect(page.getByRole("button", { name: "Try Again" })).toBeVisible();
  await expect(page.locator('[data-assessment-question-id]')).toHaveCount(0);
  await expect(page.getByTestId("persistent-human-assistance")).toBeVisible();
  await expect(page.locator('[data-rewards-placement="inline"]')).toBeVisible();
  await expectNoDocumentScroll(page);
  expect(pageErrors).toEqual([]);
});

test("Assessment keeps Question 1 contained at all required showroom viewports", async ({ browser }) => {
  for (const viewport of WELCOME_VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
    });
    const page = await context.newPage();
    await stubAssessmentBackend(page);
    await page.goto("/assessment", { waitUntil: "domcontentloaded" });
    await expectAssessmentQuestion(page, 1, 9, "size");
    await expect(page.getByRole("heading", { name: "What mattress size are you shopping for?" })).toBeVisible();
    await expect(page.getByText("We’ll use this to match mattress and base options.")).toBeVisible();
    await expect(page.getByText("Choose", { exact: true })).toHaveCount(0);
    await expect(page.locator('img[alt="MySnoozePod"]')).toHaveAttribute(
      "src",
      /mysnoozepod-logo-welcome\.png$/
    );

    const layout = await page.evaluate(() => {
      const rect = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const bounds = node.getBoundingClientRect();
        return {
          left: bounds.left,
          right: bounds.right,
          top: bounds.top,
          bottom: bounds.bottom,
          width: bounds.width,
          height: bounds.height,
        };
      };
      const overlaps = (left, right) =>
        Boolean(
          left &&
            right &&
            left.left < right.right &&
            left.right > right.left &&
            left.top < right.bottom &&
            left.bottom > right.top
        );
      const content = [
        rect('[data-assessment-snoozer="true"]'),
        rect('[data-assessment-question-panel="true"]'),
      ];
      const human = rect('[data-testid="persistent-human-assistance"]');
      const rewards = rect('[data-rewards-placement="inline"]');
      const logo = rect('img[alt="MySnoozePod"]');
      return {
        snoozer: content[0],
        panel: content[1],
        choiceHeights: Array.from(document.querySelectorAll('[data-assessment-choice="true"]')).map(
          (node) => node.getBoundingClientRect().height
        ),
        humanOverlapsContent: content.some((bounds) => overlaps(human, bounds)),
        rewardsOverlapsLogo: overlaps(rewards, logo),
      };
    });

    expect(layout.snoozer.width, viewport.name).toBeGreaterThanOrEqual(190);
    expect(layout.panel.bottom, viewport.name).toBeLessThanOrEqual(viewport.height + 1);
    expect(layout.choiceHeights.length, viewport.name).toBe(4);
    expect(Math.min(...layout.choiceHeights), viewport.name).toBeGreaterThanOrEqual(48);
    expect(layout.humanOverlapsContent, viewport.name).toBeFalsy();
    expect(layout.rewardsOverlapsLogo, viewport.name).toBeFalsy();
    await expectNoDocumentScroll(page);
    await context.close();
  }
});

test("Assessment preserves auto-advance, Back restoration, progress, long answers, and submission", async ({ page }) => {
  const submissions = [];
  await stubAssessmentBackend(page, submissions);
  await page.goto("/assessment", { waitUntil: "domcontentloaded" });
  await expectAssessmentQuestion(page, 1, 9, "size");

  const queen = page.getByRole("button", { name: "Queen", exact: true });
  await queen.focus();
  await expect(queen).toBeFocused();
  await queen.press("Enter");
  await expectAssessmentQuestion(page, 2, 9, "baseType");
  await expect(page.getByRole("progressbar", { name: "Assessment progress" })).toHaveAttribute(
    "aria-valuenow",
    "11"
  );

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expectAssessmentQuestion(page, 1, 9, "size");
  await expect(queen).toHaveAttribute("aria-pressed", "true");
  await expect(queen).toHaveCSS("border-color", "rgb(47, 87, 232)");

  await queen.click({ position: { x: 14, y: 24 } });
  await expectAssessmentQuestion(page, 2, 9, "baseType");
  await selectAssessmentAnswer(page, "Mattress Only");
  await expectAssessmentQuestion(page, 3, 9, "sleepPartner");
  await selectAssessmentAnswer(page, "No");
  await expectAssessmentQuestion(page, 4, 9, "sleepPosition");
  await selectAssessmentAnswer(page, "Side");
  await expectAssessmentQuestion(page, 5, 9, "motionSensitivity");
  await selectAssessmentAnswer(page, "Medium — I notice it but can deal with it");
  await expectAssessmentQuestion(page, 6, 9, "temperature");
  await selectAssessmentAnswer(page, "Neutral");

  await expectAssessmentQuestion(page, 7, 9, "firmness");
  await expect(page.getByRole("heading", { name: /lean soft, medium, or firm/i })).toBeVisible();
  await expectNoDocumentScroll(page);
  await selectAssessmentAnswer(page, "Medium");
  await expectAssessmentQuestion(page, 8, 9, "snore");
  await selectAssessmentAnswer(page, "No");

  await expectAssessmentQuestion(page, 9, 9, "painPoints");
  const longQuestionChoices = page.locator('[data-assessment-question-id="painPoints"] [data-assessment-choice="true"]');
  await expect(longQuestionChoices).toHaveCount(8);
  const touchTargets = await longQuestionChoices.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().height)
  );
  expect(Math.min(...touchTargets)).toBeGreaterThanOrEqual(48);
  await expectNoDocumentScroll(page);

  await selectAssessmentAnswer(page, "Lower back");
  await expect(page.getByRole("button", { name: "Lower back", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await page.getByRole("button", { name: "Finish & View Results" }).click();
  await expect(page).toHaveURL(/\/results$/, { timeout: 8_000 });
  expect(submissions).toHaveLength(1);
  expect(submissions[0].answers || submissions[0].assessment || submissions[0]).toMatchObject({
    size: "Queen",
    baseType: "Mattress Only",
    firmness: "Medium",
    painPoints: ["Lower back"],
  });
});

test("Assessment honors touch input and reduced motion", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await stubAssessmentBackend(page);
  await page.goto("/assessment", { waitUntil: "domcontentloaded" });
  await expectAssessmentQuestion(page, 1, 9, "size");

  const snoozerTransform = await page
    .locator('[data-assessment-snoozer="true"]')
    .evaluate((node) => getComputedStyle(node).transform);
  expect(snoozerTransform).toBe("none");

  const twin = page.getByRole("button", { name: "Twin", exact: true });
  const bounds = await twin.boundingBox();
  expect(bounds).toBeTruthy();
  await page.touchscreen.tap(bounds.x + 12, bounds.y + bounds.height / 2);
  await expectAssessmentQuestion(page, 2, 9, "baseType");
  await expectNoDocumentScroll(page);
  await context.close();
});

test("Assessment narrates one question at a time and explains King-only motion while Queen is selected", async ({ page }) => {
  await stubAssessmentBackend(page);
  const spoken = [];
  await page.route("**/hud/tts", (route) => {
    spoken.push(route.request().postDataJSON().text);
    return route.fulfill({ json: shortOrientationAudio() });
  });
  await page.goto("/assessment");
  const caption = page.locator("[data-assessment-coach] [aria-live]");
  await expect(caption).toHaveText("Let’s start with bed size. What mattress size are you shopping for?");
  await expect.poll(() => spoken[0]).toBe("Let’s start with bed size. What mattress size are you shopping for?");
  await page.getByRole("button", { name: "Queen", exact: true }).dblclick();
  await expectAssessmentQuestion(page, 2, 9, "baseType");
  await page.getByRole("button", { name: "Adjustable Base", exact: true }).click();
  await expectAssessmentQuestion(page, 3, 10, "motionMode");
  await expect(page.getByRole("heading", { name: "How would you like your bed to move?" })).toBeVisible();
  await expect(page.getByText("You chose a Queen mattress and an adjustable base.")).toBeVisible();
  await expect(caption).toContainText("Full Split Motion is available in King.");
  const full = page.getByRole("button", { name: /Full Split Motion/ });
  await expect(full).toBeDisabled();
  await expect(full).toContainText("Available in King");
  await expect(page.getByRole("button", { name: /Half Split Motion/ })).toBeEnabled();
  await expect.poll(() => spoken.filter((text) => text.includes("Full Split Motion is available in King.")).length).toBe(1);
  await page.getByRole("button",{name:"Mute Snoozer"}).click();
  await expect(page.getByRole("button",{name:"Mute Snoozer"})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{name:"Replay question"}).click();
  await expect(caption).toContainText("Full Split Motion is available in King.");
  await expectNoDocumentScroll(page);
});


test("Results presents deterministic shared-sleep guidance without changing the ranked top three", async ({ page }) => {
  await stubResultsBackend(page, { profile: "partner" });
  await page.goto("/results", { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-results-state="ready"]')).toBeVisible();
  await expect(page.getByText("Your First Stop", { exact: true })).toBeVisible();
  await expect(page.getByText("Also Recommended", { exact: true })).toBeVisible();
  await expect(page.locator('[data-results-lead="true"]')).toContainText("SnoozePod 4");
  await expect(page.locator('[data-results-lead="true"]')).toContainText('12" Dual Comfort Mattress');
  await expect(page.locator('[data-results-lead-reason="true"]')).toHaveText(
    "Strong shared-sleep option to compare."
  );
  await expect(page.locator('[data-results-secondary-rank="2"]')).toContainText("SnoozePod 1");
  await expect(page.locator('[data-results-secondary-rank="2"] [data-results-secondary-reason="true"]')).toHaveText(
    "Good feel-family compare."
  );
  await expect(page.locator('[data-results-secondary-rank="3"]')).toContainText("SnoozePod 2");
  await expect(page.locator('[data-results-secondary-rank="3"] [data-results-secondary-reason="true"]')).toHaveText(
    "Good compare for your selected size."
  );
  await expect(page.locator('[data-results-snoozer="true"]')).toBeVisible();
  await expect(page.locator('img[alt="MySnoozePod"]')).toHaveAttribute(
    "src",
    /mysnoozepod-logo-welcome\.png$/
  );
  await expect(page.getByText("Next To Try", { exact: true })).toHaveCount(0);
  await expect(page.getByText("View pod", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Also available to test", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ask Snoozer" })).toHaveCount(1);
  await expect(page.getByTestId("persistent-human-assistance").getByRole("button", { name: "Ask Snoozer" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Talk to Human" })).toHaveCount(0);

  const rankedPodLabels = page.locator("[data-results-content]").getByRole("heading", { name: /^SnoozePod\s*\d+$/ });
  await expect(rankedPodLabels).toHaveCount(3);
  await expect(page.locator('[data-testid="persistent-human-assistance"]')).toBeVisible();
  await expect(page.locator('[data-rewards-placement="inline"]')).toBeVisible();
  await expectNoDocumentScroll(page);
});

test("Results reason copy changes with deterministic pressure-relief metadata", async ({ page }) => {
  await stubResultsBackend(page, { profile: "pressure" });
  await page.goto("/results", { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-results-state="ready"]')).toBeVisible();
  await expect(page.locator('[data-results-lead="true"]')).toContainText("SnoozePod 2");
  await expect(page.locator('[data-results-lead-reason="true"]')).toHaveText(
    "Pressure-relief match worth testing first."
  );
  await expect(page.locator('[data-results-lead-reason="true"]')).not.toHaveText(
    "Strong shared-sleep option to compare."
  );
  await expect(page.locator('[data-results-secondary-rank="2"]')).toContainText("SnoozePod 3");
  await expect(page.locator('[data-results-secondary-rank="3"]')).toContainText("SnoozePod 1");
  await expectNoDocumentScroll(page);
});

test("Results keeps visible loading and unavailable states instead of a blank shell", async ({ browser }) => {
  const loadingContext = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const loadingPage = await loadingContext.newPage();
  await stubResultsBackend(loadingPage, { recommendationDelayMs: 1_200 });
  await loadingPage.goto("/results", { waitUntil: "domcontentloaded" });
  await expect(loadingPage.locator('[data-results-state="loading"]')).toBeVisible();
  await expect(loadingPage.locator('[data-results-status="loading"]')).toContainText(
    "Preparing your pod matches"
  );
  await expect(loadingPage.locator('[data-results-snoozer="true"]')).toBeVisible();
  await expect(loadingPage.locator('img[alt="MySnoozePod"]')).toBeVisible();
  await expect(loadingPage.locator('[data-testid="persistent-human-assistance"]')).toBeVisible();
  await expect(loadingPage.locator('[data-rewards-placement="inline"]')).toBeVisible();
  await expectNoDocumentScroll(loadingPage);
  await expect(loadingPage.locator('[data-results-state="ready"]')).toBeVisible();
  await loadingContext.close();

  const errorContext = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const errorPage = await errorContext.newPage();
  const pageErrors = [];
  errorPage.on("pageerror", (error) => pageErrors.push(error.message));
  await stubResultsBackend(errorPage, { forceFailure: true });
  await errorPage.goto("/results", { waitUntil: "domcontentloaded" });
  await expect(errorPage.locator('[data-results-state="error"]')).toBeVisible();
  await expect(errorPage.locator('[data-results-status="error"]')).toContainText("Results unavailable");
  await expect(errorPage.locator('[data-results-snoozer="true"]')).toBeVisible();
  await expect(errorPage.locator('[data-testid="persistent-human-assistance"]')).toBeVisible();
  await expect(errorPage.locator('[data-rewards-placement="inline"]')).toBeVisible();
  await expectNoDocumentScroll(errorPage);
  expect(pageErrors).toEqual([]);
  await errorContext.close();
});

test("Results preserves ranking and reasons when lead and secondary imagery are unavailable", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await stubResultsBackend(page, { profile: "partner", imageMode: "mixed" });
  await page.goto("/results", { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-results-state="ready"]')).toBeVisible();
  await expect(page.locator('[data-results-image="lead"]')).toHaveAttribute(
    "data-results-image-status",
    "failed"
  );
  await expect(page.locator('[data-results-image="secondary-2"]')).toHaveAttribute(
    "data-results-image-status",
    "failed"
  );
  await expect(page.locator('[data-results-image="secondary-3"]')).toHaveAttribute(
    "data-results-image-status",
    "loaded"
  );
  await expect(page.getByText("Image unavailable", { exact: true })).toHaveCount(2);
  await expect(page.locator('[data-results-lead="true"]')).toContainText("SnoozePod 4");
  await expect(page.locator('[data-results-lead-reason="true"]')).toBeVisible();
  await expect(page.locator('[data-results-secondary-rank="2"] [data-results-secondary-reason="true"]')).toBeVisible();
  expect(pageErrors).toEqual([]);
  await expectNoDocumentScroll(page);
});

test("Results stays contained across supported kiosk viewports", async ({ browser }) => {
  for (const viewport of WELCOME_VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await stubResultsBackend(page, { profile: "partner" });
    await page.goto("/results", { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-results-state="ready"]')).toBeVisible();
    await expect(page.locator('[data-results-lead="true"]')).toBeVisible();
    await expect(page.locator('[data-results-snoozer-guidance="true"]')).toBeVisible();
    await expect(page.locator('[data-results-lead-reason="true"]')).toBeVisible();
    await expect(page.locator('[data-results-secondary-rank="2"]')).toBeVisible();
    await expect(page.locator('[data-results-secondary-rank="3"]')).toBeVisible();
    await expect(page.locator('[data-results-image="lead"]')).toBeVisible();
    const logo = page.locator('img[alt="MySnoozePod"]');
    await expect(logo).toBeVisible();
    await expect
      .poll(() => logo.evaluate((node) => ({ complete: node.complete, width: node.naturalWidth })))
      .toMatchObject({ complete: true, width: 2172 });
    await expect(page.locator('[data-testid="persistent-human-assistance"]')).toBeVisible();
    await expect(page.locator('[data-rewards-placement="inline"]')).toBeVisible();
    for (const element of [
      page.locator("[data-results-display]"),
      page.getByRole("button", { name: "Open Rest Test" }),
      page.locator('[data-results-secondary-rank="3"]'),
      page.locator('[data-testid="persistent-human-assistance"]'),
    ]) {
      await expect(element).toBeInViewport({ ratio: 1 });
    }
    await expect(page.locator('[data-results-content="true"]')).toHaveCSS("transform", "none");
    const leadHeading = page.locator('[data-results-lead="true"] h1');
    const leadImage = page.locator('[data-results-image="lead"]');
    const [headingBox, imageBox] = await Promise.all([
      leadHeading.boundingBox(),
      leadImage.boundingBox(),
    ]);
    expect(headingBox).toBeTruthy();
    expect(imageBox).toBeTruthy();
    expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(imageBox.x + 1);
    await expectNoDocumentScroll(page);
    await context.close();
  }
});

test("Results sends an authorized review station to the recommended Rest Test", async ({ page }) => {
  await stubResultsBackend(page, { profile: "pressure" });
  await page.goto("/results");
  await expect(page.locator("[data-results-snoozer-guidance]")).toContainText("notice how your shoulder and hip settle");
  await page.getByRole("button", { name: "Open Rest Test" }).click();
  await expect(page).toHaveURL(/\/pod\/pod-2\?stage=rest$/);
  await expect(page.getByTestId("rest-test-entry")).toBeVisible();
});

test("Results keeps the kiosk handoff on Results and shows only a verified shopper’s code", async ({ browser }) => {
  for (const verified of [true, false]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await stubResultsBackend(page, { verified });
    await page.goto("/results?station=welcome-01");
    const button = page.getByRole("button", { name: "How to Start Your Rest Test" });
    await expect(button).toBeVisible();
    await expect(page.locator("[data-results-display]")).toContainText(
      "Split Head King · Medium Soft / Medium Firm · Split Head Motion Base"
    );
    await expect(page.getByText("987654", { exact: true })).not.toBeVisible();
    await button.click();
    const dialog = page.getByRole("dialog", { name: "Go to SnoozePod 4" });
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/\/results$/);
    if (verified) {
      await expect(dialog).toContainText("Continue with Snooze Code");
      await expect(dialog.getByText("987654", { exact: true })).toBeVisible();
    } else {
      await expect(dialog).toContainText("Ask a team member");
      await expect(dialog.getByText("987654", { exact: true })).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(button).toBeFocused();
    await context.close();
  }
});
