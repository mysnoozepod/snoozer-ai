import { configurationSize, geometryForVariant, productFor, variantFor, verifiedVariant } from "../../../../shared/merchandising.mjs";
import { confirmedPodTests } from "../../../../shared/sessionGuidance.mjs";
import { cartItemsToMutationLines, cartLinesDigest } from "./cartContract.mjs";

function podSelection(journey) {
  try { return JSON.parse(journey?.retainedPreferences?.preferredPodSetup?.value || "null"); }
  catch { return null; }
}

export function savedCheckoutProducts(journey) {
  if (journey?.visitStatus !== "active") return [];
  const fromPod = [podSelection(journey)?.productHandle,
    ...confirmedPodTests(journey).filter((test) => test.favorite).map((test) => test.productHandle)];
  const choices = journey.savedProducts || {};
  return [...new Set([...Object.keys(choices).filter((handle) => choices[handle] === true), ...fromPod])]
    .filter((handle) => handle && choices[handle] !== false && productFor(handle));
}

export function checkoutSuggestions(journey, catalog = [], cart = []) {
  const visit = journey?.visitStatus === "active" ? journey : null;
  const results = [];
  const rejected = new Set((visit?.rejectedProducts || [])
    .filter((item) => item.status !== "reconsidered").map((item) => item.handle));
  const alreadyInCart = new Set(cart.map((item) => item.handle));
  const mattressLines = cart.filter((item) => productFor(item.handle)?.category === "mattress");
  const sizes = [...new Set(mattressLines.map((item) => variantFor(item.merchandiseId)?.size).filter(Boolean))];
  const selection = podSelection(visit);
  const configuration = visit?.activeConfiguration;
  const motion = /^(?:half[_ -]split(?: motion)?|split head)$/i.test(configuration?.motionConfiguration || "") ? "half_split" : "";
  const savedSize = configuration?.size ? configurationSize(configuration.size, motion)
    : selection?.motion === "Split head" ? configurationSize(selection.size, "half_split") : "";
  const splitSizes = mattressLines.length
    ? sizes.filter((size) => /^Split Head /.test(size))
    : /^Split Head /.test(savedSize) ? [savedSize] : [];

  for (const size of splitSizes) {
    const hasSheets = cart.some((item) => {
      const variant = variantFor(item.merchandiseId);
      return productFor(item.handle)?.shopifyProductType === "Sheet Set" && variant?.size === size;
    });
    if (hasSheets) continue;
    const product = catalog.find((entry) => !rejected.has(entry.handle) &&
      productFor(entry.handle)?.shopifyProductType === "Sheet Set" &&
      entry.variants?.some((variant) =>
        geometryForVariant(variantFor(variant.id)) === "split_head" &&
        verifiedVariant({ definition: productFor(entry.handle), liveProduct: entry, liveVariant: variant, size })));
    if (product) results.push({ product, size, reason: "You chose " + size + ". Look for sheets that match your mattress." });
  }

  const profile = visit?.canonicalRecommendation?.normalizedAssessment || {};
  const assessment = visit?.assessmentContext || {};
  const position = String(assessment.sleepPosition || profile.position || "").toLowerCase();
  const painPoints = Array.isArray(assessment.painPoints) ? assessment.painPoints : profile.painPoints || [];
  const test = confirmedPodTests(visit).find((entry) => entry.completedAt);
  const pillow = catalog.find((entry) => entry.handle === "shoulder-zoned-gel-activedough-pillow" &&
    !alreadyInCart.has(entry.handle) && !rejected.has(entry.handle) &&
    entry.variants?.some((variant) => (variant.availableForSale ?? variant.available) === true));
  if (pillow && position.includes("side")) {
    const reason = painPoints.some((point) => /shoulder/i.test(point))
      ? "You sleep on your side and mentioned shoulder discomfort in your assessment."
      : test?.ratings.pressureRelief <= 2
        ? "You sleep on your side and rated pressure relief low during your Rest Test."
        : "You sleep on your side. Try this pillow and see how it supports your head and neck.";
    results.push({ product: pillow, reason });
  }
  return results.slice(0, 3);
}

export function checkoutReviewKey(cartId, items, pricing) {
  return JSON.stringify([
    cartId,
    cartLinesDigest(cartItemsToMutationLines(items)),
    [...(pricing?.codes || [])].sort(),
    pricing?.subtotal,
    pricing?.total,
  ]);
}
