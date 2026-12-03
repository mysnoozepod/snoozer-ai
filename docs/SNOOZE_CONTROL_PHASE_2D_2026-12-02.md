# Snooze Control · Phase 2D

Snooze Control is the MySnoozePod showroom web app. The same React build supports browser review and ten dedicated stations. It uses the existing Active Journey, Conversation Core, Shopify, voice, and IoT interfaces.

The Welcome kiosk now uses the [verified arrival handoff](./SHOWROOM_WELCOME_ARRIVAL_2026-12-02.md). Snooze Codes remain available to continue a visit on downstream stations.

## Install and assign an iPad

1. Open the staging app in Safari. Use **Share**, **Add to Home Screen**, then **Open as Web App** where that switch is available. Launch it from the new icon. [Apple iPad installation instructions](https://support.apple.com/en-ca/guide/ipad/ipad8f1f7a29/ipados)
2. On a fresh installation, use **Set up this station** and choose Welcome, SnoozePod 1–6, Ask Snoozer, Sleep Essentials, or Checkout Lounge. Review browsers can also open `/?station=pod-6-ipad-01` for a one-time assignment. Installed storage retains just the station ID. The approved device registry provides routing, zone, and checkout rules at every launch. A managed showroom build can pin its station with `VITE_DEPLOYMENT_ROLE=showroom-device` and the assigned `VITE_DEVICE_ID`.
3. For an unattended iPad, enable **Settings → Accessibility → Guided Access**. Set a staff-controlled passcode and start Guided Access from the installed app with the hardware button shortcut. Keep touch and software keyboard enabled for entering a Snooze Code and asking questions. Choose display auto-lock and orientation settings appropriate to the station. A fleet operator can use supervised-device single-app controls through its MDM. [Apple Guided Access instructions](https://support.apple.com/en-ca/111795)
4. After a connected launch, confirm the assigned home route. Reopen the app, disconnect Wi-Fi briefly in a controlled test, and verify that Offline Coach and the local Pod screen still open. Test microphone permission, Polly speech, ambient audio, and any physical motion controls on the assigned hardware.

The staging station assignment selects a profile from the bundled device registry. Dedicated checkout remains limited to the Checkout Lounge profile. Use OS kiosk controls to restrict app switching and device settings.

## Offline behavior and session isolation

- The service worker caches a versioned set of public build assets and the React shell after a connected launch. This includes route chunks, guidance, images, branding and Rest Test audio. Offline Coach provides approved instructions. Live product availability, pricing, commerce actions and AI responses require a connection.
- Pending Rest Test feedback stays in an outbox scoped to the verified shopper and Active Journey. The layout retries offline writes after reconnection with their original revision and waits for the acknowledgment. Conflicts require a shopper retry. A pending response becomes visible only for the same shopper and visit. The session-storage outbox expires after four hours and survives reloads as long as the browser preserves that storage.
- Signing out or reaching the station inactivity limit clears visible shopper state, cart references, Rest Test UI, rewards and HUD activity. A shopper who signs back in to the same journey can regain pending feedback still held by the app. An operating-system purge of the browser's session storage can remove unsynced input.
- The layout keeps one production HUD and shared voice queue mounted during route loads. Backgrounding silences queued speech and pauses a running Rest Test. A resumed test waits for the shopper. The live branch uses the CSS HUD state machine and existing audio pipeline.

## Updates and recovery

The app checks for a new release on return to the foreground or network, and periodically while visible. It installs public assets into a separate cache. A failed precache leaves the serving release in place. A waiting release can activate after the shopper ends their visit and the station is back at its home route. A single-window check also defers a manual update while another showroom window is open. Closing the app releases the older worker when no clients remain.

The browser exposes the Git revision in `window.__SNOOZE_BUILD_INFO` and the worker cache revision in the layout's `data-pwa-worker` attribute. The public release metadata is `/pwa-release.json`. Amplify passes through `/sw.js`, `/pwa-release.json`, `/manifest.webmanifest`, and `/icons/*` before its React fallback. [Amplify rewrite examples](https://docs.aws.amazon.com/amplify/hosting/userguide/redirect-rewrite-examples.html)

The pre-Phase 2D rollback pair is Amplify job 507 and Lambda 26. When rolling the frontend back to the pre-PWA archive, include `omnia-journey/scripts/retire-service-worker.js` as `/sw.js` and keep the worker route reachable. The retirement worker clears the app-owned shell caches and unregisters after activation, allowing existing installs to load the rollback HTML. Confirm the rollback using a browser that previously installed the PWA as well as a fresh browser.

## Acceptance

- Run `npm run build` and `npx playwright test -c playwright.pwa.config.cjs` from `omnia-journey`. The browser suite serves the built app and exercises worker install, offline behavior, a failed and a successful update, every station binding and isolation.
- From the repo root, use `node scripts/runSnoozeControlLive.mjs <frontend-commit> <backend-commit>` against deployed staging. It checks the revision pair, installed shell, six assigned pods, feedback recovery through the live Active Journey API, a second browser station and real-model latency. The timer terminal state is seeded to simulate a completed test.
- Browser tests provide controlled desktop Chromium and standalone-mode coverage. Physical iPad installation, Guided Access, microphone and hardware controls require showroom acceptance. Retain the Pod 5 Soft/Firm and Dual Comfort fulfillment holds, and confirm Shopify publication and fulfillment readiness before launch.
