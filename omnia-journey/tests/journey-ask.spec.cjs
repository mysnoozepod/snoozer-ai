const { test, expect } = require("@playwright/test");

function journeyScreen(page) {
  const frame = page.frameLocator("iframe");
  return {
    frame,
    ask: frame.locator(".journey-ask-trigger"),
    panel: frame.getByRole("region", { name: "Ask Snoozer" }),
    help: frame.getByRole("button", { name: /Human Assistance/ }),
  };
}

async function checkIn(frame) {
  await frame.getByRole("button", { name: "Start Your Snooze Session" }).click();
  await expect(frame.getByRole("button", { name: "Start Your Sleep Assessment" })).toBeVisible();
}

test("Ask Snoozer is available throughout the visit and opens in place", async ({ page }) => {
  await page.goto("/walkthrough");
  const { frame, ask, panel, help } = journeyScreen(page);
  await expect(ask).toBeVisible();
  await expect(help).toBeVisible();
  await expect(panel).toHaveCount(0);
  await ask.click();
  await expect(panel.getByRole("button", { name: "What happens during my visit?" })).toBeVisible();
  await panel.getByRole("button", { name: "Close Ask Snoozer" }).click();
  await expect(ask).toBeFocused();

  await checkIn(frame);
  await ask.click();
  await expect(panel.getByRole("button", { name: "What happens in a Rest Test?" })).toBeVisible();
  await panel.getByRole("button", { name: "Close Ask Snoozer" }).click();
  await frame.getByRole("button", { name: "Start Your Sleep Assessment" }).click();
  await ask.click();
  await expect(panel.getByRole("button", { name: "How do I choose a firmness?" })).toBeVisible();
  await expect(frame.locator("[data-assessment-question-id=size]")).toBeVisible();

  await page.getByRole("button", { name: "4 · Checkout Lounge" }).click();
  await expect(panel).toHaveCount(0);
  await expect(help).toBeVisible();
  await ask.click();
  await expect(panel.getByRole("button", { name: "What’s included in my setup?" })).toBeVisible();
  await expect(frame.locator("[data-pwa-device]")).toHaveAttribute("data-pwa-device", "checkout-01");

  await page.getByRole("button", { name: "3 · Ask Snoozer" }).click();
  await expect(frame.locator("[data-ask-snoozer-workspace]")).toBeVisible();
  await expect(ask).toHaveCount(0);
});

test("the Pod nudge waits sixty idle seconds, never opens the panel, and offers the actual stage’s questions", async ({ page }) => {
  await page.clock.install();
  await page.goto("/walkthrough");
  const { frame, ask, panel, help } = journeyScreen(page);
  await checkIn(frame);
  await page.getByRole("button", { name: "2 · Pod iPad" }).click();
  await page.getByLabel("Choose a SnoozePod").selectOption("3");
  await expect(frame.getByRole("button", { name: "Start Rest Test" })).toBeVisible();
  await page.evaluate(() => {
    sessionStorage.setItem("snooze.pod.pod-3.guidedRestTest.v1", JSON.stringify({
      version: 2, phase: "positioning", durationId: "quick", stageIndex: 3,
      startedAt: new Date().toISOString(), stageRemainingSeconds: 75,
      completedStageIds: ["back_flat", "side_flat", "back_recalibration"],
    }));
  });
  await page.reload();
  await frame.getByRole("button", { name: "Resume Test" }).click();
  await expect(frame.getByRole("heading", { name: "See Zero Gravity in motion" })).toBeVisible();
  await page.clock.fastForward(45_000);
  await expect(ask).not.toHaveAttribute("data-ask-nudge", "true");
  await frame.getByRole("heading", { name: "See Zero Gravity in motion" }).click();
  await page.clock.fastForward(45_000);
  await expect(ask).not.toHaveAttribute("data-ask-nudge", "true");
  await page.clock.fastForward(16_000);
  await expect(ask).toHaveAttribute("data-ask-nudge", "true");
  await expect(panel).toHaveCount(0);
  await expect(help).toBeVisible();

  await ask.click();
  await expect(panel.getByRole("button", { name: "What does Zero Gravity do?" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Can I skip motion?" })).toBeVisible();
  await expect(ask).not.toHaveAttribute("data-ask-nudge", "true");
  await expect(frame.getByRole("button", { name: "I’m in position" })).toBeInViewport();
  await expect(frame.getByRole("button", { name: "Skip motion", exact: true })).toBeInViewport();

  const request = page.waitForRequest((candidate) => candidate.url().endsWith("/dev/ask-snoozer") && candidate.method() === "POST");
  await panel.getByRole("button", { name: "What does Zero Gravity do?" }).click();
  const payload = (await request).postDataJSON();
  expect(payload.message).toBe("What does Zero Gravity do?");
  expect(payload.page.referrerRoute).toBe("/pod/pod-3");
  expect(payload.page.device).toMatchObject({ deviceId: "pod-3-ipad-01", podId: "pod-3" });
  await expect(panel.getByRole("log")).toContainText("I can help you compare what you felt.");
  await panel.getByRole("button", { name: "Close Ask Snoozer" }).press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(frame.getByRole("heading", { name: "See Zero Gravity in motion" })).toBeVisible();

  await page.getByLabel("Choose a SnoozePod").selectOption("6");
  await expect(frame.getByRole("button", { name: "Start Rest Test" })).toBeVisible();
  await ask.click();
  await expect(panel.getByRole("button", { name: "What should I notice on this mattress?" })).toBeVisible();
  await expect(panel.getByRole("button", { name: /Zero Gravity|skip motion/i })).toHaveCount(0);
});

test("motion is available immediately and the full Snoozer pose fits a short desktop window", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/walkthrough");
  const { frame } = journeyScreen(page);
  await checkIn(frame);
  await page.getByRole("button", { name: "2 · Pod iPad" }).click();
  await page.getByLabel("Choose a SnoozePod").selectOption("3");
  await expect(frame.getByRole("button", { name: "Try the motion base" })).toHaveCount(0);
  await frame.getByRole("button", { name: "Start Rest Test" }).click();
  await expect(frame.getByTestId("rest-test-active")).toHaveAttribute("data-rest-test-stage", "back_flat");
  await expect(frame.getByRole("button", { name: "I’m in position" })).toHaveCount(0);
  await expect(frame.getByText(/use the .*remote/i)).toHaveCount(0);
  await frame.getByRole("button", { name: "Motion base", exact: true }).click();
  await expect(frame.getByRole("heading", { name: "See Zero Gravity in motion" })).toBeVisible();
  await expect(frame.getByRole("button", { name: "I’m in position" })).toBeVisible();
  await frame.getByRole("button", { name: "Mattress", exact: true }).click();
  const pose = frame.getByTestId("rest-test-pose");
  await expect(pose).toBeVisible();
  await expect(pose).toHaveAttribute("data-rest-test-pose-stage", "back_flat");
  await expect(frame.getByRole("button", { name: "I’m in position" })).toBeVisible();

  await page.locator("iframe").evaluate((iframe) => {
    Object.assign(iframe.style, { width: "1280px", height: "530px", transform: "none" });
  });
  const bounds = await pose.evaluate(async (image) => {
    await image.decode();
    const outer = image.parentElement.getBoundingClientRect();
    const inner = image.getBoundingClientRect();
    return { clipped: inner.bottom > outer.bottom + 1 || inner.top < outer.top - 1 || inner.width > outer.width + 1, fit: getComputedStyle(image).objectFit };
  });
  expect(bounds).toEqual({ clipped: false, fit: "contain" });

  await frame.getByRole("button", { name: "Motion base", exact: true }).click();
  await expect(frame.getByRole("heading", { name: "See Zero Gravity in motion" })).toBeVisible();
  await frame.getByRole("button", { name: "Preferences", exact: true }).click();
  await expect(frame.getByRole("button", { name: "I’m flat" })).toBeVisible();
  await frame.getByRole("button", { name: "I’m flat" }).click();
  await expect(frame.getByRole("heading", { name: "How did this bed feel?" })).toBeVisible();

  await page.getByLabel("Choose a SnoozePod").selectOption("6");
  await expect(frame.getByRole("button", { name: "Start Rest Test" })).toBeVisible();
  await expect(frame.getByRole("button", { name: "Try the motion base" })).toHaveCount(0);
});

test("the interactive remote previews each preset and raises the Zero Gravity head before the legs", async ({ page }) => {
  await page.goto("/walkthrough");
  const { frame } = journeyScreen(page);
  await page.getByRole("button", { name: "2 · Pod iPad" }).click();
  await frame.getByRole("button", { name: "Start Rest Test" }).click();
  await frame.getByRole("button", { name: "Motion base", exact: true }).click();
  const figure = frame.getByTestId("rest-motion-visual");
  const remote = figure.getByRole("group", { name: "Motion base remote preview" });
  const zero = remote.getByRole("button", { name: "Zero G" });
  const snore = remote.getByRole("button", { name: "Snore" });
  await expect(zero).toHaveAttribute("aria-pressed", "true");
  const timing = await figure.evaluate((node) => {
    const head = getComputedStyle(node.querySelector(".rest-motion-deck--head"));
    const legs = getComputedStyle(node.querySelector(".rest-motion-deck--legs"));
    return { headEnd: parseFloat(head.animationDelay) + parseFloat(head.animationDuration), legsStart: parseFloat(legs.animationDelay) };
  });
  expect(timing.headEnd).toBeGreaterThan(0);
  expect(timing.legsStart).toBeGreaterThanOrEqual(timing.headEnd);
  await snore.click();
  await expect(snore).toHaveAttribute("aria-pressed", "true");
  await expect(zero).toHaveAttribute("aria-pressed", "false");
  await expect(figure.getByRole("status")).toHaveText("Preview: Snore");
  const side = remote.getByRole("button", { name: "Side sleep" });
  await side.press("Enter");
  await expect(side).toHaveAttribute("aria-pressed", "true");
  await remote.getByRole("button", { name: "Foot up" }).click();
  await expect(figure.getByRole("status")).toHaveText("Preview: Manual adjustment");
  await expect(side).toHaveAttribute("aria-pressed", "false");
  const flat = remote.getByRole("button", { name: "Flat" });
  await flat.click();
  await expect(flat).toHaveAttribute("aria-pressed", "true");
  await expect(frame.getByTestId("rest-test-active")).toHaveAttribute("data-rest-test-stage", "zero_gravity");
  await expect(frame.getByRole("button", { name: "I’m in position" })).toBeVisible();
});

test("direct Pod review saves an existing preference draft to Alex's visit and carries it to Ask Snoozer", async ({ page }) => {
  await page.goto("/walkthrough");
  const { frame } = journeyScreen(page);
  await expect(frame.getByRole("button", { name: "Start Your Snooze Session" })).toBeVisible();
  await page.evaluate(() => {
    sessionStorage.setItem("walkthrough.section", "pod");
    sessionStorage.setItem("snooze.pod.pod-1.guidedRestTest.v1", JSON.stringify({
      version: 2, phase: "completed", completionStatus: "incomplete", stageIndex: 6, durationId: "quick", stageRemainingSeconds: 0,
      startedAt: new Date(Date.now() - 120_000).toISOString(), completedAt: new Date().toISOString(),
      completedStageIds: ["back_flat"], ratings: { comfort: 5, pressureRelief: 5, support: 2 },
      observations: ["liked_mattress"],
    }));
  });
  await page.reload();
  await expect(frame.getByRole("heading", { name: "How did this bed feel?" })).toBeVisible();
  const saved = page.waitForResponse((response) => {
    const request = response.request();
    return request.url().endsWith("/dev/journey/event") && request.method() === "POST" &&
      request.postDataJSON().event?.type === "rest_test_feedback";
  });
  await frame.getByRole("button", { name: "Save my preferences" }).click();
  const { ok, activeJourney, transition } = await (await saved).json();
  expect(ok).toBe(true);
  expect(transition.revisionAfter).toBe(activeJourney.revision);
  expect(activeJourney.restTestState).toMatchObject({
    podId: "pod-1", ratings: { comfort: 5, pressureRelief: 5, support: 2 },
    observations: ["liked_mattress"], favorite: false,
  });
  await expect(frame.getByText("Preferences saved.")).toBeVisible();
  await page.getByRole("button", { name: "3 · Ask Snoozer" }).click();
  await expect(frame.locator("[data-ask-snoozer-workspace]")).toBeVisible();
  await expect(frame.getByText(/SnoozePod 1/i).first()).toBeVisible();
});

test("a station reset clears an unread nudge for the next shopper", async ({ page }) => {
  await page.clock.install();
  await page.goto("/walkthrough");
  const { frame, ask, panel } = journeyScreen(page);
  await frame.getByRole("heading", { name: "Welcome To MySnoozePod!" }).click();
  await page.clock.fastForward(61_000);
  await expect(ask).toHaveAttribute("data-ask-nudge", "true");
  await ask.evaluate(() => window.dispatchEvent(new Event("snooze:station-reset")));
  await expect(ask).not.toHaveAttribute("data-ask-nudge", "true");
  await page.clock.fastForward(61_000);
  await expect(panel).toHaveCount(0);
  await expect(ask).not.toHaveAttribute("data-ask-nudge", "true");
});

test("the chime plays once, with a quiet visual nudge at later stations", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    window.__askChimeNotes = 0;
    const prototype = window.AudioContext.prototype;
    const createOscillator = prototype.createOscillator;
    prototype.createOscillator = function () {
      window.__askChimeNotes += 1;
      return createOscillator.call(this);
    };
  });
  await page.route("**/dev/hud/tts", (route) => route.fulfill({ status: 404, body: "{}" }));
  await page.goto("/walkthrough");
  const { frame, ask, panel } = journeyScreen(page);
  await page.getByRole("button", { name: "Narration off" }).click();
  await checkIn(frame);
  await frame.getByRole("button", { name: "Start Your Sleep Assessment" }).click();
  await expect(frame.locator("[data-assessment-question-id=size]")).toBeVisible();
  await frame.locator("[data-assessment-question-id=size]").getByRole("button", { name: "Queen" }).click();
  await page.clock.fastForward(61_000);
  await expect(ask).toHaveAttribute("data-ask-nudge", "true");
  await expect(panel).toHaveCount(0);
  await expect.poll(() => ask.evaluate(() => window.__askChimeNotes)).toBe(2);

  await page.getByRole("button", { name: "4 · Checkout Lounge" }).click();
  await ask.click();
  await panel.getByRole("button", { name: "Close Ask Snoozer" }).click();
  await page.getByRole("button", { name: "2 · Pod iPad" }).click();
  await frame.getByTestId("rest-test-entry").getByRole("heading").click();
  await page.clock.fastForward(61_000);
  await expect(ask).toHaveAttribute("data-ask-nudge", "true");
  await expect(panel).toHaveCount(0);
  expect(await ask.evaluate(() => window.__askChimeNotes)).toBe(0);
});
