import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const supportSource = read("src/lib/sleepSupport.js");
const supportModule = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(supportSource)}`);
const coachingSource = read("src/lib/podReviewCoaching.js");
const coaching = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(coachingSource)}`);
const podSource = read("src/pages/Pod.jsx");
const builderSource = read("src/components/PodBuilder.jsx");
const builderFlowSource = read("src/lib/podBuilderFlow.mjs");
const builderFlow = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(builderFlowSource)}`);
const learnSource = read("src/components/pod/PodLearnPanel.jsx");
const routeGuardSource = read("src/hooks/useHudRouteVoiceGuard.js");
const voiceQueueSource = read("src/lib/snoozer/voice/VoiceQueueContext.jsx");
const whatSource = read("src/pages/WhatToExpect.jsx");
const welcomeSource = read("src/pages/Welcome.jsx");
const layoutSource = read("src/Layout.jsx");
const viteSource = read("vite.config.js");
const sleepEssentialsSource = read("src/lib/sleepEssentials.js");

const supportItems = supportModule.buildMattressSupportItems({
  mattressTruth: { family: "foam", hasPressureRelief: true, hasCooling: true },
  firmness: "Medium",
});
assert.deepEqual(supportItems.map((item) => item.category), [
  "Support", "Pressure Relief", "Temperature Comfort", "Motion Isolation",
]);
const noticeItems = supportModule.buildMattressNoticeItems(supportItems);
assert.deepEqual(noticeItems.map((item) => item.category), [
  "Support", "Pressure Relief", "Temperature Comfort", "Motion Isolation",
]);
assert.deepEqual(noticeItems.map((item) => item.prompt), [
  "Notice whether the mattress feels steady and supportive beneath you.",
  "Notice how your shoulders and hips settle into the mattress.",
  "Pay attention to whether heat starts building as you settle in.",
  "Notice how much movement travels across the mattress.",
]);
assert.deepEqual(supportModule.buildMattressNoticeItems([]), []);
assert.equal(supportModule.buildMattressNoticeItems([...supportItems, ...supportItems]).length, 4);
assert.doesNotMatch(`${supportSource}${learnSource}`, /Protein|Healthy Fats|Electrolytes|Sleep Nutrition/);
assert.match(learnSource, /What to Notice While You Test/);
assert.match(learnSource, /Learn by Feel/);
assert.match(learnSource, /Snoozer's Take/);
assert.match(learnSource, /src="\/snoozer-avatar\.png"/);
assert.match(learnSource, /data-pod-notice-fallback="true"/);
assert.match(learnSource, /Choose Size/);
assert.match(learnSource, /Mattress in Cart/);
assert.match(learnSource, /onAddMattress\?\.\(selectedRow\)/);
assert.match(podSource, /I'll show you what to notice while you test this mattress, and why it made your plan\./);
assert.match(podSource, /if \(guidedRestTest\.isActive\) \{\s*setOpenStage\("details"\);\s*return;/);
assert.match(podSource, /result\?\.items[\s\S]*CART_CONFIRMATION_MISSING/);
assert.match(podSource, /gid:\/\/shopify\/ProductVariant\//);
assert.match(podSource, /merchandiseId: row\.variantId,[\s\S]*sourcePage: "pod-learn-mattress-only"/);
assert.match(podSource, /const confirmed = \(result\?\.items \|\| \[\]\)\.some[\s\S]*for \(const item of existingMattressLines\)/);

assert.doesNotMatch(builderSource, /key: "essentials", label: "Essentials"/);
assert.doesNotMatch(builderSource, /Complete Your Sleep Setup|data-sleep-essentials-card|Continue to Sleep Essentials|Back to essentials/);
assert.deepEqual(
  ["essentials", "pillows", "sheets", "protector"].map(builderFlow.normalizeCoreBuildStepCandidate),
  ["review", "review", "review", "review"]
);
const visibleCoreSteps = (options) => builderFlow.resolveCoreBuildStepKeys(options).filter((key) => key !== "success");
assert.deepEqual(visibleCoreSteps({ showMotion: false, isDualComfort: false }), ["size", "base", "review"]);
assert.deepEqual(visibleCoreSteps({ showMotion: true, isDualComfort: false }), ["size", "base", "motion", "review"]);
assert.deepEqual(visibleCoreSteps({ showMotion: false, isDualComfort: true }), ["size", "base", "comfort", "review"]);
assert.deepEqual(visibleCoreSteps({ showMotion: true, isDualComfort: true }), ["size", "base", "motion", "comfort", "review"]);
assert.equal(builderFlow.buildPodCommerceIssue({
  inputsConfirmed: false,
  mattressResolution: { ok: false, requestedOption: "Queen" },
}), null);
assert.deepEqual(builderFlow.buildPodCommerceIssue({
  inputsConfirmed: true,
  mattressResolution: { ok: false, requestedOption: "Queen" },
  baseResolution: { ok: true },
  wantsBase: true,
  showMotion: true,
  size: "Queen",
}), {
  type: "mattress",
  message: "The Queen mattress option isn't available for this setup. Choose a different size or motion style.",
  recoverySteps: ["size", "motion"],
});
assert.deepEqual(builderFlow.buildPodCommerceIssue({
  inputsConfirmed: true,
  mattressResolution: { ok: true },
  baseResolution: { ok: false, requestedOption: "Split King" },
  wantsBase: true,
  showMotion: true,
  size: "King",
}), {
  type: "base",
  message: "The Split King base option isn't available for this setup. Choose a different base or size, or try another motion style.",
  recoverySteps: ["base", "size", "motion"],
});
assert.equal(builderFlow.buildPodCommerceIssue({
  inputsConfirmed: true,
  mattressResolution: { ok: true },
  baseResolution: { ok: true },
  wantsBase: true,
}), null);
assert.match(builderSource, /data-pod-build-progress="true"/);
assert.match(builderSource, /data-pod-build-progress-state=\{state\}/);
assert.match(builderSource, /aria-pressed=\{active\}/);
assert.match(builderSource, /data-pod-builder-guidance=\{stepKey\}/);
assert.match(builderSource, /src="\/snoozer-avatar\.png"/);
assert.match(builderSource, /bg-\[#2f57e8\][\s\S]*hover:bg-\[#244bd1\]/);
assert.match(builderSource, /resolveMattressSizeFromCart/);
assert.match(builderSource, /cartMattressSize \|\| initialSelections\.size/);
assert.doesNotMatch(builderSource, /Choose your size, motion setup, and sleep essentials/);
assert.match(sleepEssentialsSource, /\["essentials", "pillows", "sheets", "protector", "review"\]/);
assert.match(builderSource, /desiredCartState === "exact"/);
assert.match(builderSource, /syncCartFromShopify\?\.\(\{ sourcePage: "pod-build-review" \}\)/);
assert.match(builderSource, /synchronizeCoreCartLines/);
assert.ok(
  builderSource.indexOf("await synchronizeCoreCartLines") < builderSource.indexOf('setGuidedStep("success")'),
  "Success must follow authoritative core cart synchronization"
);
assert.match(builderSource, /desiredCartState === "exact"[\s\S]*onViewSnoozePod\?\.\(\);[\s\S]*return;/);
assert.match(builderSource, /We couldn't add that setup\. Your selections are still here so you can try again\./);
assert.match(builderSource, /if \(!mattressProductReady \|\| !baseProductReady\) return undefined;/);
assert.match(builderSource, /data-mattress-cart-continuity/);
assert.match(builderSource, /data-pod-builder-review-layout="decision"/);
assert.match(builderSource, /data-pod-builder-success-layout="balanced"/);
assert.match(builderSource, /data-pod-review-snoozer="true"/);
assert.match(builderSource, /Your core setup is ready\. Take one last look before you add it to your cart\./);
assert.match(builderSource, /One part of this setup isn’t available\. I kept your selections so you can change it\./);
assert.match(builderSource, /data-pod-commerce-recovery=\{step\}/);
assert.match(builderSource, /"Continue to Cart"/);
assert.match(builderSource, /"Update Setup in Cart"/);
assert.match(builderSource, /"Add Setup to Cart"/);
assert.match(builderSource, /"Updating Cart\.\.\."/);
assert.doesNotMatch(builderSource, /Add Missing Items \/ Update Cart/);
assert.doesNotMatch(builderSource, /essentialReviewRows|selectedEssentials|skippedEssentials|essentialsVersion/);
assert.match(podSource, /primaryCtaLabel="Add Selected Setup to Cart"/);

const facts = coaching.buildBoundedPodReviewContext({
  assessment: { position: "back", firmness: "medium" },
  rank: 1,
  restTest: { ratings: { support: 5 }, bestPosition: "Zero Gravity" },
  selection: { mattress: "Verified Mattress", size: "Queen", base: "Adjustable Base", motion: "Standard" },
  essentials: { selected: ["Approved Pillow"], skipped: ["sheets"] },
  cart: [{ title: "Verified Mattress", merchandiseId: "gid://shopify/ProductVariant/1", quantity: 1 }],
  progress: "Review Your SnoozePod",
});
assert.equal(facts.recommendedRank, 1);
assert.equal(facts.cart.length, 1);

coaching.resetPodReviewCoachingCircuit();
const modelHud = await coaching.getPodReviewCoaching({
  api: { askSnoozer: async () => ({ ok: true, hud: { speech: "This verified setup follows your strong support rating." } }) },
  facts,
});
assert.deepEqual(Object.keys(modelHud), ["speech", "captions", "state", "priority", "ttlMs", "actions"]);
assert.match(modelHud.speech, /verified setup/);
assert.equal(modelHud.captions, modelHud.speech);

coaching.resetPodReviewCoachingCircuit();
const fallbackHud = await coaching.getPodReviewCoaching({
  api: { askSnoozer: async () => ({ ok: false }) },
  facts,
});
assert.match(fallbackHud.speech, /Zero Gravity/);
assert.equal(fallbackHud.captions, fallbackHud.speech);

coaching.resetPodReviewCoachingCircuit();
const timeoutHud = await coaching.getPodReviewCoaching({
  api: { askSnoozer: () => new Promise(() => {}) },
  facts,
  timeoutMs: 5,
});
assert.match(timeoutHud.speech, /Zero Gravity/);

coaching.resetPodReviewCoachingCircuit();
let circuitCalls = 0;
const failingApi = { askSnoozer: async () => { circuitCalls += 1; return { ok: false }; } };
await coaching.getPodReviewCoaching({ api: failingApi, facts });
await coaching.getPodReviewCoaching({ api: failingApi, facts });
await coaching.getPodReviewCoaching({ api: failingApi, facts });
assert.equal(circuitCalls, 2);

assert.match(routeGuardSource, /useLayoutEffect/);
assert.match(routeGuardSource, /fadeMs: 0/);
assert.match(voiceQueueSource, /controller\.handleRouteChange\(\{ allowContinuation, maxCarryoverMs \}\)/);
assert.match(voiceQueueSource, /createSilentUnlockUrl/);
assert.match(voiceQueueSource, /data-snoozer-voice-audio/);
assert.match(whatSource, /getAssessment\(shopperId\)[\s\S]*if \(cancelled\) return/);
assert.match(whatSource, /return \(\) => \{ cancelled = true; \}/);
assert.match(whatSource, /navigate\(assessment \? "\/results" : "\/assessment"/);
assert.match(welcomeSource, /greetingJobId/);
assert.doesNotMatch(welcomeSource, /setTimeout/);
assert.match(layoutSource, /hudOpen &&\s*!pageOwnsSnoozerVisual/);
assert.doesNotMatch(layoutSource, /!pageOwnsSnoozerVisual \|\| isWhatToExpectRoute/);
assert.match(viteSource, /entryFileNames: "assets\/app-\[hash\]\.js"/);
assert.match(viteSource, /return "assets\/index-\[hash\]\[extname\]"/);
assert.match(viteSource, /return "assets\/\[name\]\[extname\]"/);

console.log("Pod experience polish tests passed: Learn truth, core-only authoritative cart, review coaching, captions, and route-entry voice.");
