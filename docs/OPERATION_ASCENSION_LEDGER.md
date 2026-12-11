# Operation Ascension execution ledger

## Phase A — Baseline and release containment

- Showroom implementation branch is `codex/operation-ascension`, starting at `610d843a5773c249e6fac0da4963434b9c145fd1` from `origin/codex/showroom-welcome-arrival`. The previous checkout has three untracked test-output directories and was preserved.
- On December 10, 2026, `origin/main` pointed to `32607f13928a1329fe67c062441f72f7e34f2eb6`. The common ancestor was `f5056cf9b3ee3392f0da01064f7171ea7c1ff01b`, with 64 main-only commits and 68 showroom-only commits. Main contains newer Shopify storefront changes. Integrating the two histories requires separate review.
- Verified showroom staging serves the starting commit on Amplify job 528, cache revision `c4890befb034345b`, and Lambda version 38. API Gateway's `prod` stage targets unqualified `snoozer-backend`; no Lambda aliases exist. The function itself uses the staging rewards environment. Publishing a version alone does not isolate a change to this shared gateway.
- Verified Node.js 24, `index.lambdaHandler`, and the active Conversation Core rollout with Ultrafast for showroom requests. Earlier Node.js 20 references are historical.
- Before changes, 9 selected suites passed across Conversation Core, the route adapter, existing Academy sales-floor scenarios, shopper/session continuity, Active Journey and its routes, integration secrets, merchandising, and Lambda Node.js 24 compatibility. The merchandising suite passed 555 compatibility fixtures.
- Latest hosted browser benchmark at the baseline commit recorded 3 of 12 turns under 5 seconds to first speech, 11 playbacks, a 5.84-second playback median, zero text fallbacks, and one audio timeout. This is a measured release risk.

## Phase B — Security

The source and gateway configuration confirmed an unauthenticated legacy session-context route. No application callers were found on the showroom branch or main, and the available 14-day CloudWatch search returned zero matching events. The candidate retires the raw read and patch routes with a uniform response, removes the unrestricted merge, and keeps Active Journey as the visit handoff.

The candidate denies reindexing when administrative credentials are absent or invalid. The Lambda accepts only exact approved origins and stops logging malformed request bodies and known identity/credential fields through its common logger. Local route boundary tests pass. API Gateway still has localhost in its CORS policy and owns the external preflight behavior. Current clients cannot request unconditional visit rotation. Conversation Core regression testing caught an internal dependency on the legacy merge and persistence helpers. They remain available inside the backend, and the merge excludes reserved object keys.

Active Journey and Ask still need a uniform verified visit capability across stations. The current named dev WebSocket API uses an unauthenticated connect route, and the handler's registry check alone is insufficient for a production device trust boundary. Production promotion remains gated on staged authorization, a credential distribution path, and validation of cloud controls. No endpoint abuse or physical device action was attempted.

## Phases C and D — Academy and runtime

Twenty departments have one course, lesson and playbook each. There are four illustrative cases. The existing Conversation Core selects up to two bounded guidance entries from the shipped Academy. The website retains its own behavior and provider tier. Price-only and deferral turns exclude purchase coaching. Refer to [Academy architecture](SNOOZER_ACADEMY_ARCHITECTURE.md) for source, approval and contribution decisions.

## Phases E and F — Regression and measured behavior

The matched isolated rehearsal passed 5 of 5 candidate turns and 4 of 5 baseline turns. Twenty selection and three model-input checks passed. Fifteen selected backend suites passed, with eight additional device WebSocket checks and two browser suites covering 11 Ask Snoozer and 12 commerce cases. The cart’s retry-key generation bug was repaired after confirming it also existed on the earlier baseline. Later model checks reported provider quota exhaustion. Hosted first-speech verification and independent certification remain open. The [checkpoint report](OPERATION_ASCENSION_CHECKPOINT_REPORT.md) records timings, costs, sample size and limitations.

## Phases G and H — Release

Candidate backend built at `1b1691cb4b650ba5a857bcc4580a3efcfc4030ef` is deployed on the existing private rehearsal Lambda version 6. Its dependency and source scans passed, as did GitHub’s deterministic workflow run `48695695957`. Shared staging and rollback reference are Lambda 38 and Amplify job 528. No shared promotion was attempted. The [security and release guide](ASCENSION_SECURITY_AND_RELEASE.md) records the remaining security and hardware requirements.

## Resume checkpoint

1. Restore OpenAI quota and rerun `scripts/runAscensionRehearsal.mjs` using the published version and commit in the checkpoint report.
2. Implement scoped, short-lived visit credentials issued by verified check-in. Validate initial issuance, expiry, revocation, cross-station resume and write isolation without requiring an account signup.
3. Wire the trusted device authorizer and test enrollment, reconnect, revocation and zone separation on installed devices before giving the device network production data.
4. Complete independent certification, the browser and cloud review for both surfaces, and live performance gates before promoting the candidate. Treat the initial curriculum as the foundation for additional lessons and cases.

## December 11 closeout execution

- Verified the original shared showroom baseline and preserved the separate storefront history. Built and published independently scoped HTTP and WebSocket rehearsals. Verified immutable HTTP release hashes, alias rollback and restoration, and the Amplify-hosted PWA revision.
- Validated one synthetic visit through all four showroom station types in hosted Chrome. The flow used a verified arrival, single-use station-bound handoffs, and an acknowledged End Visit. Verified a real WebSocket admission and a missing-ticket denial. Physical installations, real sensor events, and the managed-device handoff experience remain outside this evidence.
- Expanded the Academy to 20 departments, 50 courses, 80 lessons, 80 playbooks, and 50 cases. Freeze and score the independent semantic corpus before certification. The 105-case deterministic retrieval corpus measured 95/100 primary-department selections, 97/100 expected-department coverage, and 5/5 no-match cases. The separate multi-turn semantic corpus has 24 unscored scenarios.
- Fixed two frontend artifact issues, checked build markers served by Amplify, and repaired a stale browser profile fixture. Verified 55 Rest Test cases, 27 Welcome and assessment cases, 11 Ask Snoozer cases, and 12 commerce cases, including the retry-key and exact-variant regressions. Hosted audio is tracked separately from fixture timing.
- Remaining shared release prerequisites are recorded in the owner's closeout handoff. Shared staging still uses Lambda 38 and Amplify job 528.
## Final directive execution

| Workstream | Status and evidence |
| --- | --- |
| Curriculum and provenance | Catalog minimums met. 20 departments, 50 courses, 200 lessons, 100 playbooks, 50 cases. |
| Evaluation and retrieval | 309 scenarios and 124 multi-turn. Frozen 100/100 expected primary selections. Independent 58/180, below target. Context retention adds eight correct primary selections. |
| Live certification | 138 model turns matched on version 14. One response per department scored in a partial review. Full semantic certification remains open. |
| Claims | Existing variant/price validation retained in shared release. Version 15 deploys stricter stock, variant ID, policy and rewards checks into shared development. |
| Application and device authorization | Protected cross-station handoff and End Visit validated. Live tickets deny missing, reused and revoked credentials. Installed hardware acceptance remains separate. Bench fixtures require serialized enrollment. |
| Shopify Admin boundary | Contained in the qualified development path. Unaffected Storefront browser and API behavior verified. Owner credential remediation is a separate commercial record. |
| Performance and monitoring | Matched backend and hosted voice evidence captured. Six alarms, four tested metric filters and two log-query panels deployed. Later sustained voice deadlines and complete dimension-level coverage remain open. |
| Release | Shared development is qualified Lambda 15 and Amplify 532. Backend 14 and frontend 529 are the prior compatible artifacts. Rehearsal also serves Lambda 15 with Amplify 9. Release artifacts and rollback markers are tracked in the manifest. |
| Tests and physical handoff | 105 production-bundle browser cases, 555 merchandising fixtures and targeted backend regressions passed. Physical acceptance checklist is ready for installed equipment. |

The [closeout record](OPERATION_ASCENSION_CLOSEOUT.md) contains the final classification and evidence. The [commercial launch register](COMMERCIAL_LAUNCH_READINESS.md) is a separate handoff.
