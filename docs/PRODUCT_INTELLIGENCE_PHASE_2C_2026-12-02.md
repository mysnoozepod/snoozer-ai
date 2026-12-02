# Snooze Session Intelligence · Phase 2C

The showroom uses confirmed Active Journey state to guide each stage of a Snooze Session. Snoozer offers a next step following assessment, on pod entry, after a confirmed Rest Test, while shopping for Essentials, and during cart and checkout review. A suggested question opens as an editable draft on devices that can open Ask Snoozer. Other stations keep their assigned navigation and show the guidance in place.

## Journey and configuration

- Each tested pod retains its own feedback. Pods 3 and 4 share a mattress family and retain different sizes, labeled firmness, ratings and observations. The latest Rest Test remains available to existing clients and older visits.
- The same evidence rules drive the HUD and the model's handling of contradictory feedback. A discomfort observation remains separate from the shopper's explicit rejection and favorite decisions.
- All six pod routes share the same identity rules across Pod, Cart and Sleep Essentials. A server-resolved display anchors Snoozer's product, base and motion explanations. The display lookup describes what the pod contains and can also ground comparisons with other pods the shopper names.
- Pod Builder keeps each confirmed side's firmness in Active Journey, reads it back on resume and includes it in configuration quotes and checkout review. The existing exact-variant and fulfillment checks still govern orderability. A setup needing vendor verification can reach review with both choices visible.
- The available Pod 5 cart evidence pairs two 14-inch Dual Comfort Twin XL components with two Premium Twin XL components for Soft/Medium Firm. The approved physical display is Soft/Firm. An exact Soft/Firm component list and an approved fulfillment mapping are still required before quoting or adding that setup.

## Validation

- The approved 43 products and 274 variant IDs were matched against the live Shopify Storefront catalog. All 555 compatibility fixtures passed.
- The prior nine merchandising cases and nine new session Academy cases completed on `gpt-6.1-sol`. Targeted reruns validated named-pod comparisons and returning-shopper retrieval after the initial evaluation exposed gaps. The suites also cover orientation, uncertainty, poor and conflicting feedback, independent feel versus motion, bedding, unresolved checkout choices and journey continuity.
- On the final accepted run for each of the 18 controlled cases, median end-to-end core time was 7,105 ms, median model time was 6,815 ms and median tool retrieval time was 86 ms. The longest accepted turn was 12,876 ms. Six turns requested a tool during model execution, with at most one request on any accepted turn. The initial returning-shopper case and the first deployed post-feedback turn triggered response validation fallbacks before their retrieval fixes. The controlled sample had no provider failures.
- All 95 browser regressions passed across Rest Test, commerce, Essentials and Welcome/device. Targeted handoff and layout tests passed again after the bundle change. The production entry was 163.94 kB gzip, compared with 163.16 kB before Phase 2C.
- Targeted assertions cover six displays, both firmness choices, optimistic concurrency, saved configurations through quote and checkout, and separation of observations from shopper decisions. Playwright includes the save/acknowledgment race, exact Shopify variant handoffs, device route ownership and Dual Comfort review.

## Deployment verification

Deploy to the existing staging Amplify app and associated API. The backend artifact includes the exact Git revision in `build-release.json` and exposes it from `/health`. The React build exposes the same revision from `window.__SNOOZE_BUILD_INFO`.

Stage the runtime with `node scripts/packageLambda.mjs --stage-to <new-directory>` before combining it with Lambda's Linux dependencies. The packaging script uses the locked frontend build tool to compile the shared catalog and guidance to CommonJS. Smoke the package with `--no-experimental-require-module --no-experimental-detect-module`, matching the Lambda Node.js 24 module settings.

The first deployment smoke surfaced a post-feedback grounding error after the same visit resumed on a second browser. The next-step path now fetches the facts for the tested mattress and assessment starting point. This preserves the general orientation fast path.

Run `node scripts/runSnoozeSessionDeploymentSmoke.mjs <commit>` after both deployments. The smoke creates a synthetic staging assessment, checks all six pod routes, resumes the journey in a second browser context and asks Snoozer for a next step using acknowledged Rest Test feedback. It leaves shopping carts and orders untouched.

Rollback references are Lambda version 22 and Amplify job 502, whose frontend was built from `22db6e24e26b7c5ebcd158c9bf960439fb5793ba`. Preserve the downloaded Lambda 22 package and a rebuilt React package pinned to that revision before updating the live resources.

## Remaining release dependencies

- Obtain the supplier's exact Pod 5 Soft/Firm components and the per-side fulfillment mapping for both Dual Comfort products.
- Verify physical hardware and station transitions on the showroom floor. Browser coverage exercises the logical routes and device rules.
- Confirm Shopify operational publication and fulfillment status before a customer-facing launch. The verified Storefront assortment and staging checkout coverage support the controlled pilot.
