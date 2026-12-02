# Product intelligence migration acceptance

December 2, 2026 ET · Branch `codex/product-intelligence-phase-2b` · Slice 2 baseline `22db6e2`

## Integrated candidate

The shared [merchandising contract](../data/merchandising-contract.v1.json) owns curated product identity, display configuration, roles and compatibility. Shopify supplies market-specific variants, prices and availability at quote/cart time and remains authoritative for cart and checkout. Conversation Core preserves its seven tools and shopper confirmation boundaries. Active Journey retains confirmed feedback revisions, separates ratings, observations and explicit decisions, and binds new Rest Tests to the approved display product and variant when available. Historical references remain recallable by their original identities.

The shared resolver feeds the showroom and Storefront Assessment projection, assessment ranking, product discovery, trusted advisor facts, quote validation and the React Pod Builder. Manufacturer names resolve to brand titles through the same GIDs. Sleep Essentials browses current complementary products. Furniture is browseable in its own category, outside mattress suitability ranking. Rewards uses verified merchandising identity where available and continues to require configured offer enrollment. Product facts are versioned in the repository. The S3 advisor methodology remains available, with existing local fallback and no new S3 writes.

Read-only verification through the existing Storefront adapter returned 43 products and every one of the 274 approved variant GIDs. The Shopify Admin/Storefront title readbacks and before/after identity evidence are in [Phase 2A evidence](merchandising-phase-2a-evidence.json).

## Approved displays

| Pod | Mattress | Display | Base | Commerce status |
| --- | --- | --- | --- | --- |
| 1 | 12-inch Memory Foam | Queen, Plush | Essentials Motion Base | Exact size pairing verified |
| 2 | 12-inch Hybrid | King, Plush | Essentials Motion Base | Exact size pairing verified |
| 3 | 12-inch Dual Comfort | Split Head Queen, Soft / Firm | Split Head Motion Base | Exact size IDs verified. Side selection fulfillment pending |
| 4 | 12-inch Dual Comfort | Split Head King, Medium Soft / Medium Firm | Split Head Motion Base | Exact size IDs verified. Side selection fulfillment pending |
| 5 | 14-inch Dual Comfort | Split King, Soft / Firm | Premium Motion Base | Display recognized. Exact approved purchase mapping blocked |
| 6 | 14-inch Dual Comfort | King, Medium Soft / Medium Firm | Mattress only | Exact mattress size ID. Side selection fulfillment pending. An optional standard King base is a separate choice |

The six actual product and variant references are in the contract. Current Pod 4 and Pod 6 context came from the verified registry in real-model runs. The device registry recognizes Pod 6 in the frontend. On-site installation, zone/device binding and physical motion control were outside this local candidate acceptance.

## Compatibility

Run `npm run test:merchandising`. All **555** Phase 2A cases passed. A pass means the resolver produced the expected exact match, rejection or hold.

| Case family | Executed | Expected outcomes |
| --- | ---: | --- |
| Standard variant pairing | 240 | 32 exact, 208 rejected |
| Split Head variant pairing | 144 | 12 exact, 132 rejected |
| Split King variant pairing | 24 | 24 rejected at exact variant level |
| Split Cal King and unverified packs | 36 | 36 held |
| Base-model resolution | 111 | 44 exact, 46 incompatible, 12 missing exact base option, 9 geometry/pack holds |

The suite also exercises catalog coverage, aliases, all six pod records, positive and negative live-shaped quote cases, foreign variant rejection and server-side cart pair rejection. Current configuration quotes return exact Shopify merchandise only. Standard and Split King geometries use the Essentials or Premium families where exact options are verified. Split Head uses the Split Head Motion Base. A model-level compatibility rule alone does not establish an orderable component mapping.

## Conversation acceptance

The [merchandising Academy cases](../tests/fixtures/snoozer-academy-merchandising.v1.json) exercised the local candidate with the configured gpt-6.1-sol provider and live Shopify reads. No customer data, order or checkout was used. The first run exposed three provenance problems for current pod evidence. The implementation now prepares the verified pod product facts and, when asked about the exact display setup, the quote evidence. A final review also tightened the distinction between verified Dual Comfort feel choices and unverified claims about specific internal parts.

| Scenario | Accepted outcome |
| --- | --- |
| Poor comfort | Used both low ratings and suggested a controlled hybrid comparison |
| Mixed feedback | Preserved 4/5 comfort and addressed 2/5 pressure relief. The follow-up kept the comparison grounded and omitted unsupported claims about internal parts |
| Positive, no favorite | Used the current mattress as a benchmark with no favorite or purchase action |
| Contradictory feedback | Asked one focused question about the uncomfortable observation |
| Pod switch | Recalled the earlier Memory Foam feedback and identified the verified Pod 4 display |
| Essentials versus Premium | Distinguished massage and explained that neither has head tilt |
| Split Head King | Resolved the required branded model and an exact available Shopify pairing |
| Pod 5 | Preserved the display and withheld the quote/cart action |
| Pod 6 | Identified the 14-inch Dual Comfort King and mattress-only display |

Nine scenarios ultimately passed review. Provider credit and rate-limit failures were absent in these runs. One local S3 read exceeded its budget in an initial run and the existing local methodology fallback handled it. Retained candidate replies measured approximately 3.5–10.2 seconds, with a median of 5.7 seconds. These are individual controlled model runs, not deployed showroom latency. The [local Academy runner](../scripts/runMerchandisingLiveAcceptance.mjs) executes the same case set with the configured integration, with human review of the returned evidence and reply.

## Regression and performance

- Selected backend and frontend suites passed, including Active Journey, Conversation Core, Trusted Advisor, adaptive recommendations, shopper decision authority, the storefront assessment projection, device routing, cart, and rewards configuration. Trusted Advisor includes 10 multi-turn, 12 commerce and 12 planner-depth cases.
- Browser coverage passed 49 Rest Test cases, 10 Sleep Essentials cases and 12 commerce cases. Immediate, delayed and failed/retried feedback, followed by an Ask Snoozer question, remained revision-backed.
- The previous pillow-sizing static assertion checked Pod Builder after the chooser moved into Sleep Essentials. It now checks the owning feature. The commerce browser suite separately verified the selected pillow size in Cart and its exact Shopify variant through the checkout handoff.
- The Vite production build passed and reported its large entry-chunk advisory. Compared with Slice 2's retained local build, entry gzip was effectively flat at approximately 163 KB. The lazy recommendations chunk grew from 3.5 KB to 14.5 KB gzip as it now carries the shared catalog data.
- A paired mocked-transport benchmark used six samples per category per version. Session-process p50/p95 moved from 15.6/16.0 ms to 15.7/16.1 ms. Commerce p50/p95 moved from 40.4/47.7 ms to 47.1/47.6 ms. These timings measure the local conversation path with fixed delays and historical fixture inputs.

## Outstanding dependencies and release assessment

- **Pod 5.** December 2 Storefront readback contains no exact Split King option for either approved display product. The website's November 14 Shopify cart acceptance provides stronger component evidence than title matching. It accepted two Premium Twin XL base units, `44122467270717` / `BGF032202`, and two 14-inch Dual Comfort Twin XL mattresses, `44128370950205` / `BGM506W21`, for Soft / Medium Firm. It did not enter checkout, create an order or verify the installed Soft / Firm unit. The contract records that historical component candidate and keeps the exact Pod 5 quote and cart action blocked. Confirm installed SKU/quantity and the approved order payload with merchandising or BEDGEAR.
- **Dual Comfort.** Both models still carry `PENDING_VENDOR_CONFIGURATION_MAP`. Display-side labels can inform a test. Per-side order selection needs a vendor-approved fulfillment map before an orderable configuration is quoted.
- **Operational launch.** All 43 products had `BLOCKED` publication-readiness and all 274 variants had `PENDING` fulfillment metadata, even though the Storefront API reported sale availability. Price verification is also marked historical. Review those controls, missing approved media and physical device bindings before a release that takes orders.
- **Release.** The candidate is suitable for controlled, non-ordering live acceptance after a separately approved staging rollout. Production commerce and physical showroom acceptance remain open. The rollback reference is the pinned Slice 2 backend/frontend and prior catalog revision. Preserve Shopify names, existing carts and visit records on rollback. No infrastructure, Shopify, S3, backend or frontend deployment changes were made in Phase 2B.
