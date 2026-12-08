# Showroom decision guidance

Snoozer uses confirmed Rest Tests and the shopper’s stated priorities to help them make one next decision. The backend supplies the relevant evidence and the model chooses how to explain it. Existing catalog and commerce tools verify consequential claims.

| Shopper situation | Expected behavior |
| --- | --- |
| High comfort with an uncomfortable observation | Ask one focused question when the conflict affects the next choice. Carry the exact shopper explanation forward for that test. Keep the saved ratings and observations intact. |
| Two useful tests | Compare the differences that matter to the shopper, including distinct pressure relief and support scores. Keep the configurations separate, even when they use the same mattress. A controlled retest can isolate a useful difference. |
| Hesitation before a purchase | Address the concern the shopper names. Leave room to think or keep comparing. A request for a quote can return verified pricing without an add-to-cart or checkout action. |

Run `node tests/runShowroomDecisionGuidanceTests.js` for the conversation, state and action checks. The same runner accepts `--live` with the existing OpenAI integration configured. It uses synthetic shopper evidence and the staging Shopify catalog for product and pricing facts.
