# Showroom product truth

The merchandising contract owns the configured display, product identity, exact component mappings, and fit rules. Shopify owns the live variant, selected options, price, availability, and checkout cart. Snoozer and checkout use those records when evaluating an exact setup.

The backend exposes reconciliation of the configured displays under `displayConfigurations` in `POST /shopify/showroom/catalog`. `live_variants_verified` describes the matching digital records and availability when checked. Physical installation and operational approval require their own verification. Missing mappings, unknown Shopify evidence and explicit unavailability have distinct statuses. The current live review found all 43 catalog handles.

| Pod | Configured display | Shopify reconciliation |
| --- | --- | --- |
| 1 | 12″ Memory Foam Queen, Essentials Motion Base | Exact Queen mattress and base variants |
| 2 | 12″ Hybrid King, Essentials Motion Base | Exact King mattress and base variants |
| 3 | 12″ Dual Comfort Split Head Queen, Split Head Motion Base | Exact size variants. Vendor mapping for Soft / Firm fulfillment is pending |
| 4 | 12″ Dual Comfort Split Head King, Split Head Motion Base | Exact size variants. Vendor mapping for Medium Soft / Medium Firm fulfillment is pending |
| 5 | 14″ Dual Comfort Split King, Premium Motion Base | No approved exact component variant mapping. Confirm the installed components and authorized order payload |
| 6 | 14″ Dual Comfort King, mattress only | Exact King size variant. Vendor mapping for Medium Soft / Medium Firm fulfillment is pending |

`quote_configuration` still requires the exact mattress and base, known compatibility, and a live Shopify price for each line. Partial quotes carry the Shopify evidence status and withhold a complete subtotal and cart action. `get_live_commerce` supplies matching, available fitted bedding variants by size and split geometry, including multiple colors where Shopify offers them. The owned checkout rechecks the real cart for unavailable products, unverified configurations and fitted bedding compatibility using the same fitted bedding rule. Customers can shop for fitted bedding separately.

Run `node tests/runShowroomProductTruthTests.js` for the configuration and checkout regression. Keep shopper history, frontend surfaces, and rewards outside this phase.
