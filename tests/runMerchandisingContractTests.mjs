import assert from "node:assert/strict";
import fixtures from "./fixtures/merchandising-compatibility.v1.json" with { type: "json" };
import {
  merchandising, productFor, variantFor, assessVariantPair, resolveModelPair, showroomPods,
} from "../shared/merchandising.mjs";
import manifestService from "../services/showroomManifest.js";
import catalogService from "../services/showroomCommerceCatalog.js";
import quoteService from "../services/askSnoozerConfigurationQuote.js";
import tools from "../services/askSnoozerConversationTools.js";
import shopifyRoutes from "../routes/shopifyRoutes.js";
import { resolveApprovedVariant as browserResolveVariant } from "../omnia-journey/src/lib/cart/variantResolution.mjs";

const groups = new Map();
function count(group, result) {
  const key = `${group}: ${result}`;
  groups.set(key, (groups.get(key) || 0) + 1);
}
assert.equal(fixtures.revision, merchandising.revision);
assert.equal(merchandising.products.length, 43);
assert.equal(new Set(merchandising.products.flatMap((item) => item.variants.map((variant) => variant.variantGid))).size, 274);
for (const expected of fixtures.variantPairFixtures) {
  const mattress = variantFor(expected.mattressVariantGid);
  const base = variantFor(expected.baseVariantGid);
  assert.equal(mattress.productGid, expected.mattressProductGid);
  assert.equal(base.productGid, expected.baseProductGid);
  const decision = assessVariantPair(mattress, base);
  assert.equal(decision, expected.expected, JSON.stringify(expected));
  count(mattress.size?.startsWith("Split Cal King") ? "split_cal_king" :
    mattress.size?.includes("x 2") ? "unverified_pack" : expected.mattressGeometry, decision);
}
for (const expected of fixtures.modelResolutionFixtures) {
  const result = resolveModelPair(variantFor(expected.mattressVariantGid), productFor(expected.baseProductGid));
  assert.equal(result.status, expected.expected, JSON.stringify(expected));
  assert.deepEqual(result.variants.map((item) => item.variantGid), expected.exactBaseVariantGids);
  count(expected.baseTitle, result.status);
}
assert.equal([...groups.values()].reduce((sum, count) => sum + count, 0), 555);
const catalogItems = merchandising.products.map((item) => ({
  id: item.productGid, handle: item.handle, title: item.title,
  variants: item.variants.map((v) => ({
    id: v.variantGid, title: v.selectedOptions.map((o) => o.value).join(" / "), sku: v.sku,
    selectedOptions: v.selectedOptions, price: 100, available: true, currencyCode: "USD",
  })),
}));
const shopify = {
  fetchProductsByHandles: async ({ handles }) => ({ items: catalogItems.filter((item) => handles.includes(item.handle)) }),
};
const manifest = manifestService.loadShowroomManifest();
const catalog = await catalogService.getShowroomCommerceCatalog({}, { shopify });
assert.equal(catalog.products.length, 43);
assert.equal(catalog.products.flatMap((product) => product.variants).length, 274);
assert.equal(catalog.categories.find((category) => category.id === "furniture").handles.length, 6);
const resolve = (mattressHandle, baseHandle, size, motionKey, fetchProductsByHandles = shopify.fetchProductsByHandles) =>
  quoteService.quoteConfiguration({ mattressHandle, baseHandle, size, motionKey, fetchProductsByHandles });
const pod1 = showroomPods[0];
const quote = await resolve(pod1.mattressHandle, "Flex L", "Queen", "standard");
assert.equal(quote.cartReady, true);
assert.deepEqual(quote.items.map((item) => item.variantId), [pod1.mattressVariantGid, pod1.baseVariantGid]);
assert.equal(quote.items[1].title, "Essentials Motion Base");
const premium = await resolve(pod1.mattressHandle, "Premium Motion Base", "Queen", "standard");
assert.equal(premium.cartReady, true);
assert.equal(premium.items[1].title, "Premium Motion Base");
const split = await resolve(pod1.mattressHandle, "Flex SH", "Queen", "half_split");
assert.equal(split.cartReady, true);
assert.equal(split.items[1].title, "Split Head Motion Base");
const noSwap = await resolve(pod1.mattressHandle, "Flex SH", "Queen", "standard");
assert.equal(noSwap.compatibility.reason, "base_geometry_incompatible");
const mismatch = await resolve(pod1.mattressHandle, "Flex SH", "Split Head King", "full_split");
assert.equal(mismatch.cartReady, false);
const broken = await resolve(pod1.mattressHandle, "Flex L", "Queen", "standard", async (input) => {
  const fresh = await shopify.fetchProductsByHandles(input);
  return { items: fresh.items.map((item) => item.handle === pod1.baseHandle ? {
    ...item, variants: item.variants.map((variant) => ({ ...variant, id: pod1.mattressVariantGid })),
  } : item) };
});
assert.equal(broken.cartReady, false);
const allowPillow = await browserResolveVariant({
  product: { variants: [{ id: "gid://shopify/ProductVariant/700123456789", title: "Queen", available: true }] },
  category: "pillow", requestedOption: "Queen",
});
assert.equal(allowPillow.ok, true);
const pod5 = manifestService.resolveShowroomPodContext("5");
assert.equal(pod5.baseTitle, "Premium Motion Base");
assert.equal(pod5.displayedSize, "Split King");
const pod5Quote = await resolve(pod5.displayMattressHandle, pod5.baseHandle, "Split King", "full_split");
assert.equal(pod5Quote.status, "component_quote");
assert.deepEqual(pod5Quote.items.map(({ size, quantity }) => [size, quantity]), [["Twin XL", 2], ["Twin XL", 2]]);
assert.equal(pod5Quote.subtotal, pod5Quote.items.reduce((sum, item) => sum + item.price * item.quantity, 0));
assert.equal(pod5Quote.cartReady, false);
const pod6 = manifestService.resolveShowroomPodContext("6");
assert.equal(pod6.baseHandle, null);
assert.equal((await resolve(pod6.displayMattressHandle, null, "King", "none")).cartReady, false);
const live = await tools.executeConversationTool("get_live_commerce", {
  productHandles: ["Flex SH"], size: null, motionKey: null,
}, { manifest, shopify });
assert.equal(live.ok, true);
assert.equal(live.data.products[0].title, "Split Head Motion Base");
assert.equal(productFor("premium-motion-adjustable-base"), null, "a legacy handle cannot become a current offer by name similarity");
for (const [productCategory, expectedCount] of [["mattresses", 4], ["bases", 3], ["furniture", 4], ["pillows", 4]]) {
  const result = await tools.executeConversationTool("discover_products", {
    productCategory, sleepPosition: null, temperature: null, firmness: null, pressureAreas: [],
    partnerConsiderations: null, size: null, budgetMax: null, pricePreference: "fit", exclusions: [], limit: 4,
  }, {
    manifest, shopify,
    loadTrustedAdvisorFactPack: async () => ({ productFacts: [] }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.products.length, expectedCount);
}
const rejectedCart = await shopifyRoutes.handleShopifyRoute({
  method: "POST", routePath: "/shopify/cart",
  event: { body: JSON.stringify({ lines: [
    { merchandiseId: pod1.mattressVariantGid, quantity: 1 },
    { merchandiseId: showroomPods[3].baseVariantGid, quantity: 1 },
  ] }) },
});
assert.equal(rejectedCart.statusCode, 400, "the separate cart route rejects incompatible exact variant pairs");
console.table(Object.fromEntries(groups));
console.log("555/555 compatibility fixtures passed. Catalog, aliases, six pods, exact quotes and isolated blocks passed.");
