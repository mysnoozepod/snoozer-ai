# Ascension security and development release runbook

## Endpoint authorization matrix

The HTTP API permits explicit routes with exact browser origins. Its candidate and development route targets are qualified Lambda aliases. Public origin policy governs browser sharing. Credentials and route scopes govern data and actions.

| Surface or operation | Required authority | Checks and evidence |
| --- | --- | --- |
| Health, assessment schema, product browsing | Public, fixed route and approved browser origins. | Commit and Academy markers at health. Storefront can return only product data. Gateway CORS rejects unapproved origins. |
| Welcome verified arrival | Enrolled Welcome station and backend-confirmed, current arrival. | Station-bound token, controlled source, idempotent start, bounded arrival lifetime and verified customer profile. |
| Journey resolve and event write | Current visit credential at an enrolled station. | Profile/visit scope and journey revision. Mutations preserve shopper decisions and respect revision conflicts. |
| Visit handoff and redemption | Current source visit and enrolled destination. | Short-lived single-use handoff restricted to the named destination. Browser refresh restores only the local valid receipt. |
| Visit renewal and end | Current station-bound visit. | Renewal replaces the grant. End Visit revokes the visit and clears station state after the acknowledgment. Ordinary station grants expire after 30 minutes. |
| Assessment and recommendation | Verified Welcome visit for writes. Verified matching shopper for owned reads. | A shopper ID in the path cannot substitute for visit ownership. |
| Ask Snoozer, HUD and quality events | Verified showroom visit for showroom requests. Separate website scope for public website requests. | Website tool definitions and context exclude private showroom commerce and journey data. Model tools validate inputs and evidence before emitting proposals. |
| Owned cart, checkout preparation and discounts | Verified visit and allowed station mode. | Checkout Lounge specifically authorizes checkout preparation and discount use. Exact catalog variants and idempotency keys govern changes. |
| Rewards | Verified visit for reads and earned-event routes. Checkout kiosk for reward cart redemption. | Admin-backed reward minting is disabled in development. External rewards webhooks and operations remain outside the qualified gateway route set. |
| Device ticket and MQTT-to-WebSocket delivery | Current enrolled device and one-time connection ticket. | Tickets expire after 60 seconds. Simulated device tests cover scope, expiry and cleanup. The live cloud smoke covers missing and previously used tickets, fresh reconnect and revocation. |
| Station administration and synthetic fixtures | Direct AWS IAM invocation on the approved development function. | HTTP request fields cannot elevate to a direct IAM fixture call. Synthetic model evaluation returns proposals without executing commerce actions. |
| Legacy raw session context, code issuance and public cart mutations | Retired or absent from the development gateway. | Deterministic route tests and live route-status checks. |

Run the deterministic suites `node tests/runAscensionHttpBoundaryTests.js`, `node tests/runShowroomCredentialsTests.js`, `node tests/runIotWebSocketTests.js` and `npm run test:active-journey-routes`. Use the controlled live scripts in the [security and release guide](ASCENSION_SECURITY_AND_RELEASE.md). Retest the physical devices with the [physical acceptance checklist](ASCENSION_PHYSICAL_ACCEPTANCE.md).

## Deployment and rollback

Build from the verified release commit with Node.js 24. Run the deterministic workflow and redacted source scan. Set `SNOOZER_RELEASE_COMMIT` and `SNOOZER_RELEASE_ARCHIVE` for `npm run package:lambda`. The package validates startup without experimental CommonJS loading of ESM. Archive the ZIP hash.

Publish the immutable candidate with `node scripts/publishAscensionRehearsal.mjs <commit> <archive> <current-candidate-version>`. It requires the disabled Admin configuration and rejects an inline Admin credential or Admin secret pointer. Check the qualified Lambda health response and Academy version. Run the Storefront and station acceptance with `ASCENSION_STOREFRONT_SMOKE=1 node scripts/runAscensionVisitRehearsal.mjs <approved-HTTP-base> <commit>`.

Use the existing Amplify app and `ascension-rehearsal` and `staging` branches. Build in review mode with `VITE_DEVICE_ID=admin-dev`, `VITE_BUILD_COMMIT`, both required credential flags, the authorized WebSocket URL, and the respective HTTP base. Zip the contents of the build output with `index.html`, `sw.js` and `pwa-release.json` at the archive root. Use `aws amplify create-deployment`, upload the ZIP to the supplied URL, then call `aws amplify start-deployment`. Verify the job status and the actual served PWA release marker. The Shopify theme release has its own lineage and is published separately.

After passing rehearsal checks, run `node scripts/deployAscensionRehearsalHttp.mjs --promote-development <commit>`. This uses the candidate's immutable version and a separate development alias. The development API base appends `/dev` under the same authorized API stage. Rehearsal publishes update the candidate and rollback aliases. The preserved public website integration uses its own unqualified backend target.

Use the previous contained and compatible version and its corresponding frontend artifact for rollback. Run `node scripts/runAscensionRollbackRehearsal.mjs <current-commit> <rollback-commit> --development` to verify the backend switch and restoration on the development alias in a controlled window. For a permanent rollback, use the documented known-good version, alias revision check and compatible Amplify artifact, then verify both build markers and repeat the station smoke. The historical Lambda 38 and Amplify job 528 predate this contained path.

Rehearsal and development currently share the pre-opening bench station and WebSocket namespace. Station test runs must be serialized and coordinated with other operators. The local acceptance script lock prevents overlapping harnesses on one machine. Installing or enrolling real showroom devices requires separating their credentials from synthetic test administration.

## Monitoring and logging

CloudWatch dashboard `snoozer-ascension-rehearsal` observes HTTP API traffic, errors and latency, Lambda errors, throttles and duration, and WebSocket invocations and errors. Its Logs Insights panels summarize conversation and application failures using event types. Application timing evidence uses the core telemetry and browser playback timing. Metric filters separately track model failures, provider quota exhaustion, core fallbacks and response latency. Controlled filter inputs and live response metrics verified delivery. Dedicated alarms for several authorization and commerce outcomes remain open. Each active alarm has a low-volume configuration. A notification destination remains an owner operational decision.

Development Lambda and WebSocket log groups have 14-day retention. Keep operator test archives and private incident details outside Git. Use event codes, verification flags and release IDs when sharing evidence. Use the [commercial launch register](COMMERCIAL_LAUNCH_READINESS.md) for credential rotation, privacy and notification ownership.
