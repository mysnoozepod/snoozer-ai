# Showroom journey memory

Active Journey is the source for the current visit across stations. Customer Profile carries durable assessment history and canonical identity. Ask Snoozer’s conversational references belong to the resolved visit. Shopify remains authoritative for cart contents and purchase availability.

The visit keeps the assessment starting point, recommendations, Rest Test observations and ratings, favorites, saved products, and explicit selections separately. A quote or a configuration being considered leaves the explicit selection in place. A shopper can choose a different product or rule out their selection. Checkout resolves the latest visit and authoritative cart.

Journey writes compare both visit ID and revision. A request from a previous visit stops. A stale request touching the same decision also stops, including changes to nested fields. Independent saved-product updates can merge safely. Moving to a new visit clears conversation references and old Rest Tests while preserving durable customer history.

Snoozer receives the configured pod lineup on every showroom surface. Pod 5 is the 14-inch Dual Comfort Split King display with Soft and Firm and the Premium Motion Base. Price lookup verifies two Twin XL mattresses and two Twin XL bases against Shopify, calculates the component subtotal with the recorded quantities, and keeps the firmness fulfillment check ahead of ordering.

The backend regression covers two pods, saving without selecting, quoting without selecting, changing a selection, retaining favorites separately, and blocking a stale update after visit rotation. Run `npm run test:active-journey`, `npm run test:active-journey-acceptance`, and `npm run test:merchandising`.
