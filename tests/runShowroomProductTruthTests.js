const assert = require("node:assert/strict");
const { merchandising, productFor } = require("../shared/merchandising.mjs");
const { reconcileShowroomDisplays, fittedBeddingTruth, showroomCartIssue } = require("../services/showroomProductTruth");
const { quoteConfiguration } = require("../services/askSnoozerConfigurationQuote");
const { executeConversationTool } = require("../services/askSnoozerConversationTools");
const { prepareShopperCheckout } = require("../services/shopperCart");
const { loadShowroomManifest } = require("../services/showroomManifest");

function storefrontProduct(definition) {
  return {
    id: definition.productGid, handle: definition.handle, title: definition.title,
    variants: definition.variants.map((variant) => ({
      id: variant.variantGid, title: variant.size, available: true, price: 100, currencyCode: "USD",
      selectedOptions: [{ name: "Size", value: variant.size }],
    })),
  };
}

const products = merchandising.products.map(storefrontProduct);
const shopify = {
  fetchProductsByHandles: async ({ handles }) => ({ items: products.filter((item) => handles.includes(item.handle)) }),
};

function line(handle, size) {
  return { merchandiseId: productFor(handle).variants.find((variant) => variant.size === size).variantGid, quantity: 1 };
}

async function main() {
  const displays = reconcileShowroomDisplays(products);
  assert.deepEqual(displays.map((display) => display.variantPairStatus), [
    "live_variants_verified", "live_variants_verified", "held", "held", "held", "held",
  ]);
  assert.equal(displays[2].mattress.status, "available");
  assert.deepEqual(displays[2].issues, ["comfort_fulfillment_mapping_pending"]);
  assert.equal(displays[4].base.status, "mapping_missing");
  assert.equal(displays[5].base, null);

  const incomplete = products.filter((product) => product.handle !== "flex-l-adjustable-base");
  assert.equal(reconcileShowroomDisplays(incomplete)[0].base.status, "shopify_product_unverified");

  const cotton = productFor("cotton-sheet-set");
  const cottonStorefront = storefrontProduct(cotton);
  const matches = fittedBeddingTruth(cottonStorefront, "Split Head Queen");
  assert.equal(matches.status, "available");
  assert.equal(matches.options.length, 3);
  assert(matches.options.every((option) => option.selectedOptions[0].value === "Split Head Queen"));
  assert.equal(fittedBeddingTruth({ ...cottonStorefront, variants: [] }, "Split Head Queen").status, "unverified");
  const unavailable = { ...cottonStorefront, variants: cottonStorefront.variants.map((variant) => ({ ...variant, available: false })) };
  assert.equal(fittedBeddingTruth(unavailable, "Split Head Queen").status, "unavailable");
  assert.equal(fittedBeddingTruth(cottonStorefront, "Full XL").status, "no_verified_fit");

  const commerce = await executeConversationTool("get_live_commerce",
    { productHandles: [cotton.handle], size: "Queen", motionKey: "half_split" }, { shopify, manifest: loadShowroomManifest() });
  assert.equal(commerce.ok, true);
  assert.equal(commerce.data.products[0].fittedBedding.size, "Split Head Queen");
  assert.equal(commerce.data.products[0].fittedBedding.options.length, 3);

  const hybrid = "12-inch-hybrid-mattress";
  const splitBase = "flex-sh-adjustable-base";
  const queen = line(hybrid, "Queen");
  const splitQueen = line(hybrid, "Split Head Queen");
  const splitSheet = line(cotton.handle, "Split Head Queen");
  const standardSheet = line(cotton.handle, "Queen");
  const base = line(splitBase, "Split Head Queen");
  assert.equal(showroomCartIssue([splitQueen, base, splitSheet]), null);
  assert.equal(showroomCartIssue([standardSheet]), null);
  assert.match(showroomCartIssue([splitQueen, standardSheet]), /fitted bedding/);
  assert.match(showroomCartIssue([queen, base]), /motion-base variants/);
  assert.match(showroomCartIssue([line("12-inch-dual-comfort-mattress", "Split Head Queen"), base]), /per-side comfort/);

  const quoteRequest = { mattressHandle: hybrid, baseHandle: splitBase, size: "Split Head Queen", motionKey: "half_split" };
  const ready = await quoteConfiguration({ ...quoteRequest, fetchProductsByHandles: shopify.fetchProductsByHandles });
  assert.equal(ready.cartReady, true);
  assert.deepEqual(ready.items.map((item) => item.variantId), [splitQueen.merchandiseId, base.merchandiseId]);
  const held = await quoteConfiguration({ ...quoteRequest, mattressHandle: "12-inch-dual-comfort-mattress", fetchProductsByHandles: shopify.fetchProductsByHandles });
  assert.equal(held.cartReady, false);
  assert(held.missing.includes("verified_comfort_configuration"));
  const failed = await quoteConfiguration({
    ...quoteRequest, fetchProductsByHandles: async () => { throw new Error("temporarily unavailable"); },
  });
  assert.equal(failed.liveCommerceStatus, "shopify_unverified");
  assert.equal(failed.cartReady, false);
  assert.equal(failed.subtotal, null);

  const ownedCheckout = (lines) => prepareShopperCheckout({}, {
    resolveIdentity: async () => ({ profile: { shopifyCartId: "gid://shopify/Cart/fixture" } }),
    shopify: { updateCartAttributes: async () => ({ checkoutUrl: "https://shop.example/checkout", lines: { nodes: lines } }) },
    customerProfileService: { upsertCustomerProfile: async () => {} },
  });
  const cartLine = (entry, availableForSale = true) => ({ quantity: 1, merchandise: { id: entry.merchandiseId, availableForSale } });
  assert.equal((await ownedCheckout([cartLine(splitQueen), cartLine(base), cartLine(splitSheet)])).checkoutUrl, "https://shop.example/checkout");
  await assert.rejects(ownedCheckout([cartLine(splitQueen), cartLine(standardSheet)]), /fitted bedding/);
  await assert.rejects(ownedCheckout([cartLine(splitQueen, false)]), /no longer available/);

  console.log("Showroom product truth passed: six display records, exact quotes, fulfillment holds, outage, split-head bedding, and checkout revalidation.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
