# Snoozer backend/frontend hardening phase

Date: 2026-11-27

Branch: `codex/backend-frontend-hardening-20261127`

Baseline: `fd9fda8` (deployed Lambda version 20; version 19 remains rollback)

## Objective

Improve shopper-perceived latency, conversational continuity, tool safety, and Snoozer's ability to guide one useful step at a time through a Snooze Session. This phase does not declare production readiness or physical-showroom acceptance.

## Operating contract

Snoozer follows this loop without narrating it:

`Listen → understand → clarify material ambiguity → verify consequential facts → advise → confirm → act through validated proposals → remember evidence-backed preferences and decisions`

Active Journey is the current visit. Customer Profile is durable history. Shopify remains authoritative for products, variants, availability, prices, cart, and checkout.

## Current conversation tools

| Tool | Authority | Access | Identity | Boundary |
| --- | --- | --- | --- | --- |
| `discover_products` | Approved showroom catalog, curated product knowledge, Shopify commerce | Read | No | Ranks eligible carried mattresses; cannot invent products or prices |
| `get_product_facts` | Curated product knowledge | Read | No | Approved descriptive facts for allowlisted handles |
| `get_live_commerce` | Shopify | Read | No | Variants, availability, and price only |
| `quote_configuration` | Shopify plus configuration rules | Read | No | Complete exact quote; never changes cart |
| `get_policy` | Approved policy knowledge | Read | No | Delivery, returns, warranty, or financing only |
| `get_rewards` | Rewards repository | Read | Yes | Resolved shopper only |
| `get_cart` | Shopify cart | Read | Yes | Current cart only; never mutates lines |

Consequential behavior is not a tool side effect. The model may propose an allowlisted action, validators must approve it, and the shopper must confirm it in the interface.

## First slice

- Added the operating loop and explicit read-only/action-proposal boundary to Conversation Core.
- Added bounded Snooze Session context to the model envelope: journey stage, current goal, session recommendation, Rest Test status, ratings, observations, preferred position, favorite state, and session preparation.
- Avoided eager product/commerce retrieval for pure Snooze Session process questions. The model can still request evidence if the turn becomes product-specific.
- Added route-level frontend code splitting so the entry experience no longer eagerly loads every Pod, commerce, cart, checkout, and support page.
- Defined machine-readable contracts for all current conversation tools and tightened argument cardinality and length validation.
- Separated “save feedback” from “favorite” in the Rest Test. Ratings now reach Active Journey even when the shopper does not favorite the mattress.
- Bounded Rest Test ratings, preferred positions, and observation labels at the backend before they can affect guidance.

## Capacity state

On 2026-11-27, read-only AWS checks showed the `us-east-1` Lambda account concurrency quota at 100 with 100 unreserved. This resolves the previous quota-10 blocker. Burst acceptance remains a separate gated step after single-shopper and two-device correctness checks.

## Measured local impact

The production frontend build's entry JavaScript fell from 985.14 kB / 293.87 kB gzip to 521.54 kB / 162.86 kB gzip. That is about 47% less raw entry JavaScript and 45% less compressed entry JavaScript. Route chunks load only when needed. This is a build-size result, not yet a field latency claim.

## Dependency hardening

- The backend production audit reports zero known vulnerabilities.
- A nonbreaking frontend dependency update reduced the audit from 22 advisories to 7 overall.
- The frontend production audit now reports two moderate advisories and no high or critical advisories. They are in the current React Router 6 line; the available automated remediation moves to React Router 7 and is intentionally deferred to a separately tested migration.
- The other five advisories are development-tool dependencies. Clearing them requires breaking Vite or related toolchain changes, so they are also isolated from this behavior-focused slice.

## Validation evidence

- Conversation Core, Active Journey, Trusted Advisor, realistic-evaluation, recovery, semantic-integrity, typed-action, route, surface-parity, integration-secret, cart-integrity, Node 24 compatibility, client performance-boundary, and voice-supersession suites passed.
- The frontend Rest Test, Active Journey, Welcome device, Ask Snoozer station, commerce, catalog, and production-build suites passed after the dependency update.
- All 44 Rest Test browser-layout cases passed across 1180x820, 1024x768, 1366x768, and compact 1280x585 viewports, including completion feedback controls and cross-tab persistence.
- The existing commerce-correctness suite still fails its pre-existing `pillow sizing must remain shopper-visible` assertion. The same assertion fails on untouched baseline `fd9fda8`; this slice did not modify that area.

## Next gates

1. Add scenario evaluations for session orientation, mid-session clarification, completed feedback, compare-next guidance, and explicit confirmation boundaries.
2. Measure the session-process fast path and the existing five latency categories locally, then against the controlled backend.
3. Verify single-shopper behavior live before two- and four-device tests.
4. Run bounded lightweight capacity checks before any model-backed burst.
5. Plan the React Router 7 and Vite 8 migrations as separate compatibility changes rather than forcing them into this slice.
