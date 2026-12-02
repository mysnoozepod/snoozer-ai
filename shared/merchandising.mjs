import contract from "../data/merchandising-contract.v1.json" with { type: "json" };

const normalized = (value) => String(value ?? "").toLowerCase().trim().replace(/[’'“”"]/g, "").replace(/[-_\s]+/g, " ");
const productIds = new Map();
const references = new Map();
const variantIds = new Map();
for (const product of contract.products) {
  productIds.set(product.productGid, product);
  for (const value of [product.handle, product.title, product.manufacturer.model, ...product.manufacturer.aliases].filter(Boolean)) {
    const key = normalized(value);
    if (!references.has(key)) references.set(key, new Set());
    references.get(key).add(product);
  }
  for (const variant of product.variants) variantIds.set(variant.variantGid, { ...variant, productGid: product.productGid });
}
const baseRules = new Map(contract.compatibility.featureRules.map((rule) => [rule.productGid, rule]));
export const merchandising = contract;
export const revision = contract.revision;

export function productFor(reference) {
  if (productIds.has(reference)) return productIds.get(reference);
  const matches = references.get(normalized(reference));
  return matches?.size === 1 ? matches.values().next().value : null;
}

export function variantFor(id) {
  return variantIds.get(id) || null;
}

export function geometryForVariant(variant) {
  if (variant?.geometry === "standard") return "standard";
  if (variant?.geometry === "split_head" && /^Split Head /.test(variant.size)) return "split_head";
  if (variant?.geometry === "full_split" && variant.size === "Split King") return "split_king";
  if (variant?.geometry === "full_split" && variant.size === "Split Cal King") return "split_cal_king";
  return "unverified";
}

export function configurationSize(size, motionType = "none") {
  const label = String(size ?? "").trim().replace(/^half[- ]split\b/i, "Split Head")
    .replace(/^full[- ]split\b/i, "Split").replace(/California King/i, "Cal King");
  if (/^split |\bx\s*2\b/i.test(label)) return label;
  if (motionType === "half_split") return label ? `Split Head ${label}` : "";
  if (motionType === "full_split") return /^king$/i.test(label) ? "Split King" : /^cal king$/i.test(label) ? "Split Cal King" : "";
  return label;
}

export function setupGeometry(exactSize) {
  if (!exactSize || /^split cal king$|\bx\s*2\b/i.test(exactSize)) return "unverified";
  if (/^split head /i.test(exactSize)) return "split_head";
  if (/^split king$/i.test(exactSize)) return "split_king";
  return /^split /i.test(exactSize) ? "unverified" : "standard";
}

export function motionBasesFor(geometry) {
  return contract.compatibility.featureRules.filter((rule) => rule.supportedGeometries.includes(geometry));
}

export function assessVariantPair(mattress, base, { mattressAvailable = true, baseAvailable = true } = {}) {
  const mattressGeometry = geometryForVariant(mattress);
  const baseGeometry = geometryForVariant(base);
  const rule = baseRules.get(base?.productGid);
  if (!["standard", "split_head", "split_king"].includes(mattressGeometry)) return "hold_unapproved_or_unverified_mattress_geometry";
  if (!rule?.supportedGeometries.includes(mattressGeometry)) return "reject_incompatible_base_model";
  if (mattressGeometry !== baseGeometry) return "reject_variant_geometry_mismatch";
  if (mattress.size !== base.size) return "reject_bed_size_mismatch";
  if (!mattressAvailable || !baseAvailable) return "reject_currently_unavailable";
  return "pass_exact_variant_geometry_and_size";
}

export function resolveModelPair(mattress, baseProduct) {
  const geometry = geometryForVariant(mattress);
  if (!["standard", "split_head", "split_king"].includes(geometry)) {
    return { status: "hold_unapproved_or_unverified_mattress_geometry", variants: [] };
  }
  if (!baseRules.get(baseProduct?.productGid)?.supportedGeometries.includes(geometry)) {
    return { status: "reject_incompatible_base_model", variants: [] };
  }
  const variants = baseProduct.variants.filter((entry) => assessVariantPair(mattress, variantFor(entry.variantGid)) === "pass_exact_variant_geometry_and_size");
  return {
    status: variants.length === 1 ? "resolve_exact_base_variant" : variants.length ? "hold_ambiguous_base_variants" : "hold_no_exact_base_variant",
    variants,
  };
}

export function verifiedVariant({ definition, liveProduct, liveVariant, size }) {
  const known = variantFor(liveVariant?.id);
  return Boolean(definition && liveProduct?.id === definition.productGid && liveProduct?.handle === definition.handle &&
    (liveVariant?.availableForSale ?? liveVariant?.available) === true && known?.productGid === definition.productGid &&
    normalized(known.size) === normalized(size) &&
    (liveVariant.selectedOptions || []).some((option) => normalized(option.name) === "size" && normalized(option.value) === normalized(known.size)));
}

export function resolveMerchandisingVariant(product, category, size, motionType) {
  const definition = productFor(product?.handle);
  if (!definition || !["mattress", "adjustable_base"].includes(category)) return null;
  const requestedOption = configurationSize(size, motionType);
  const geometry = setupGeometry(requestedOption);
  const result = { category, requestedOption, availableOptions: definition.variants.map((variant) => variant.size) };
  const expected = { half_split: "split_head", full_split: "split_king", standard: "standard" }[motionType];
  if (expected && geometry !== expected) return { ...result, ok: false, reason: "GEOMETRY_MISMATCH" };
  if (category === "adjustable_base" && !motionBasesFor(geometry).some((base) => base.productGid === definition.productGid)) {
    return { ...result, ok: false, reason: "GEOMETRY_INCOMPATIBLE" };
  }
  const option = definition.variants.find((v) => normalized(v.size) === normalized(requestedOption) && geometryForVariant(v) === geometry);
  if (!option) return { ...result, ok: false, reason: "EXACT_OPTION_NOT_FOUND" };
  const entries = product.variants;
  const variants = Array.isArray(entries) ? entries : entries?.nodes || entries?.edges?.map((edge) => edge.node) || [];
  const liveVariant = variants.find((v) => v.id === option.variantGid);
  if (!verifiedVariant({ definition, liveProduct: product, liveVariant, size: requestedOption })) {
    return { ...result, ok: false, reason: "EXACT_OPTION_UNAVAILABLE" };
  }
  return { ...result, ok: true, variant: liveVariant, variantId: liveVariant.id, actualOption: option.size };
}

export function essentialsCategory(product) {
  if (product.category === "pillow") return "pillows";
  if (product.category !== "bedding") return null;
  return product.shopifyProductType === "Mattress Protector" ? "protectors" : "sheets_bedding";
}

export function showroomProduct(product) {
  const rule = baseRules.get(product.productGid);
  const info = product.merchandising;
  const mattress = product.category === "mattress";
  const family = info.dualComfortCapable ? "dual" : /foam/i.test(info.construction || "") ? "foam" : mattress ? "hybrid" : rule ? "adjustable" : product.category;
  return {
    handle: product.handle, title: product.title, productGid: product.productGid,
    catalogType: rule ? "base" : product.category, family, active: true,
    shopifyPath: `/products/${product.handle}`, recommendable: mattress, podBuilderEligible: mattress || Boolean(rule),
    manufacturer: product.manufacturer, role: product.productRole.primary,
    attributes: {
      ...(mattress ? { dualComfort: Boolean(info.dualComfortCapable), preferredForPartnerSleep: Boolean(info.dualComfortCapable), construction: info.construction, feelLabel: info.feelLabel || null, heightInches: info.heightInches } : {}),
      ...(rule ? { supportsMotion: true, ...rule.features, compatibleGeometries: rule.supportedGeometries } : {}),
      supportedSizes: [...new Set(product.variants.map((v) => v.size).filter(Boolean))],
    },
  };
}

export function showroomPod(pod) {
  const mattress = productIds.get(pod.mattress.productGid);
  const base = productIds.get(pod.base?.productGid);
  const defaultMotionKey = pod.geometry === "split_head" ? "half_split" : pod.geometry === "split_king" ? "full_split" : base ? "standard" : "none";
  const display = {
    size: pod.displaySize,
    baseLabel: base?.title || "Mattress only",
    motionLabel: { half_split: "Split Head Motion", full_split: "Split King Motion", standard: "Standard Motion", none: "No Motion" }[defaultMotionKey],
    firmnessLabels: pod.firmnessLabels,
  };
  return {
    podId: pod.podId.replace(/^pod-/, ""), name: `SnoozePod ${pod.podId.replace(/^pod-/, "")}`, active: true,
    mattressHandle: mattress.handle, mattressTitle: mattress.title, mattressProductGid: mattress.productGid, mattressVariantGid: pod.mattress.variantGid,
    baseHandle: base?.handle || null, baseProductGid: base?.productGid || null, baseVariantGid: pod.base?.variantGid || null,
    baseTypeKey: base ? "adjustable" : "none", hasAdjustableBase: Boolean(base), defaultSize: pod.displaySize, defaultMotionKey,
    displayedIn: display, geometry: pod.geometry, quoteReadiness: pod.quoteReadiness,
    eligibility: { sizes: showroomProduct(mattress).attributes.supportedSizes },
    tags: [...(mattress.merchandising.dualComfortCapable ? ["dual_comfort", "partner_friendly"] : []), ...(base ? ["adjustable"] : [])],
  };
}

export const showroomProducts = contract.products.map(showroomProduct);
export const showroomPods = contract.pods.map(showroomPod);

export function productFacts(reference) {
  const product = productFor(reference);
  if (!product) return null;
  const attributes = product.merchandising;
  const rule = baseRules.get(product.productGid);
  const facts = [`Product type: ${product.shopifyProductType}`];
  if (attributes.construction) facts.push(`Construction: ${attributes.construction}`);
  if (attributes.heightInches) facts.push(`Height: ${attributes.heightInches} inches`);
  if (attributes.feelLabel) facts.push(`Recorded feel: ${attributes.feelLabel}`);
  if (attributes.dualComfortCapable) facts.push("Dual Comfort allows separate feel choices; exact per-side order mapping is pending.");
  if (rule) {
    facts.push(`Massage: ${rule.features.massage ? "included" : "unavailable"}`);
    facts.push(`Head tilt: ${rule.features.headTilt ? "included" : "unavailable"}; head tilt is distinct from ordinary head elevation.`);
    facts.push(rule.supportedGeometries.includes("split_head")
      ? "Required for Split Head mattresses; incompatible with standard and Split King mattresses."
      : "Model supports standard and Split King mattresses; incompatible with Split Head mattresses. An exact orderable Split King setup requires a verified component mapping.");
  }
  const format = { fill_material: "Recorded fill material", loft_options: "Recorded loft options", thickness_inches: "Thickness in inches", furniture_type: "Furniture type", warmth_category: "Warmth category", color_options: "Recorded color options", split_geometry: "Recorded fitted geometries" };
  for (const {key, value} of attributes.technicalAttributes || []) {
    if (format[key] && value) facts.push(`${format[key]}: ${value}`);
  }
  return { handle: product.handle, productGid: product.productGid, status: "verified_fact", sourceKey: `merchandising:${revision}`, facts };
}
