const { merchandising, productFor, variantFor, geometryForVariant, setupGeometry, assessVariantPair } = require("../shared/merchandising.mjs");

const catalogProducts = new Map(merchandising.products.map((product) => [product.productGid, product]));
const folded = (value) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");

function inspectShopifyVariant(definition, variantId, liveProduct) {
  if (!variantId) return { status: "mapping_missing" };
  const expected = variantFor(variantId);
  if (!definition || expected?.productGid !== definition.productGid) return { status: "mapping_mismatch" };
  if (!liveProduct) return { status: "shopify_product_unverified" };
  if (liveProduct.id !== definition.productGid || liveProduct.handle !== definition.handle) return { status: "mapping_mismatch" };
  const variant = liveProduct.variants?.find((entry) => entry.id === variantId);
  if (!variant) return { status: "shopify_variant_unverified" };
  const size = variant.selectedOptions?.find((option) => folded(option.name) === "size")?.value;
  if (folded(size) !== folded(expected.size)) return { status: "mapping_mismatch" };
  const available = variant.availableForSale ?? variant.available;
  if (available === false) return { status: "unavailable" };
  if (available !== true) return { status: "availability_unverified" };
  return { status: "available", variant };
}

function isFittedBedding(product) {
  return ["Sheet Set", "Mattress Protector"].includes(product?.shopifyProductType);
}

function showroomDisplayComponents(podId) {
  const evidence = merchandising.compatibility.historicalCartEvidence?.find((entry) => entry.podId === podId);
  return (evidence?.shopifyAcceptedComponents || []).map((entry) => ({ ...entry, handle: catalogProducts.get(entry.productGid)?.handle }));
}

function fitsBeddingSize(bedding, mattressSize, geometry) {
  return Boolean(geometry && geometry !== "unverified" && (geometryForVariant(bedding) === geometry || (geometry === "split_king" && bedding?.geometry === "full_split")) &&
    folded(bedding?.size).replace(/\s*\(2pc\)$/, "").split(/\s*\/\s*/).includes(folded(mattressSize)));
}

function fittedBeddingTruth(liveProduct, size) {
  const product = productFor(liveProduct?.handle);
  if (!size || !isFittedBedding(product)) return null;
  const fit = product.variants.filter((variant) => fitsBeddingSize(variant, size, setupGeometry(size)));
  const checks = fit.map(({ variantGid }) => inspectShopifyVariant(product, variantGid, liveProduct));
  const options = checks.flatMap(({ variant }) => variant ? [{
    variantId: variant.id,
    selectedOptions: variant.selectedOptions,
    price: variant.price?.amount ?? variant.price ?? null,
    currencyCode: variant.price?.currencyCode ?? variant.currencyCode ?? null,
  }] : []);
  if (options.length) return { size, status: "available", options };
  const status = !fit.length ? "no_verified_fit" : checks.every((check) => check.status === "unavailable") ? "unavailable" : "unverified";
  return { size, status, options };
}

function reconcileShowroomDisplays(products) {
  const liveByHandle = new Map(products.map((product) => [product.handle, product]));
  function inspectComponent(component) {
    const definition = catalogProducts.get(component.productGid);
    const { status } = inspectShopifyVariant(definition, component.variantGid, liveByHandle.get(definition?.handle));
    return { handle: definition?.handle ?? null, variantId: component.variantGid ?? null, status };
  }
  return merchandising.pods.map((pod) => {
    const displayComponents = showroomDisplayComponents(pod.podId);
    const mattress = inspectComponent(pod.mattress);
    const base = pod.base ? inspectComponent(pod.base) : null;
    const components = base ? [mattress, base] : [mattress];
    const issues = components.map(({ status }) => status).filter((status) => status !== "available");
    const mattressDefinition = catalogProducts.get(pod.mattress.productGid);
    if (mattressDefinition?.merchandising.configurationReadiness === "PENDING_VENDOR_CONFIGURATION_MAP") {
      issues.push("comfort_fulfillment_mapping_pending");
    }
    if (base && !issues.includes("mapping_missing") &&
      assessVariantPair(variantFor(mattress.variantId), variantFor(base.variantId)) !== "pass_exact_variant_geometry_and_size") {
      issues.push("incompatible_display_components");
    }
    return {
      podId: pod.podId, displaySize: pod.displaySize, geometry: pod.geometry,
      firmnessLabels: pod.firmnessLabels, mattress, base, quoteReadiness: pod.quoteReadiness,
      ...(displayComponents.length ? { componentPricing: displayComponents.map((entry) => ({
        handle: entry.handle, size: entry.option, quantity: entry.quantity,
        status: inspectShopifyVariant(catalogProducts.get(entry.productGid), entry.variantGid, liveByHandle.get(entry.handle)).status,
      })) } : {}),
      variantPairStatus: issues.length ? "held" : "live_variants_verified",
      issues: [...new Set(issues)],
    };
  });
}

function showroomCartIssue(lines, { shopifyCart = false } = {}) {
  const known = [];
  for (const line of lines) {
    const live = line.merchandise;
    if (shopifyCart && live?.availableForSale === false) return "A product in your cart is no longer available. Review your cart before continuing.";
    const variant = variantFor(live?.id || line.merchandiseId);
    const product = catalogProducts.get(variant?.productGid) || productFor(live?.product?.handle);
    if (!product) continue;
    if (shopifyCart && live?.availableForSale !== true) return "Availability for a product in your cart needs verification before checkout.";
    if (!variant || (live?.product && (live.product.id !== product.productGid || live.product.handle !== product.handle))) {
      return "A product option in your cart needs verification before checkout.";
    }
    if (product.merchandising.configurationReadiness === "PENDING_VENDOR_CONFIGURATION_MAP") {
      return "The exact per-side comfort order configuration still needs showroom verification.";
    }
    known.push({ variant, product, quantity: line.quantity });
  }

  const mattresses = known.filter(({ product }) => product.category === "mattress");
  const bases = known.filter(({ product }) => product.category === "adjustable_base");
  if (mattresses.length === 1 && bases.length === 1) {
    const [mattress] = mattresses;
    const [base] = bases;
    if (assessVariantPair(mattress.variant, base.variant) !== "pass_exact_variant_geometry_and_size" ||
        mattress.quantity !== base.quantity) {
      return "The selected mattress and motion-base variants do not form a verified configuration.";
    }
  }
  if (shopifyCart && mattresses.length && bases.length && bases.some((base) =>
    !mattresses.some((mattress) => assessVariantPair(mattress.variant, base.variant) === "pass_exact_variant_geometry_and_size"))) {
    return "A motion base in your cart does not match any of the selected mattresses.";
  }

  const bedding = known.filter(({ product }) => isFittedBedding(product));
  if (mattresses.length && bedding.some(({ variant }) => !mattresses.some(({ variant: mattress }) =>
    fitsBeddingSize(variant, mattress.size, geometryForVariant(mattress))))) {
    return "The fitted bedding does not match the size and split style of the selected mattress.";
  }
  return null;
}

module.exports = { fittedBeddingTruth, inspectShopifyVariant, isFittedBedding, reconcileShowroomDisplays, showroomCartIssue, showroomDisplayComponents };
