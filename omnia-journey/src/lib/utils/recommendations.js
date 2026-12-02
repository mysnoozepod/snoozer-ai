import { api } from "@/lib/api";
import { productFor, showroomProducts, showroomPods, motionBasesFor, revision } from "../../../../shared/merchandising.mjs";

const mattresses = showroomProducts.filter((product) => product.catalogType === "mattress");
const foam = mattresses.find((product) => product.family === "foam");
const hybrid = mattresses.find((product) => product.family === "hybrid");
const dual = mattresses.filter((product) => product.family === "dual");
export const HANDLES = {
  mattresses: { dualComfort: dual[0].handle, hybrid: hybrid.handle, foam: foam.handle, dual14: dual[1].handle },
  bases: { adjustable: motionBasesFor("standard")[0].handle },
};

/* ─────────────────────────────────────────────
   Canonical dropdown options
───────────────────────────────────────────── */

// Size options (order matters)
export const SIZE_OPTIONS = ["Twin", "Twin XL", "Full", "Queen", "King", "Cal King"];

// Base options
export const BASE_OPTIONS_DATA = [
  { key: "none", label: "No Base", handle: null },
  { key: "adjustable", label: "Adjustable Base", handle: HANDLES.bases.adjustable },
];

export const BASE_OPTIONS_UI = BASE_OPTIONS_DATA.map((b) => ({
  value: b.key,
  label: b.label,
}));

// Mattress options
export const MATTRESS_OPTIONS_DATA = mattresses.map((product) => ({
  key: product.handle, handle: product.handle, label: product.title,
}));

export const MATTRESS_OPTIONS_UI = MATTRESS_OPTIONS_DATA.map((m) => ({
  value: m.key,
  label: m.label,
}));

// Motion options (UI labels)
export const MOTION_TYPES_UI = [
  { value: "standard", label: "Standard" },
  { value: "half_split", label: "Half Split" },
  { value: "full_split", label: "Full Split" },
];

export const MOTION_OPTIONS_LEGACY = [
  "No Motion",
  "Standard Motion",
  "Half Split Motion",
  "Full Split Motion",
];

export const DUAL_COMFORT_OPTIONS = ["Soft", "Medium Soft", "Medium Firm", "Firm"];

/* ─────────────────────────────────────────────
   Utilities
───────────────────────────────────────────── */
export const lower = (v) => String(v || "").toLowerCase().trim();
export const pick = (v) => String(v || "").trim();
const isYes = (v) => {
  const s = lower(v);
  return s === "yes" || s === "true" || s === "partner" || s === "shared" || s === "share";
};

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function includesAny(value, terms = []) {
  const v = lower(value);
  return terms.some((term) => v.includes(lower(term)));
}

function firstNonEmpty(...values) {
  for (const value of values) {
    const s = pick(value);
    if (s) return s;
  }
  return "";
}

function normalizeSize(size) {
  const s = pick(size);
  return SIZE_OPTIONS.includes(s) ? s : "";
}

function normalizeFirmness(value) {
  const v = lower(value);
  if (v.includes("firm")) return "firm";
  if (v.includes("soft")) return "soft";
  if (v.includes("medium")) return "medium";
  return "medium";
}

function normalizePosition(value) {
  const v = lower(value);
  if (v.includes("side")) return "side";
  if (v.includes("back")) return "back";
  if (v.includes("stomach")) return "stomach";
  if (v.includes("combo")) return "combo";
  return "side";
}

function normalizeMotionMode(value) {
  const v = lower(value);

  if (v.includes("full split")) return "Full Split Motion";
  if (v.includes("half split")) return "Half Split Motion";
  if (v.includes("standard")) return "Standard Motion";
  if (v.includes("no motion")) return "No Motion";
  if (v.includes("split")) return "Half Split Motion";

  return "";
}

function normalizeBaseType(value) {
  const v = lower(value);
  if (v.includes("adjust")) return "adjustable";
  if (v.includes("platform")) return "platform";
  if (v.includes("storage")) return "storage";
  return "none";
}

export function isDualComfortHandle(handle) {
  return productFor(handle)?.merchandising.dualComfortCapable === true || /dual.*comfort/i.test(handle || "");
}
function mattressTypeFromHandle(handle) {
  return productFor(handle)?.handle || "";
}
function mattressFamilyFromHandle(handle) {
  return mattresses.find((product) => product.handle === handle)?.family || "unknown";
}
function mattressLabelFromHandle(handle) {
  return productFor(handle)?.title || "Mattress";
}
function baseTypeFromHandle(handle) {
  return productFor(handle)?.category === "adjustable_base" ? "adjustable" : "none";
}

function motionTypeFromDisplay(motion) {
  const m = lower(motion);
  if (m.includes("full split") || m.includes("split king")) return "full_split";
  if (m.includes("half split") || m.includes("split head")) return "half_split";
  return "standard";
}

function inStoreSizeLine({ size, motion } = {}) {
  const s = pick(size) || "—";
  const m = lower(motion);
  if (m.includes("half split") && !/^split head/i.test(s)) return `Split Head ${s}`;
  if (m.includes("full split") && !/^split king/i.test(s)) return `Split ${s}`;
  return s;
}

function stripLegacyLocalImageFields(pod) {
  const next = { ...(pod || {}) };

  delete next.image;
  delete next.imageUrl;
  delete next.image_url;
  delete next.mattressImage;
  delete next.mattressImageUrl;
  delete next.mattress_image;

  return next;
}

/* ─────────────────────────────────────────────
   Selection → Handle helpers
───────────────────────────────────────────── */
export function getMattressHandleForType(mattressType) {
  const key = pick(mattressType);
  const found = MATTRESS_OPTIONS_DATA.find((m) => m.key === key);
  return found?.handle || null;
}

export function getBaseHandleForType(baseType) {
  const key = pick(baseType);
  const found = BASE_OPTIONS_DATA.find((b) => b.key === key);
  return found?.handle || null; // "none" returns null
}

/* ─────────────────────────────────────────────
   Motion helpers
───────────────────────────────────────────── */
export function allowedMotionTypesForSize(size) {
  const s = pick(size);
  if (s === "King") return ["standard", "half_split", "full_split"];
  if (s === "Queen" || s === "Cal King") return ["standard", "half_split"];
  return ["standard"];
}

export function isSplitMotionType(motionType) {
  return motionType === "half_split" || motionType === "full_split";
}

/**
 * Core resolver: turns a shopper selection into real product handles.
 * Deterministic: no guesswork beyond defined rules.
 */
export function resolvePodSelectionToHandles(pod, selection = {}) {
  const warnings = [];

  const fallbackSize =
    normalizeSize(selection.size) ||
    normalizeSize(pod?.displayedIn?.size) ||
    normalizeSize(pod?.meta?.size) ||
    "Queen";

  const fallbackBaseType =
    pick(selection.baseType) ||
    pick(pod?.baseType) ||
    baseTypeFromHandle(pod?.baseHandle) ||
    "none";

  const fallbackMotionType =
    pick(selection.motionType) ||
    pick(pod?.motionType) ||
    motionTypeFromDisplay(pod?.displayedIn?.motion) ||
    "standard";

  const fallbackMattressType =
    pick(selection.mattressType) ||
    mattressTypeFromHandle(pod?.mattressHandle) ||
    HANDLES.mattresses.foam;

  const normalized = {
    size: fallbackSize,
    baseType: fallbackBaseType,
    motionType: fallbackMotionType,
    mattressType: fallbackMattressType,
    dcLeft: pick(selection.dcLeft) || pick(pod?.displayedIn?.dualComfort?.left) || "Medium Firm",
    dcRight: pick(selection.dcRight) || pick(pod?.displayedIn?.dualComfort?.right) || "Medium Soft",
  };

  const wantsAdjustable = normalized.baseType === "adjustable";

  if (!wantsAdjustable && normalized.motionType !== "standard") {
    warnings.push("Motion only applies to Adjustable Base. Motion set to Standard.");
    normalized.motionType = "standard";
  }

  if (wantsAdjustable) {
    if (normalized.motionType === "full_split" && normalized.size !== "King") {
      warnings.push("Full Split Motion is King-only. Motion downgraded.");
      normalized.motionType = normalized.size === "Queen" ? "half_split" : "standard";
    }

    const allowed = allowedMotionTypesForSize(normalized.size);
    if (!allowed.includes(normalized.motionType)) {
      const next = allowed[0] || "standard";
      warnings.push(`Motion "${normalized.motionType}" not allowed for ${normalized.size}. Using "${next}".`);
      normalized.motionType = next;
    }

  }

  const selectionHasMattressType = Object.prototype.hasOwnProperty.call(selection, "mattressType");
  const selectionHasBaseType = Object.prototype.hasOwnProperty.call(selection, "baseType");

  const mattressHandle = getMattressHandleForType(normalized.mattressType);
  if (!mattressHandle && selectionHasMattressType) {
    warnings.push(`Unknown mattressType "${normalized.mattressType}". Mattress handle not resolved.`);
  }

  const baseHandle = normalized.baseType === "adjustable" && normalized.motionType === "half_split"
    ? motionBasesFor("split_head")[0].handle : getBaseHandleForType(normalized.baseType);
  if (normalized.baseType !== "none" && !baseHandle && selectionHasBaseType) {
    warnings.push(`Unknown baseType "${normalized.baseType}". Base handle not resolved.`);
  }

  const finalMattressHandle =
    mattressHandle || (!selectionHasMattressType ? pick(pod?.mattressHandle) : null) || null;

  const finalBaseHandle =
    normalized.baseType === "none"
      ? null
      : baseHandle || (!selectionHasBaseType ? pick(pod?.baseHandle) : null) || null;

  return {
    mattressHandle: finalMattressHandle,
    baseHandle: finalBaseHandle,
    normalizedSelection: normalized,
    warnings,
  };
}

/* ─────────────────────────────────────────────
   Motion Validation (assessment legacy)
───────────────────────────────────────────── */
function validateMotion({ size, motionMode }) {
  const warnings = [];
  const s = lower(size);
  let normalizedMotionMode = normalizeMotionMode(motionMode) || "No Motion";
  let m = lower(normalizedMotionMode);

  let forcedMattressHandle = null;

  const isHalfSplit = m.includes("half split");
  const isFullSplit = m.includes("full split");
  const isAnySplit = isHalfSplit || isFullSplit;

  if (isFullSplit && s !== "king") {
    warnings.push("Full Split Motion is only available in King setups.");
    normalizedMotionMode = s === "queen" ? "Half Split Motion" : "Standard Motion";
    m = lower(normalizedMotionMode);
  }

  if (isHalfSplit && s !== "queen" && s !== "king") {
    warnings.push("Half Split Motion is only available in Queen or King sizes.");
  }

  const effectiveHalfSplit = m.includes("half split");
  const effectiveFullSplit = m.includes("full split");
  const effectiveAnySplit = effectiveHalfSplit || effectiveFullSplit;



  return {
    motionOk: warnings.length === 0,
    warnings,
    forcedMattressHandle,
    normalizedMotionMode,
    isAnySplit: effectiveAnySplit,
    isHalfSplit: effectiveHalfSplit,
    isFullSplit: effectiveFullSplit,
  };
}

/* ─────────────────────────────────────────────
   Mattress Selection
───────────────────────────────────────────── */
function choosePrimaryMattress({ firmness, position }) {
  const f = lower(firmness);
  const p = lower(position);

  if (f === "firm" || p === "back" || p === "stomach") return HANDLES.mattresses.hybrid;
  if (p === "side") return HANDLES.mattresses.foam;
  return HANDLES.mattresses.hybrid;
}

/* ─────────────────────────────────────────────
   Fixed Physical SnoozePods (ALL 5)
───────────────────────────────────────────── */
function buildShowroomPods() {
  return showroomPods.map((pod) => ({
    ...pod, id: Number(pod.podId), baseType: pod.baseTypeKey, motionType: pod.defaultMotionKey,
    displayMattress: pod.mattressTitle,
    displayedIn: { ...pod.displayedIn, motion: pod.displayedIn.motionLabel },
  }));
}

export function withVerifiedPodFixtures(payload) {
  if (!payload || payload.meta?.merchandisingRevision !== revision || !Array.isArray(payload.pods)) return null;
  const byId = new Map(payload.pods.map((pod) => [String(pod.podId ?? pod.id).replace(/^pod-/, ""), pod]));
  return {
    ...payload,
    pods: buildShowroomPods().map((pod) => ({ ...byId.get(pod.podId), ...pod }))
      .sort((left, right) => (left.rank || 99) - (right.rank || 99)),
  };
}

/* ─────────────────────────────────────────────
   Deterministic ranking
───────────────────────────────────────────── */
function fixtureSupportsPartnerNeed(pod) {
  const mattressIsDual = isDualComfortHandle(pod?.mattressHandle);
  const baseIsAdjustable = (pick(pod?.baseType) || baseTypeFromHandle(pod?.baseHandle)) === "adjustable";
  return mattressIsDual || baseIsAdjustable;
}

function scorePodForShopper(pod, shopper) {
  let score = 0;
  const reasons = [];

  const podMattressHandle = pick(pod?.mattressHandle);
  const podMattressType = mattressTypeFromHandle(podMattressHandle);
  const podMattressFamily = mattressFamilyFromHandle(podMattressHandle);
  const podMotionType = pick(pod?.motionType) || motionTypeFromDisplay(pod?.displayedIn?.motion);
  const podSize = pick(pod?.displayedIn?.size);
  const podBaseType = pick(pod?.baseType) || baseTypeFromHandle(pod?.baseHandle);
  const podIsAdjustable = pod?.hasAdjustableBase === true || podBaseType === "adjustable";
  const podSupportsPartner = fixtureSupportsPartnerNeed(pod);

  if (podMattressHandle === shopper.primaryMattressHandle) {
    score += 100;
    reasons.push("primary_mattress_exact");
  } else if (podMattressFamily === shopper.primaryMattressFamily) {
    score += 55;
    reasons.push("primary_mattress_family");
  }

  if (shopper.motionCheck.isFullSplit && podMotionType === "full_split") {
    score += 70;
    reasons.push("requested_full_split");
  } else if (shopper.motionCheck.isHalfSplit && podMotionType === "half_split") {
    score += 60;
    reasons.push("requested_half_split");
  } else if (!shopper.motionCheck.isAnySplit && shopper.requestedMotionMode === "Standard Motion" && podMotionType === "standard" && podIsAdjustable) {
    score += 28;
    reasons.push("requested_standard_motion");
  }

  if (shopper.motionCheck.isAnySplit && isDualComfortHandle(podMattressHandle)) {
    score += 35;
    reasons.push("split_requires_dual");
  }

  if (shopper.hasPartner && podSupportsPartner) {
    score += 18;
    reasons.push("partner_friendly");
  }

  if (shopper.position === "side" && podMattressType === "foam12") {
    score += 18;
    reasons.push("side_sleeper_pressure_relief");
  }

  if ((shopper.position === "back" || shopper.position === "stomach") && podMattressType === "hybrid14") {
    score += 18;
    reasons.push("back_or_stomach_support");
  }

  if (shopper.firmness === "firm" && podMattressType === "hybrid14") {
    score += 12;
    reasons.push("firmness_firm_match");
  }

  if (shopper.firmness === "soft" && (podMattressType === "foam12" || podMattressType === "dual12")) {
    score += 12;
    reasons.push("firmness_soft_match");
  }

  if (shopper.size && podSize === shopper.size) {
    score += 10;
    reasons.push("fixture_size_match");
  }

  if (!shopper.motionCheck.isAnySplit && !shopper.hasPartner && !podIsAdjustable && podMattressFamily === "foam") {
    score += 8;
    reasons.push("simple_non_motion_option");
  }

  return { score, reasons };
}

/* ─────────────────────────────────────────────
   Optional accessory prefetch (OFF by default)
───────────────────────────────────────────── */
async function safeGetProducts({ q, limit }) {
  try {
    const data = await api.getProducts({ q, limit });
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
}

function toAccessoryCard(x) {
  return {
    handle: x?.handle || slugify(x?.title || ""),
    title: x?.title || "",
    subtitle: String(x?.description || "").slice(0, 80),
  };
}

/* ─────────────────────────────────────────────
   MAIN ENGINE (Deterministic core)
───────────────────────────────────────────── */

/**
 * generateShowroomRecommendations(results, opts)
 *
 * opts:
 *  - includeAccessories: boolean (default false)
 *  - accessoryLimit: number (default 2)
 *
 * Deterministic guarantee:
 *  - With includeAccessories=false, this function performs ZERO network calls.
 */
export async function generateShowroomRecommendations(results = {}, opts = {}) {
  const includeAccessories = opts?.includeAccessories === true;
  const accessoryLimit = Number.isFinite(Number(opts?.accessoryLimit)) ? Number(opts.accessoryLimit) : 2;

  const size = normalizeSize(
    firstNonEmpty(
      results?.size,
      results?.answers?.size,
      results?.preferredSize
    )
  );

  const motionMode = normalizeMotionMode(
    firstNonEmpty(
      results?.motionMode,
      results?.answers?.motionMode,
      results?.motion,
      results?.answers?.motion
    )
  );

  const baseType = normalizeBaseType(
    firstNonEmpty(
      results?.baseType,
      results?.answers?.baseType,
      results?.base,
      results?.answers?.base
    )
  );

  const firmness = normalizeFirmness(
    firstNonEmpty(
      results?.firmness,
      results?.comfortPreference,
      results?.answers?.firmness,
      results?.answers?.comfortPreference,
      "medium"
    )
  );

  const position = normalizePosition(
    firstNonEmpty(
      results?.sleepPosition,
      results?.position,
      results?.primaryPosition,
      results?.answers?.sleepPosition,
      results?.answers?.position,
      "side"
    )
  );

  const hasPartner = isYes(
    firstNonEmpty(
      results?.sleepPartner,
      results?.partner,
      results?.shareBed,
      results?.answers?.sleepPartner,
      results?.answers?.partner,
      results?.answers?.shareBed
    )
  );

  const motionCheck = validateMotion({ size, motionMode });
  const resolvedMotionMode = motionCheck.normalizedMotionMode;
  const selectedBaseHandle = baseType === "adjustable" && motionTypeFromDisplay(resolvedMotionMode) === "half_split"
    ? motionBasesFor("split_head")[0].handle : getBaseHandleForType(baseType);
  const primaryMattressHandle =
    motionCheck.forcedMattressHandle || choosePrimaryMattress({ firmness, position });
  const primaryMattressFamily = mattressFamilyFromHandle(primaryMattressHandle);

  const shopperProfile = {
    size,
    requestedMotionMode: resolvedMotionMode,
    firmness,
    position,
    hasPartner,
    motionCheck,
    primaryMattressHandle,
    primaryMattressFamily,
  };

  const pods = buildShowroomPods();

  const rankedAll = [...pods]
    .map((pod) => {
      const ranking = scorePodForShopper(pod, shopperProfile);
      return {
        pod,
        score: ranking.score,
        scoreReasons: ranking.reasons,
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return Number(a.pod?.podId || 999) - Number(b.pod?.podId || 999);
    })
    .map(({ pod, score, scoreReasons }, idx) => {
      const rank = idx + 1;
      const recommended = rank <= 3;

      const storeSizeLine = inStoreSizeLine({
        size: pod.displayedIn?.size,
        motion: pod.displayedIn?.motion,
      });

      const storeMattressLabel = pod.displayMattress || mattressLabelFromHandle(pod.mattressHandle);
      const resolvedBaseType = pick(pod?.baseType) || baseTypeFromHandle(pod?.baseHandle);
      const resolvedMotionType = pick(pod?.motionType) || motionTypeFromDisplay(pod?.displayedIn?.motion);
      const resolvedHasAdjustableBase =
        pod?.hasAdjustableBase === true || resolvedBaseType === "adjustable";

      return {
        ...stripLegacyLocalImageFields(pod),
        rank,
        recommended,
        title: `SnoozePod ${pod.podId}`,
        displayMattress: storeMattressLabel,
        subtitle: `In-store: ${storeSizeLine} • ${storeMattressLabel}`,
        baseHandle: pod.baseHandle,
        baseType: resolvedBaseType,
        motionType: resolvedMotionType,
        hasAdjustableBase: resolvedHasAdjustableBase,
        fixtureBaseHandle: pod.baseHandle,
        fixtureBaseType: resolvedBaseType,
        fixtureMotionType: resolvedMotionType,
        flags: {
          isDualComfortMattress: isDualComfortHandle(pod.mattressHandle),
          isAdjustableFixture: resolvedHasAdjustableBase,
        },
        diagnostics: {
          score,
          scoreReasons,
        },
      };
    });

  const accessoryQueries = {
    pillows: `pillow ${position}`,
    bedding: `bedding ${firmness}`,
    limit: accessoryLimit,
  };

  let pillows = [];
  let bedding = [];

  if (includeAccessories) {
    const [pillowItems, beddingItems] = await Promise.all([
      safeGetProducts({ q: accessoryQueries.pillows, limit: accessoryLimit }),
      safeGetProducts({ q: accessoryQueries.bedding, limit: accessoryLimit }),
    ]);

    pillows = pillowItems.map(toAccessoryCard).filter((x) => x.handle && x.title);
    bedding = beddingItems.map(toAccessoryCard).filter((x) => x.handle && x.title);
  }

  return {
    meta: {
      merchandisingRevision: revision,
      size,
      motionMode: resolvedMotionMode,
      baseHandle: selectedBaseHandle,
      baseType,
      firmness,
      position,
      hasPartner,
      warnings: motionCheck.warnings,
      primaryMattressHandle,
      primaryMattressFamily,

      sizeOptions: SIZE_OPTIONS,
      baseOptionsData: BASE_OPTIONS_DATA,
      baseOptionsUi: BASE_OPTIONS_UI,
      mattressOptionsData: MATTRESS_OPTIONS_DATA,
      mattressOptionsUi: MATTRESS_OPTIONS_UI,
      motionTypesUi: MOTION_TYPES_UI,
      dualComfortOptions: DUAL_COMFORT_OPTIONS,

      accessoryQueries,
      accessoriesPrefetched: includeAccessories,
    },
    pods: rankedAll,
    pillows,
    bedding,
  };
}
