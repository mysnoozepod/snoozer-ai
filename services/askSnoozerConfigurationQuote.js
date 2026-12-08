const { loadShowroomManifest } = require("./showroomManifest");
const { inspectShopifyVariant, showroomDisplayComponents } = require("./showroomProductTruth");
const { savedComfortSelection } = require("../shared/sessionGuidance.mjs");
const { configurationSize, motionBasesFor, productFor, setupGeometry, geometryForVariant } = require("../shared/merchandising.mjs");
const {
  COMMERCE_CONFIGURATION_VERSION,
  resolveApprovedVariant,
  setupSizeForSelection,
} = require("./commerceConfigurationResolver");

const PRODUCT_VARIANT_GID = /^gid:\/\/shopify\/ProductVariant\/[^\s/?#]+$/;
const CONFIGURATION_QUOTE_VERSION = "2.0.0";

function clean(value) {
  return String(value == null ? "" : value).trim();
}

function unique(values = []) {
  return [...new Set(values.map((value) => clean(value).toLowerCase()).filter(Boolean))];
}

function productTitle(handle = "", manifest = loadShowroomManifest()) {
  const product = (manifest?.products || []).find((item) => clean(item?.handle) === clean(handle));
  return clean(product?.title || handle)
    .replace(/(\d+)\s*["”]/g, "$1-inch")
    .replace(/\s+mattress$/i, " Mattress");
}

function variantPrice(variant = {}) {
  const raw = variant?.price?.amount ?? variant?.price;
  const amount = raw == null || raw === "" ? NaN : Number(raw);
  return Number.isFinite(amount) ? amount : null;
}

function variantCurrency(variant = {}, product = {}) {
  return clean(
    variant?.price?.currencyCode ||
      variant?.currencyCode ||
      product?.priceRange?.currencyCode ||
      product?.priceRange?.minVariantPrice?.currencyCode ||
      "USD"
  );
}

function productDefinition(handle, manifest = loadShowroomManifest()) {
  return (manifest?.products || []).find(
    (item) => item?.active !== false && clean(item?.handle).toLowerCase() === clean(handle).toLowerCase()
  ) || null;
}

function resolveConfigurationCompatibility({
  mattressHandle = "",
  baseHandle = "",
  motionKey = "none",
  size = "",
  manifest = loadShowroomManifest(),
} = {}) {
  const mattress = productDefinition(mattressHandle, manifest);
  const base = baseHandle ? productDefinition(baseHandle, manifest) : null;
  if (!mattress || mattress.catalogType !== "mattress") {
    return { status: "unresolved", reason: "mattress_not_approved" };
  }
  if (mattress.productGid) {
    const selection = configurationSize(size, motionKey);
    const geometry = setupGeometry(selection);
    if (!selection || geometry === "unverified") return { status: "unresolved", reason: "size_geometry_unverified" };
    const expected = { half_split: "split_head", full_split: "split_king", standard: "standard" }[motionKey];
    if (expected && geometry !== expected) return { status: "incompatible", reason: "size_motion_conflict" };
    const allowedBases = motionBasesFor(geometry);
    if (!baseHandle && geometry === "split_head") {
      return { status: "incompatible", reason: "split_head_requires_motion_base", requiredBaseHandle: allowedBases[0].handle };
    }
    if (baseHandle && !allowedBases.some((rule) => rule.productGid === base?.productGid)) {
      return { status: "incompatible", reason: "base_geometry_incompatible", compatibleBaseHandles: allowedBases.map((rule) => rule.handle) };
    }
    const exact = (id) => productFor(id)?.variants.some((v) =>
      v.size?.toLowerCase() === selection.toLowerCase() && geometryForVariant(v) === geometry);
    if (!exact(mattress.productGid) || (base && !exact(base.productGid))) {
      return { status: "unresolved", reason: "exact_component_mapping_unverified" };
    }
    return { status: base ? "compatible" : "not_applicable", reason: base ? "approved_motion_pairing" : "mattress_only" };
  }
  if (!baseHandle) return { status: "not_applicable", reason: "mattress_only" };
  if (!base || base.catalogType !== "base") {
    return { status: "unresolved", reason: "base_not_approved" };
  }

  const mode = (manifest?.assessmentSchema?.motionModes || []).find(
    (item) => clean(item?.key) === clean(motionKey || "none")
  );
  if (!mode) return { status: "unresolved", reason: "motion_mode_not_approved" };
  if (size && Array.isArray(mode.allowedSizes) && !mode.allowedSizes.includes(size)) {
    return { status: "incompatible", reason: "motion_size_not_supported" };
  }
  if (mode.requiresBaseType && clean(base.family) !== clean(mode.requiresBaseType)) {
    return { status: "incompatible", reason: "motion_requires_different_base" };
  }
  if (mode.requiresDualComfort && mattress?.attributes?.dualComfort !== true) {
    return { status: "incompatible", reason: "split_motion_requires_dual_comfort" };
  }
  if (clean(motionKey) !== "none" && base?.attributes?.supportsMotion !== true) {
    return { status: "incompatible", reason: "base_does_not_support_motion" };
  }
  if (["half_split", "full_split"].includes(clean(motionKey)) && base?.attributes?.supportsSplitMotion !== true) {
    return { status: "incompatible", reason: "base_does_not_support_split_motion" };
  }
  return {
    status: "compatible",
    reason: base?.attributes?.supportsMotion === true ? "approved_motion_pairing" : "standard_foundation",
  };
}

function buildQuoteProduct(product = {}, {
  size = "",
  motionKey = "none",
  category = "mattress",
  setupSize = "",
  manifest = loadShowroomManifest(),
} = {}) {
  const definition = productDefinition(product?.handle, manifest);
  if (!definition) return null;
  const resolution = resolveApprovedVariant({
    product,
    category,
    setupSize: setupSize || setupSizeForSelection(size),
    motionType: motionKey || "standard",
    requestedOption: category === "mattress" ? size : "",
  });
  if (!resolution.ok) return null;
  const variant = resolution.variant;
  const price = variantPrice(variant);
  const variantId = clean(resolution.variantId || variant?.id);
  if (!Number.isFinite(price) || !PRODUCT_VARIANT_GID.test(variantId)) return null;
  return {
    handle: clean(product.handle).toLowerCase(),
    title: productTitle(product.handle, manifest),
    productId: clean(product.id),
    variantId,
    variantTitle: clean(variant.title),
    selectedOptions: Array.isArray(variant.selectedOptions) ? variant.selectedOptions : [],
    size,
    motionKey: motionKey || null,
    price,
    currencyCode: variantCurrency(variant, product),
    available: true,
    imageUrl: clean(
      variant?.image?.url || product?.imageUrl || product?.image?.url || product?.images?.[0]?.url
    ) || null,
  };
}

async function quoteDisplayComponents({ mattressHandle, baseHandle, size, motionKey, fetchProductsByHandles, manifest, comfortSelection }) {
  if (motionKey !== "full_split" || configurationSize(size, motionKey) !== "Split King") return null;
  const components = showroomDisplayComponents("pod-5");
  if (components.length !== 2 || !components.some((entry) => entry.role === "mattress" && entry.handle === mattressHandle) ||
    !components.some((entry) => entry.role === "adjustable-base" && entry.handle === baseHandle)) return null;
  let products;
  try {
    const result = await fetchProductsByHandles({ handles: [mattressHandle, baseHandle], lite: false });
    products = Array.isArray(result?.items) ? result.items : null;
  } catch {
    products = null;
  }
  const items = components.flatMap((component) => {
    const live = products?.find((item) => item.handle === component.handle);
    const check = inspectShopifyVariant(productFor(component.handle), component.variantGid, live);
    const variant = check.variant;
    const price = variant && variantPrice(variant);
    if (!variant || !Number.isFinite(price)) return [];
    return [{ handle: component.handle, title: productTitle(component.handle, manifest), variantId: variant.id,
      size: component.option, quantity: component.quantity, price, currencyCode: variantCurrency(variant, live) }];
  });
  const currencies = unique(items.map((item) => item.currencyCode));
  const ok = items.length === components.length && currencies.length === 1;
  return { version: CONFIGURATION_QUOTE_VERSION, status: ok ? "component_quote" : "partial", ok, cartReady: false,
    productHandle: mattressHandle, baseHandle, size: "Split King", motionKey, podId: "pod-5", items,
    subtotal: ok ? items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0) / 100 : null,
    currencyCode: items[0]?.currencyCode || null, liveCommerceStatus: products ? "shopify_responded" : "shopify_unverified",
    ...(comfortSelection ? { comfortSelection } : {}),
    compatibility: { status: "compatible", reason: "recorded_split_king_components" },
    missing: ["verified_comfort_configuration", ...components.filter((entry) => !items.some((item) => item.handle === entry.handle)).map((entry) => `variant:${entry.handle}`)],
  };
}

async function quoteConfiguration({
  mattressHandle = "",
  baseHandle = "",
  size = "",
  motionKey = "none",
  fetchProductsByHandles,
  confirmedConfiguration,
  manifest = loadShowroomManifest(),
} = {}) {
  const normalizedMattress = productFor(mattressHandle)?.handle || clean(mattressHandle).toLowerCase();
  const normalizedBase = productFor(baseHandle)?.handle || clean(baseHandle).toLowerCase();
  const normalizedMotion = clean(motionKey || (normalizedBase ? "standard" : "none")).toLowerCase();
  const comfortSelection = savedComfortSelection(confirmedConfiguration, normalizedMattress);
  const missing = [];
  if (!normalizedMattress) missing.push("product");
  if (!clean(size)) missing.push("size");
  if (missing.length) {
    return {
      version: CONFIGURATION_QUOTE_VERSION,
      productHandle: normalizedMattress || null,
      baseHandle: normalizedBase || null,
      size: clean(size) || null,
      motionKey: normalizedMotion,
      status: "partial",
      ok: false,
      missing,
      items: [],
      subtotal: null,
      currencyCode: "USD",
      cartReady: false,
      ...(comfortSelection ? { comfortSelection } : {}),
      compatibility: { status: "unresolved", reason: "configuration_incomplete" },
    };
  }

  const componentQuote = await quoteDisplayComponents({ mattressHandle: normalizedMattress, baseHandle: normalizedBase,
    size: clean(size), motionKey: normalizedMotion, fetchProductsByHandles, manifest, comfortSelection });
  if (componentQuote) return componentQuote;

  const compatibility = resolveConfigurationCompatibility({
    mattressHandle: normalizedMattress,
    baseHandle: normalizedBase,
    motionKey: normalizedMotion,
    size: clean(size),
    manifest,
  });
  if (compatibility.status === "incompatible" || compatibility.status === "unresolved") {
    return {
      version: CONFIGURATION_QUOTE_VERSION,
      productHandle: normalizedMattress,
      baseHandle: normalizedBase || null,
      size: clean(size),
      motionKey: normalizedMotion,
      status: compatibility.status,
      ok: false,
      missing: [],
      items: [],
      subtotal: null,
      currencyCode: "USD",
      cartReady: false,
      ...(comfortSelection ? { comfortSelection } : {}),
      compatibility,
    };
  }

  const handles = unique([normalizedMattress, normalizedBase]);
  let fetched = [];
  let shopifyVerified = false;
  try {
    const result = typeof fetchProductsByHandles === "function"
      ? await fetchProductsByHandles({ handles, lite: false })
      : null;
    shopifyVerified = Array.isArray(result?.items);
    fetched = shopifyVerified ? result.items : [];
  } catch {
    fetched = [];
  }
  const byHandle = new Map(fetched.map((product) => [clean(product?.handle).toLowerCase(), product]));
  const setupSize = setupSizeForSelection(size);
  const exactSize = configurationSize(size, normalizedMotion);
  const componentChecks = handles.flatMap((handle) => {
    const definition = productFor(handle);
    if (!definition) return [];
    const option = definition.variants.find((variant) => variant.size?.toLowerCase() === exactSize.toLowerCase() &&
      geometryForVariant(variant) === setupGeometry(exactSize));
    const { status } = inspectShopifyVariant(definition, option?.variantGid, byHandle.get(handle));
    return [{ handle, status }];
  });
  const items = [];
  const mattress = buildQuoteProduct(byHandle.get(normalizedMattress), {
    size: clean(size), setupSize, motionKey: normalizedMotion, category: "mattress", manifest,
  });
  if (mattress) items.push(mattress);
  if (normalizedBase) {
    const base = buildQuoteProduct(byHandle.get(normalizedBase), {
      size: clean(size), setupSize, motionKey: normalizedMotion, category: "adjustable_base", manifest,
    });
    if (base) items.push(base);
  }
  const unresolvedHandles = handles.filter((handle) => !items.some((item) => item.handle === handle));
  const currencies = unique(items.map((item) => item.currencyCode));
  const needsComfortMapping = productFor(normalizedMattress)?.merchandising.configurationReadiness === "PENDING_VENDOR_CONFIGURATION_MAP";
  const ok = !unresolvedHandles.length && items.length === handles.length && currencies.length === 1 && !needsComfortMapping;
  return {
    version: CONFIGURATION_QUOTE_VERSION,
    configurationContractVersion: COMMERCE_CONFIGURATION_VERSION,
    liveCommerceStatus: shopifyVerified ? "shopify_responded" : "shopify_unverified",
    ...(componentChecks.length ? { componentChecks } : {}),
    status: ok ? "complete" : "partial",
    ok,
    size: clean(size),
    setupSize,
    motionKey: normalizedMotion,
    baseHandle: normalizedBase || null,
    productHandle: normalizedMattress,
    items,
    subtotal: ok ? items.reduce((sum, item) => sum + item.price, 0) : null,
    currencyCode: currencies[0] || "USD",
    ...(comfortSelection ? { comfortSelection } : {}),
    missing: [...unresolvedHandles.map((handle) => `variant:${handle}`), ...(needsComfortMapping ? ["verified_comfort_configuration"] : [])],
    compatibility,
    cartReady: ok && items.every((item) => PRODUCT_VARIANT_GID.test(item.variantId)),
  };
}

function buildCartAction(quote = {}) {
  if (!quote?.ok || !quote?.cartReady || !Array.isArray(quote?.items) || !quote.items.length) return null;
  const lines = quote.items.map((item) => ({
    merchandiseId: item.variantId,
    variantId: item.variantId,
    quantity: 1,
    handle: item.handle,
    title: item.title,
    imageUrl: item.imageUrl,
    unitPrice: item.price,
    selectedOptions: item.selectedOptions,
  }));
  if (lines.some((line) => !PRODUCT_VARIANT_GID.test(clean(line.merchandiseId)))) return null;
  return {
    type: "add_to_cart",
    label: lines.length > 1 ? "Add complete setup" : `Add ${lines[0].title}`,
    payload: {
      scope: lines.length > 1 ? "bundle" : "product",
      title: lines.length > 1 ? "Complete setup" : lines[0].title,
      itemCount: lines.length,
      lines,
    },
  };
}

module.exports = {
  CONFIGURATION_QUOTE_VERSION,
  PRODUCT_VARIANT_GID,
  buildCartAction,
  buildQuoteProduct,
  quoteConfiguration,
  resolveConfigurationCompatibility,
};
