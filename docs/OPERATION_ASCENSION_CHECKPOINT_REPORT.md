# Operation Ascension checkpoint

## Executive summary

Ascension has an isolated release candidate and a maintained implementation branch. The Academy now reaches the active showroom model. The first security changes retire an unauthenticated legacy session interface, make administrative authorization fail closed, tighten visit and device boundaries, and narrow where browser responses may be shared. Dependency and branch-tip credential scans passed after remediation.

The remaining release gates include consistent protected-session authorization, a deployed WebSocket authorizer with enrolled devices, controlled live-model certification, and end-to-end verification under production conditions.

## Repository and deployment evidence

- Showroom baseline `610d843a5773c249e6fac0da4963434b9c145fd1` on Lambda 38 and Amplify job 528. Its frontend cache revision is `c4890befb034345b`.
- Implementation branch `codex/operation-ascension`. Git records the baseline, HTTP security, journey protections, dependency updates, Academy work and release gates as separate commits.
- Rehearsal backend `snoozer-staging-rehearsal:6`, built from `1b1691cb4b650ba5a857bcc4580a3efcfc4030ef`, Node.js 24, SHA-256 `cqzCCCobqQM3p7nmhpx6JaefJHJi8UuzaFGEXiMeBg4=`. The immutable version and health build marker were checked by AWS invocation. Rehearsal uses synthetic visit data through the existing service account and established staging integrations.
- The GitHub deterministic and redacted credential checks passed for the rehearsal commit. Shared staging continued to serve the baseline during this checkpoint. The Shopify storefront uses a separate publication history from the showroom.
- Browser regression on the working branch passed all 11 Ask Snoozer workspace cases and all 12 commerce cases with fixtures. Shop cart addition and the selected pillow’s checkout flow initially failed on both the earlier baseline and candidate. The production bundle generated an out-of-scope reference for a parameter default. The cart fix generates the retry key inside the mutation, preserves caller-provided keys, and passes both affected cases with their exact variant and retry-key assertions. No Shopify order or payment was submitted.

## Academy coverage and live certification evidence

| Measure | Observed |
| --- | ---: |
| Departments | 20 |
| Courses | 20 |
| Lessons | 20 |
| Situational playbooks | 20 |
| Cases | 4 |
| Independent selection checks | 20 passed |
| Mock model-input checks | 3 passed |
| Matched live-model scenarios | 4 per build, with one multi-turn conversation |
| Matched live-model turns | 5 per build |
| Final matched check | Candidate 5/5, baseline 4/5 |

On the final matched sample, all four showroom turns carried the expected lesson. Website booking used the website path without Academy context. The first rehearsal revealed that the phrase “not ready to buy” also selected the purchase lesson. On version 6, the same phrase selected only the deferral lesson, the reply accepted the shopper’s pace, and there was no commerce action. In the price-surprise scenario the candidate gave the independently priced mattress and base and the verified subtotal. The earlier matched run scored 5/5 on both builds. The small sample checks behavior and runtime delivery. Held-out scoring against the proposed certification rubric remains open.

## Performance and cost

Version 6 and Lambda 38 saw the same prompts, with fresh synthetic visits and matched service-tier behavior. The final five-turn sample recorded median backend times of 1.819 seconds and 1.913 seconds, respectively. Candidate Academy lookup took 6.49 ms on its first observed turn and 0.15–0.24 ms on the next three selected turns. Maximum serialized Academy payload was 680 bytes. Estimated model costs across five turns were $0.1518 for the candidate and $0.1487 for the baseline. Prompt totals were 30,981 and 30,048. The sample does not establish a general speedup or service percentiles.

The extended browser/audio check lost model responses to upstream quota exhaustion and circuit protection. Full first-speech confirmation requires available provider quota. The previously deployed baseline measured 5.84 seconds median to first speech in the true hosted Chrome tests, with three of 12 turns under five seconds and one audio timeout.

Use `node scripts/runAscensionRehearsal.mjs 6 1b1691cb4b650ba5a857bcc4580a3efcfc4030ef <report-path>` to repeat the bounded comparison. This invokes the published rehearsal and baseline builds using installed AWS CLI authorization. The output classifies provider fallback separately from semantic results. Run live checks serially when quota is constrained.

## Outstanding production gates

- Issue scoped, expiring visit credentials at verified check-in and enforce them across routes that read or mutate session, commerce or profile state.
- Install and validate the gateway’s real device authorizer, provision per-device credentials, and verify revocation, reconnect and protected zone delivery on actual equipment.
- Confirm the authority and lifecycle of the access value found in an archived storefront preview. The current branch is redacted. Historical clones remain outside that remediation.
- Restore service quota, complete replay across both surfaces and perform independent certification before promoting the Academy. Keep the larger curriculum targets distinct from this first edition.
- Obtain operational alerting and retention decisions through the existing owner process. Verify the final origin and IAM settings before any shared release. Preserve Lambda 38 and Amplify 528 as rollback references until promotion.

## Observability

The current API Gateway and Lambda log group supports correlating content-free request IDs with model rounds, tool times, fallbacks and Polly synthesis. Use Academy version, lesson count and selection bytes to measure the new path. Compare API Gateway integration timing, browser response timing and media playback for latency investigations, since narration preparation includes transfer and device behavior.

Suggested thresholds for owner review are P95 backend response above 10 seconds over a sufficiently populated 15-minute window, repeated provider exhaustion, or sustained checkout preparation failures. Establish baseline traffic and an approved destination before enabling alerts. The CloudWatch lookup for alarms with the `snoozer` prefix found no matching records.

Start the next release iteration with end-to-end visit credential issuance and traversal across the four kiosk experiences. It is the prerequisite for safely promoting the other changes.
