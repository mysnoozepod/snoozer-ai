const { resolveRewardsIdentity } = require("./rewards/identity");
const customerProfile = require("./customerProfile");
const shopify = require("./shopify");
const { runCartAddOperation } = require("./shopperCartOperations");
const { showroomCartIssue, inspectShopifyVariant, isFittedBedding } = require("./showroomProductTruth");
const { productFor, variantFor, assessVariantPair } = require("../shared/merchandising.mjs");

const SHOPPER_CORRELATION_ATTRIBUTE_KEYS = Object.freeze({
  snoozeCode: "snooze_code__",
  sessionId: "snooze_session__",
});

function clean(value) {
  return String(value == null ? "" : value).trim();
}

function validCartId(value) {
  return /^gid:\/\/shopify\/Cart\/[^/#?\s]+(?:\?key=[^#\s]+)?$/i.test(clean(value));
}

function isExpiredCartError(error) {
  const code = clean(error?.code).toUpperCase();
  const statusCode = Number(error?.statusCode || error?.status || 0);
  const message = clean(error?.message).toLowerCase();
  return (
    code === "CART_NOT_FOUND" ||
    statusCode === 404 ||
    /cart\s+(?:was\s+)?(?:not found|expired|invalid|does not exist)/i.test(message)
  );
}

function cartResponse(identity, cart, extra = {}) {
  return {
    cart: cart || null,
    cartId: clean(cart?.id) || null,
    checkoutUrl: clean(cart?.checkoutUrl) || null,
    shopperId: identity.shopperId,
    profileId: identity.profileId,
    ...extra,
  };
}

async function persistCart(identity, cart, options = {}) {
  await (options.customerProfileService || customerProfile).upsertCustomerProfile(
    {
      profileId: identity.profileId,
      shopperId: identity.shopperId,
      sessionId: identity.sessionId,
      shopifyCartId: clean(cart?.id) || undefined,
      shopifyCheckoutUrl: clean(cart?.checkoutUrl) || undefined,
      shopifyCartStatus: "active",
      cartUpdatedAt: new Date().toISOString(),
      sourceSurface: "shopify_cart",
    },
    options.customerProfileOptions || {}
  );
}

async function markCartExpired(identity, options = {}) {
  await (options.customerProfileService || customerProfile).upsertCustomerProfile(
    {
      profileId: identity.profileId,
      shopperId: identity.shopperId,
      sessionId: identity.sessionId,
      shopifyCartStatus: "expired",
      cartUpdatedAt: new Date().toISOString(),
      sourceSurface: "shopify_cart",
    },
    options.customerProfileOptions || {}
  );
}

async function identityFor(event, options = {}) {
  return (options.resolveIdentity || resolveRewardsIdentity)(event, options.identityOptions || {});
}

async function resolveShopperCart(event, options = {}) {
  const identity = await identityFor(event, options);
  const cartId = clean(identity.profile?.shopifyCartId);
  if (!validCartId(cartId)) {
    return cartResponse(identity, null, { restored: false, reason: "NO_OWNED_CART" });
  }

  try {
    const cart = await (options.shopify || shopify).getCart({ cartId });
    await persistCart(identity, cart, options);
    return cartResponse(identity, cart, { restored: true });
  } catch (error) {
    if (!isExpiredCartError(error)) throw error;
    await markCartExpired(identity, options);
    return cartResponse(identity, null, {
      restored: false,
      recovered: true,
      reason: "OWNED_CART_EXPIRED",
      previousCartId: cartId,
    });
  }
}

function buildShopperCorrelationAttributes(identity = {}) {
  return [
    { key: SHOPPER_CORRELATION_ATTRIBUTE_KEYS.snoozeCode, value: clean(identity.snoozeCode) },
    { key: SHOPPER_CORRELATION_ATTRIBUTE_KEYS.sessionId, value: clean(identity.sessionId) },
  ].filter((attribute) => attribute.value);
}

async function prepareShopperCheckout(event, options = {}) {
  const identity = await identityFor(event, options);
  const cartId = clean(identity.profile?.shopifyCartId);
  if (!validCartId(cartId)) {
    const error = new Error("No active Shopify cart belongs to this Snooze Profile.");
    error.code = "SHOPPER_CART_NOT_FOUND";
    error.statusCode = 404;
    throw error;
  }

  const client = options.shopify || shopify;
  const attributes = buildShopperCorrelationAttributes(identity);
  const cart = await client.updateCartAttributes({ cartId, attributes });
  if (cart?.lines?.pageInfo?.hasNextPage) {
    throw Object.assign(new Error("A showroom specialist can help verify this cart before checkout."), {
      code: "SHOPPER_CART_CONFIGURATION_HELD", statusCode: 409,
    });
  }
  const lines = cart?.lines?.nodes || cart?.lines?.edges?.map((edge) => edge.node) || [];
  const issue = showroomCartIssue(lines, { shopifyCart: true });
  if (issue) throw Object.assign(new Error(issue), { code: "SHOPPER_CART_CONFIGURATION_HELD", statusCode: 409 });
  await persistCart(identity, cart, options);
  return cartResponse(identity, cart, {
    restored: true,
    correlation: {
      snoozeCode: Boolean(identity.snoozeCode),
      sessionId: Boolean(identity.sessionId),
      privateAttributes: true,
    },
  });
}

async function applyShopperCartDiscount(event, code, options = {}) {
  const discountCode = clean(code);
  if (!discountCode || discountCode.length > 100 || /[\x00-\x1f\x7f]/.test(discountCode)) {
    throw Object.assign(new Error("Enter a valid discount code."), { statusCode: 400, code: "INVALID_DISCOUNT_CODE" });
  }
  const identity = await identityFor(event, options);
  const cartId = clean(identity.profile?.shopifyCartId);
  if (!validCartId(cartId)) {
    throw Object.assign(new Error("Add a product to your cart before applying a code."), { statusCode: 404, code: "SHOPPER_CART_NOT_FOUND" });
  }
  if (options.expectedCartId && clean(options.expectedCartId) !== cartId) {
    throw Object.assign(new Error("Your cart changed. Refresh it before applying a code."), { statusCode: 409, code: "SHOPPER_CART_CHANGED" });
  }

  const client = options.shopify || shopify;
  const cart = await client.getCart({ cartId });
  const applied = (cart?.discountCodes || []).filter((entry) => entry.applicable === true).map((entry) => entry.code);
  const hasCode = (codes, value) => codes.some((entry) => entry.toLowerCase() === value.toLowerCase());
  if (hasCode(applied, discountCode)) return cartResponse(identity, cart, { discountApplied: true });
  if (applied.length >= 5) {
    throw Object.assign(new Error("This cart already has the maximum number of discount codes."), { statusCode: 409, code: "CART_DISCOUNT_LIMIT" });
  }

  const updated = await client.applyDiscountCodes({ cartId, discountCodes: [...applied, discountCode] });
  const confirmed = (updated?.discountCodes || []).filter((entry) => entry.applicable === true).map((entry) => entry.code);
  const discountConflict = !applied.every((value) => hasCode(confirmed, value));
  if (discountConflict || !hasCode(confirmed, discountCode)) {
    const restored = await client.applyDiscountCodes({ cartId, discountCodes: applied, allowEmpty: true });
    return cartResponse(identity, restored, { discountApplied: false, discountConflict });
  }
  await persistCart(identity, updated, options);
  return cartResponse(identity, updated, { discountApplied: true });
}

async function addShopperCartLines(event, lines, options = {}) {
  const identity = await identityFor(event, options);
  const client = options.shopify || shopify;
  const existingCartId = clean(identity.profile?.shopifyCartId);
  return runCartAddOperation({ profileId: identity.profileId, key: options.idempotencyKey, lines, ownedCartId: existingCartId },
    () => addToCartForIdentity(identity, lines, options, client, existingCartId),
    async (cartId) => cartResponse(identity, await client.getCart({ cartId }), { restored: true, replayed: true }),
    options.cartOperationStorage);
}

async function addToCartForIdentity(identity, lines, options, client, existingCartId) {
  let cart = null;
  let recovered = false;

  if (validCartId(existingCartId)) {
    try {
      cart = await client.addCartLines({ cartId: existingCartId, lines });
    } catch (error) {
      if (!isExpiredCartError(error)) throw error;
      await markCartExpired(identity, options);
      recovered = true;
    }
  }
  if (!cart) cart = await client.createCart({ lines });

  await persistCart(identity, cart, options);
  return cartResponse(identity, cart, { restored: validCartId(existingCartId) && !recovered, recovered });
}

async function replaceShopperCart(event, lines, options = {}) {
  const identity = await identityFor(event, options);
  const cart = await (options.shopify || shopify).createCart({ lines });
  await persistCart(identity, cart, options);
  return cartResponse(identity, cart, { replaced: true });
}

async function clearShopperCart(event, options = {}) {
  const identity = await identityFor(event, options);
  const cartId = clean(identity.profile?.shopifyCartId);
  if (!validCartId(cartId)) {
    return cartResponse(identity, null, {
      restored: false,
      cleared: true,
      reason: "OWNED_CART_ALREADY_EMPTY",
    });
  }

  try {
    const cart = await (options.shopify || shopify).clearCart({ cartId });
    await persistCart(identity, cart, options);
    return cartResponse(identity, cart, { restored: true, cleared: true });
  } catch (error) {
    if (!isExpiredCartError(error)) throw error;
    await markCartExpired(identity, options);
    return cartResponse(identity, null, {
      restored: false,
      recovered: true,
      cleared: true,
      reason: "OWNED_CART_EXPIRED",
      previousCartId: cartId,
    });
  }
}

async function mutateOwnedCart(event, mutation, payload, options = {}) {
  const identity = await identityFor(event, options);
  const cartId = clean(identity.profile?.shopifyCartId);
  if (!validCartId(cartId)) {
    const error = new Error("No active Shopify cart belongs to this Snooze Profile.");
    error.code = "SHOPPER_CART_NOT_FOUND";
    error.statusCode = 404;
    throw error;
  }
  const cart = await (options.shopify || shopify)[mutation]({ cartId, ...payload });
  await persistCart(identity, cart, options);
  return cartResponse(identity, cart, { restored: true });
}

const updateShopperCartLines = (event, lines, options) =>
  mutateOwnedCart(event, "updateCartLines", { lines }, options);
const removeShopperCartLines = (event, lineIds, options) =>
  mutateOwnedCart(event, "removeCartLines", { lineIds }, options);

async function changeShopperCartLineVariant(event, { lineId, merchandiseId, expectedMerchandiseId, expectedCartId } = {}, options = {}) {
  const fail = (message, code = "SHOPPER_CART_LINE_CHANGED") => Object.assign(new Error(message), { code, statusCode: 409 });
  if (!clean(lineId) || !/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(clean(merchandiseId))) {
    throw Object.assign(new Error("Choose a valid product option."), { code: "SHOPPER_CART_LINE_INVALID", statusCode: 400 });
  }
  const identity = await identityFor(event, options);
  const cartId = clean(identity.profile?.shopifyCartId);
  if (!validCartId(cartId) || cartId !== expectedCartId) throw fail("Your cart changed. Return to Checkout Lounge and try again.");

  const client = options.shopify || shopify;
  const cart = await client.getCart({ cartId });
  const lines = cart?.lines?.nodes || cart?.lines?.edges?.map((edge) => edge.node) || [];
  const line = lines.find((entry) => entry.id === lineId);
  const original = line?.merchandise;
  if (!original?.id || !original.product?.id) throw fail("This item is no longer in your cart.");
  if (original.id === merchandiseId) return cartResponse(identity, cart, { restored: true });
  if (original.id !== expectedMerchandiseId) throw fail("This item changed. Return to Checkout Lounge and review the current option.");

  const { product } = await client.fetchProduct({ idOrHandle: original.product.id });
  const variant = product?.variants?.find((entry) => entry.id === merchandiseId);
  if (product?.id !== original.product.id || (variant?.availableForSale ?? variant?.available) !== true) {
    throw fail("That option is unavailable for this product.", "SHOPPER_CART_VARIANT_UNAVAILABLE");
  }
  const definition = productFor(original.product.handle);
  if (definition?.merchandising.configurationReadiness === "PENDING_VENDOR_CONFIGURATION_MAP") {
    throw fail("A showroom specialist can help verify changes to this configuration.", "SHOPPER_CART_CONFIGURATION_HELD");
  }
  const isMattress = definition?.category === "mattress";
  const isBase = definition?.category === "adjustable_base";
  const fittedBedding = isFittedBedding(definition);
  if ((isMattress || isBase || fittedBedding) && inspectShopifyVariant(definition, merchandiseId, product).status !== "available") {
    throw fail("This product option needs verification before checkout.", "SHOPPER_CART_VARIANT_UNAVAILABLE");
  }
  if (isMattress || isBase) {
    const pairedCategory = isMattress ? "adjustable_base" : "mattress";
    const pairedLines = lines.filter((entry) => productFor(entry?.merchandise?.product?.handle)?.category === pairedCategory);
    const next = variantFor(merchandiseId);
    const other = variantFor(pairedLines[0]?.merchandise?.id);
    const status = isMattress ? assessVariantPair(next, other) : assessVariantPair(other, next);
    if (pairedLines.length && (pairedLines.length !== 1 || pairedLines[0].quantity !== line.quantity || status !== "pass_exact_variant_geometry_and_size")) {
      throw fail("This option doesn’t match the mattress and base in your cart. Ask a showroom specialist to change the pair.", "SHOPPER_CART_PAIR_MISMATCH");
    }
  }

  if (isMattress || fittedBedding) {
    const projected = lines.map((entry) => ({ merchandiseId: entry.id === lineId ? merchandiseId : entry.merchandise?.id, quantity: entry.quantity }));
    const issue = showroomCartIssue(projected);
    if (issue) throw fail(issue, "SHOPPER_CART_PAIR_MISMATCH");
  }

  const selections = new Map(variant.selectedOptions?.map(({ name, value }) => [name.toLowerCase(), value]));
  const attributes = (line.attributes || []).map((entry) => {
    const key = entry.key.toLowerCase().replace(/^_/, "");
    const nextValue = ["setup size", "variant option", "pillow size"].includes(key)
      ? selections.get("size") : selections.get(key);
    return { key: entry.key, value: nextValue || entry.value };
  });
  const updated = await client.updateCartLines({ cartId, lines: [{ id: lineId, quantity: line.quantity, merchandiseId, attributes }] });
  await persistCart(identity, updated, options);
  return cartResponse(identity, updated, { restored: true });
}

module.exports = {
  applyShopperCartDiscount,
  changeShopperCartLineVariant,
  addShopperCartLines,
  clearShopperCart,
  removeShopperCartLines,
  replaceShopperCart,
  prepareShopperCheckout,
  resolveShopperCart,
  updateShopperCartLines,
  isExpiredCartError,
  validCartId,
  buildShopperCorrelationAttributes,
  SHOPPER_CORRELATION_ATTRIBUTE_KEYS,
};
