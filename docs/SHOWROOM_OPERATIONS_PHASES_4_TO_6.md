# Showroom release and operations

## Shopper-confirmed actions

Snoozer reads product, policy, cart, and reward evidence. The shopper confirms a cart action by tapping the existing action. Owned cart additions carry a request key. Replaying a completed key reads the same cart. If Shopify's result is uncertain, the same key cannot add another line. Review the cart before starting a new operation.

Reward redemption requires an owned cart and the reviewed cart fingerprint. The offer stays reserved while Shopify checks the code. The backend confirms that the amount allocated to the approved item matches the preview before consuming the offer. An allocation mismatch removes the attempted code. If cleanup cannot be verified, staff review the cart before another attempt. Keep `REWARDS_REDEMPTION_ENABLED` off until the exact offer-specific Shopify rule mappings pass live acceptance. The staging configuration currently leaves live redemption off.

## Guidance and Human Assistance

The backend derives optional questions from confirmed visit evidence and ties them to the journey revision and current surface. The existing Ask Snoozer panel stays closed until opened. Its idle indicator waits 60 seconds and is suppressed during an open Human Assistance request or the payment handoff.

An explicit Human Assistance request from a checked-in shopper saves a brief with the station, two recent tests, saved or selected products, and the question if supplied. Staff with approved AWS access can run `node scripts/showroomAssistanceQueue.js` to read pending briefs and pass a reference to mark one acknowledged. Use the account and region for the showroom environment. The command uses the existing sessions table and needs DynamoDB Scan and UpdateItem for that table. No customer names, access codes, or cart credentials are printed by the command. This is a pull queue. The shopper is directed to a staff member for immediate help.

## Release checks

- Run Conversation Core, Active Journey, rewards production and foundation, shopper session, merchandising, and `node tests/runShowroomOperationsTests.js`.
- Run the production web and Node 24 Lambda builds. Use the pushed commit for both release markers.
- Run the journey Ask Snoozer browser suite and `node scripts/runShowroomReleaseAcceptance.js` with `SHOWROOM_RELEASE_COMMIT` set to that commit. The staged check uses a synthetic shopper, captures request, retrieval and model timings, verifies cart retry and payment handoff, and clears the temporary cart.
- If acceptance fails, keep the evidence and check provider transport separately from conversation validation. The starting rollback references are Lambda 34 and Amplify job 523. Restore the matching archived artifact through the existing release pipelines. Confirm the public API health and PWA release hashes after rollback.
