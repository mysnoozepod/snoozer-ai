# Operation Ascension execution ledger

## Phase A — Baseline and release containment

- Showroom implementation branch is `codex/operation-ascension`, starting at `610d843a5773c249e6fac0da4963434b9c145fd1` from `origin/codex/showroom-welcome-arrival`. The previous checkout has three untracked test-output directories and was preserved.
- On December 10, 2026, `origin/main` pointed to `32607f13928a1329fe67c062441f72f7e34f2eb6`. The common ancestor was `f5056cf9b3ee3392f0da01064f7171ea7c1ff01b`, with 64 main-only commits and 68 showroom-only commits. Main contains newer Shopify storefront changes. Integrating the two histories requires separate review.
- Verified showroom staging serves the starting commit on Amplify job 528, cache revision `c4890befb034345b`, and Lambda version 38. API Gateway's `prod` stage targets unqualified `snoozer-backend`; no Lambda aliases exist. The function itself uses the staging rewards environment. Publishing a version alone does not isolate a change to this shared gateway.
- Verified Node.js 24, `index.lambdaHandler`, and the active Conversation Core rollout with Ultrafast for showroom requests. Earlier Node.js 20 references are historical.
- Before changes, 9 selected suites passed across Conversation Core, the route adapter, existing Academy sales-floor scenarios, shopper/session continuity, Active Journey and its routes, integration secrets, merchandising, and Lambda Node.js 24 compatibility. The merchandising suite passed 555 compatibility fixtures.
- Latest hosted browser benchmark at the baseline commit recorded 3 of 12 turns under 5 seconds to first speech, 11 playbacks, a 5.84-second playback median, zero text fallbacks, and one audio timeout. This is a measured release risk.

## Phase B — Security

Initial source review confirmed that the legacy raw session-context routes lack a local ownership gate and that reindex authorization can fail open when its key is missing. Verification is by configuration inspection and local defensive tests. Legacy route usage, gateway exposure, station authentication, data retention, and authorization of neighboring routes are reviewed separately.

## Phases C–H — Academy, validation, and release

Pending. Existing sales-floor evaluations pass. Analyze what guidance from the existing advisor knowledge package is actually delivered to the model before adding runtime curriculum. Keep approval and source provenance separate from independent evaluations. The established backend is shared and unqualified, so production changes require a validated isolated candidate and documented compatibility for both surfaces.

## Resume checkpoint

1. Confirm legacy route ownership and traffic, then implement fail-closed administrative and session protections.
2. Build a validated Academy manifest and compact runtime selection upstream of the existing Conversation Core.
3. Run deterministic gates, a bounded live-model evaluation, and before/after performance measurement. Record what requires production or physical verification.
4. Commit and push incremental work to the dedicated branch. Release components only after their mandatory gates pass.

Rollback reference at checkpoint is Lambda 38 and Amplify job 528. No Ascension artifacts are deployed at this checkpoint.
