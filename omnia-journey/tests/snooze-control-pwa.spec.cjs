const { test, expect } = require("@playwright/test");

async function install(page) {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 45_000 });
  await expect(page.locator("[data-pwa-status]")).toHaveAttribute("data-pwa-worker", /.+/);
}

test.beforeEach(async ({ context, request }) => {
  await request.post("/__test/release?mode=original");
  await context.addInitScript(() => {
    globalThis.__SNOOZER_API_BASE__ = location.origin + "/dev";
    Object.defineProperty(navigator, "standalone", { value: true });
  });
  await context.route(/\/dev\/(?!pod-lab)/, async (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    const code = route.request().method() === "POST" && route.request().postDataJSON()?.snoozeCode;
    const fixtureJourney = { journeyId: "pwa-visit", revision: 1, currentSurface: "pod", currentPod: { podId: "pod-6" } };
    const payload = endpoint.endsWith("/identity/check-in")
      ? { ok: true, shopperId: code, snoozeCode: code, activeJourney: fixtureJourney }
      : endpoint.endsWith("/welcome/arrival/start")
        ? { ok: true, identity: { shopperId: "246810", snoozeCode: "246810", sessionId: "pwa-welcome-session" }, activeJourney: fixtureJourney }
      : endpoint.endsWith("/journey/resolve")
        ? { ok: true, activeJourney: fixtureJourney }
        : { ok: true, sessionId: "pwa-session", items: [] };
    await route.fulfill({ json: payload });
  });
});

test("install manifest and offline navigation preserve the shell without caching API data", async ({ page, context, request }) => {
  await page.goto("/welcome");
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ start_url: "/", scope: "/", display: "standalone" });
  const cdp = await context.newCDPSession(page);
  const result = await cdp.send("Page.getAppManifest");
  expect(result.errors.filter((error) => error.critical)).toEqual([]);
  for (const icon of manifest.icons) {
    const response = await request.get(icon.src);
    const png = await response.body();
    expect(png.readInt32BE(16) + "x" + png.readInt32BE(20)).toBe(icon.sizes);
  }
  await install(page);
  const installability = await cdp.send("Page.getInstallabilityErrors");
  expect(installability.installabilityErrors.filter(({ errorId }) => errorId !== "in-incognito")).toEqual([]);
  const cache = await page.evaluate(async () => {
    const names = await caches.keys();
    const assets = await (await caches.open(names[0])).keys();
    return assets.map(({ url }) => new URL(url).pathname);
  });
  expect(cache).toContain("/index.html");
  expect(cache.some((asset) => /^\/assets\/.+\.mp3$/.test(asset))).toBe(true);
  expect(cache.some((asset) => /\/dev\/|\/journey\/|\/shopify\//.test(asset))).toBe(false);
  await context.setOffline(true);
  await page.goto("/ask-snoozer", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Offline Coach" })).toBeVisible();
  await page.getByRole("textbox", { name: "Ask Snoozer" }).fill("Can I buy this?");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await page.goto("/checkout/guest", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/pricing, availability and checkout will return/i)).toBeVisible();
});

const stations = [
  ["welcome-01", "/welcome"], ["ask-snoozer-01", "/ask-snoozer"],
  ["sleep-essentials-01", "/sleep-essentials"], ["checkout-01", "/cart"],
  ...Array.from({ length: 6 }, (_, i) => [`pod-${i + 1}-ipad-01`, `/pod/pod-${i + 1}`]),
];
for (const [station, route] of stations) {
  test(`${station} restores its authorized route after a standalone relaunch`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`/?station=${station}`);
    await expect(page).toHaveURL(new RegExp(route + "$"));
    if (route.startsWith("/pod/")) {
      await expect(page.locator("[data-pod-route-header]")).toContainText("SnoozePod " + route.at(-1));
    }
    await install(page);
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto("/?station=checkout-01");
    await expect(reopened).toHaveURL(new RegExp(route + "$"));
    if (station !== "checkout-01") {
      await reopened.goto("/checkout/guest");
      await expect(reopened).not.toHaveURL(/\/checkout\//);
    }
  });
}

test("the layout keeps one HUD mounted across lazy route and network transitions", async ({ page, context }) => {
  await page.addInitScript(() => {
    localStorage.setItem("snooze.welcome-station-credential.v1", JSON.stringify({ stationId: "welcome-01", token: "a".repeat(43) }));
  });
  await page.goto("/welcome?station=welcome-01");
  await install(page);
  const hud = page.getByTestId("persistent-snoozer-hud");
  await expect(hud).toHaveCount(1);
  await hud.evaluate((node) => { node.dataset.testMount = "same-node"; });
  await page.getByRole("button", { name: "Start Your Snooze Session" }).click();
  await expect(page).toHaveURL(/\/what-to-expect$/);
  await expect(page.getByRole("heading", { name: "Here’s how your Snooze Session works" })).toBeVisible();
  await expect(hud).toHaveAttribute("data-test-mount", "same-node");
  await context.setOffline(true);
  await expect(page.locator("[data-pwa-status]")).toHaveAttribute("data-pwa-status", "offline");
  await context.setOffline(false);
  await expect(hud).toHaveAttribute("data-test-mount", "same-node");
});

test("failed update leaves the shell active and a ready update waits for a safe station boundary", async ({ page, request }) => {
  await page.goto("/?station=pod-6-ipad-01");
  await expect(page).toHaveURL(/\/pod\/pod-6$/);
  await install(page);
  const status = page.locator("[data-pwa-status]");
  const original = await status.getAttribute("data-pwa-worker");
  await request.post("/__test/release?mode=broken");
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).installing?.state || "finished")).toBe("finished");
  await expect(status).toHaveAttribute("data-pwa-worker", original);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("mysnoozepod:device-rest-test", { detail: { active: true } })));
  await request.post("/__test/release?mode=ready");
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await expect(page.getByRole("button", { name: "Update available after this session" })).toBeDisabled();
  await expect(status).toHaveAttribute("data-pwa-worker", original);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("mysnoozepod:device-rest-test", { detail: { active: false } })));
  await page.getByRole("button", { name: "Update Snooze Control" }).click();
  await expect(status).toHaveAttribute("data-pwa-worker", "test-ready");
  await expect(page).toHaveURL(/\/pod\/pod-6$/);
});

test("ending a visit clears private state and keeps the station binding", async ({ page }) => {
  await page.goto("/?station=pod-6-ipad-01");
  await page.getByRole("button", { name: "Continue with Snooze Code" }).click();
  await page.getByRole("textbox", { name: "Snooze Code" }).fill("654321");
  await page.getByRole("button", { name: "Continue session" }).click();
  await page.getByRole("button", { name: "End session", exact: true }).click();
  await page.evaluate(() => sessionStorage.setItem("snooze.restTestEvents.v1", "private-test-fixture"));
  await page.getByRole("button", { name: "End this visit" }).click();
  await expect(page.getByRole("button", { name: "Continue with Snooze Code" })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("snooze.restTestEvents.v1"))).toBeNull();
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("654321");
  await page.reload();
  await expect(page).toHaveURL(/\/pod\/pod-6$/);
});

test("a fresh installed app can enroll without relying on Safari storage", async ({ page }) => {
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Set up this station" }).click();
  await page.getByRole("combobox", { name: "Assign this installed app to a station" }).selectOption("pod-6-ipad-01");
  await page.getByRole("button", { name: "Save station" }).click();
  await expect(page).toHaveURL(/\/pod\/pod-6$/);
  await expect(page.locator("[data-pwa-status]")).toHaveAttribute("data-pwa-device", "pod-6-ipad-01");
});

test("pending ratings remain scoped to their original shopper during a station handoff", async ({ page }) => {
  await page.goto("/?station=pod-6-ipad-01");
  await page.getByRole("button", { name: "Continue with Snooze Code" }).click();
  await page.getByRole("textbox", { name: "Snooze Code" }).fill("654321");
  await page.getByRole("button", { name: "Continue session" }).click();
  await page.getByRole("button", { name: "End session", exact: true }).waitFor();
  await page.evaluate(() => {
    sessionStorage.setItem("snooze.feedbackOutbox.v2", JSON.stringify([{
      owner: "654321", journeyId: "pwa-visit", rewardJourneyId: "test-start",
      storedAt: Date.now(), revision: 1, offline: false, feedback: { ratings: { comfort: 2 } },
    }]));
    window.dispatchEvent(new Event("snooze:feedback-sync"));
  });
  await expect(page.getByText("Feedback waiting to sync")).toBeVisible();
  await page.getByRole("button", { name: "End session", exact: true }).click();
  await page.getByRole("button", { name: "End this visit" }).click();
  await page.getByRole("button", { name: "Continue with Snooze Code" }).click();
  await page.getByRole("textbox", { name: "Snooze Code" }).fill("123456");
  await page.getByRole("button", { name: "Continue session" }).click();
  await page.getByRole("button", { name: "End session", exact: true }).waitFor();
  await expect(page.getByText("Feedback waiting to sync")).toHaveCount(0);
  const outbox = await page.evaluate(() => JSON.parse(sessionStorage.getItem("snooze.feedbackOutbox.v2")));
  expect(outbox).toHaveLength(1);
  expect(outbox[0].owner).toBe("654321");
});

test("relaunch after the station inactivity window clears the expired visit", async ({ page }) => {
  await page.goto("/?station=pod-6-ipad-01");
  await page.getByRole("button", { name: "Continue with Snooze Code" }).click();
  await page.getByRole("textbox", { name: "Snooze Code" }).fill("654321");
  await page.getByRole("button", { name: "Continue session" }).click();
  await page.getByRole("button", { name: "End session", exact: true }).waitFor();
  await page.evaluate(() => sessionStorage.setItem("snooze.station-last-active.v1", String(Date.now() - 16 * 60_000)));
  await page.reload();
  await page.getByRole("button", { name: "Continue with Snooze Code" }).waitFor();
  await expect(page).toHaveURL(/\/pod\/pod-6$/);
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("654321");
});
