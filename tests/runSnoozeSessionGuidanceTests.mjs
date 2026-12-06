import assert from "node:assert/strict";
import journeyService from "../services/activeJourney.js";
import configurationQuote from "../services/askSnoozerConfigurationQuote.js";
import modelCore from "../services/askSnoozerModelCore.js";
import showroom from "../services/showroomManifest.js";
import { showroomPods } from "../shared/merchandising.mjs";
import { askSnoozerRestTestStarter, confirmedPodTests, sessionGuidance } from "../shared/sessionGuidance.mjs";

const { applyEvent, makeActiveJourney, hydrateAskContextFromActiveJourney } = journeyService;
const manifest = showroom.loadShowroomManifest();
const allowedProductHandles = new Set(manifest.products.map(({ handle }) => handle));
const identity = { shopperId: "session-guidance-fixture" };
let journey = makeActiveJourney({ recordId: "session-guidance", identity, surface: "welcome" });
const transition = (type, payload, trusted = false, expectedRevision = journey.revision) => {
  journey = applyEvent(journey, { type, payload }, { expectedRevision, trusted, allowedProductHandles, manifest }).journey;
};
const visit = (surface, podId) => transition("journey_surface_changed", { surface, podId });
const guide = (surface, podId) => sessionGuidance({ surface, podId, journey });

assert.equal(guide("welcome").id, "welcome");
visit("what_to_expect");
assert.equal(journey.currentSurface, "what_to_expect");
assert.equal(guide("what_to_expect").id, "orientation");
visit("assessment");
assert.equal(guide("assessment").id, "assessment");
transition("assessment_completed", { canonicalRecommendation: { primaryMattressHandle: showroomPods[0].mattressHandle } }, true);
visit("results");
assert.equal(guide("results").id, "assessment_result");

for (const display of showroomPods) {
  const podId = "pod-" + display.podId;
  visit("pod", podId);
  assert.equal(journey.currentPod.podId, podId);
  assert.equal(journey.currentPod.displayMattressHandle, display.mattressHandle);
  assert.ok(guide("pod", podId).text.includes(display.displayedIn.size));
}
assert.equal(showroomPods.length, 6);

const commonProduct = showroomPods[2].mattressHandle;
assert.equal(commonProduct, showroomPods[3].mattressHandle);
visit("pod", "pod-3");
transition("rest_test_feedback", { productHandle: commonProduct, podId: "pod-3", status: "completed", ratings: { comfort: 4, pressureRelief: 2 }, observations: ["uncomfortable"], favorite: false });
assert.equal(guide("pod", "pod-3").id, "clarify_feedback");
assert.deepEqual(journey.rejectedProducts, []);
assert.equal(journey.podFeedback["pod-3"].favorite, false);
visit("pod", "pod-4");
assert.equal(guide("pod", "pod-4").id, "pod_display");
transition("rest_test_feedback", { productHandle: commonProduct, podId: "pod-4", status: "completed", ratings: { comfort: 4, pressureRelief: 5 }, favorite: false });
assert.equal(guide("pod", "pod-4").id, "compare_tests");
visit("ask_snoozer");
const envelope = modelCore.buildConversationEnvelope({ message: "Compare my tests", context: hydrateAskContextFromActiveJourney({}, journey), manifest });
assert.equal(envelope.journey.currentPod.podId, "pod-4");
assert.equal(envelope.journey.guidance.reason, "compare_tests");
assert.deepEqual(new Set(envelope.journey.podTests.map(({ size }) => size)), new Set(["Split Head Queen", "Split Head King"]));
assert.equal(confirmedPodTests(journey).find(({ podId }) => podId === "pod-3").ratings.pressureRelief, 2);
assert.equal(confirmedPodTests({ restTestState: journey.restTestState }).length, 1, "Legacy visits keep the last identified test");

assert.equal(askSnoozerRestTestStarter(journey), null, "A test without a completion timestamp cannot become an opening prompt");
const firstPod = showroomPods[2];
const flatPod = showroomPods[5];
const visitForStarter = {
  ...journey,
  podFeedback: {
    "pod-3": { productHandle: firstPod.mattressHandle, ratings: { pressureRelief: 2 }, preferredPosition: "zero_gravity", completedAt: "2026-11-29T00:10:00Z" },
    "pod-6": { productHandle: flatPod.mattressHandle, ratings: { pressureRelief: 5 }, completedAt: "2026-11-29T00:21:00Z" },
  },
};
const suggestion = askSnoozerRestTestStarter(visitForStarter);
assert.equal(suggestion.text, "You rated pressure relief higher on SnoozePod 6 and preferred Zero Gravity on SnoozePod 3.");
assert.match(suggestion.question, /SnoozePod 6.*compatible base.*Zero Gravity/);
assert.equal(askSnoozerRestTestStarter({ ...visitForStarter, visitStatus: "expired" }), null);
const conflictReview = askSnoozerRestTestStarter({
  ...visitForStarter,
  podFeedback: { "pod-6": { ...visitForStarter.podFeedback["pod-6"], ratings: { comfort: 5 }, observations: ["uncomfortable"] } },
});
assert.match(conflictReview.question, /What should I clarify before I compare/);

const splitKing = showroomPods[4];
visit("pod", "pod-5");
assert.ok(guide("pod", "pod-5").text.includes("Soft / Firm"));
transition("configuration_changed", { productHandle: splitKing.mattressHandle, size: "Split King", comfortLeft: "soft" });
const revision = journey.revision;
transition("configuration_changed", { comfortRight: "Firm" });
assert.deepEqual([journey.activeConfiguration.comfortLeft, journey.activeConfiguration.comfortRight], ["Soft", "Firm"]);
assert.throws(() => transition("configuration_changed", { comfortRight: "Medium Soft" }, false, revision), { code: "ACTIVE_JOURNEY_CONFLICT" });
assert.throws(() => transition("configuration_changed", { comfortLeft: "Ultra Soft" }), { code: "ACTIVE_JOURNEY_COMFORT_INVALID" });
assert.throws(() => transition("configuration_changed", { productHandle: showroomPods[0].mattressHandle, comfortLeft: "Firm" }), { code: "ACTIVE_JOURNEY_COMFORT_INVALID" });
const quote = await configurationQuote.quoteConfiguration({
  mattressHandle: splitKing.mattressHandle, baseHandle: splitKing.baseHandle, size: "Split King", motionKey: "full_split",
  confirmedConfiguration: journey.activeConfiguration, fetchProductsByHandles: async () => ({ items: [] }), manifest,
});
assert.deepEqual(quote.comfortSelection, { left: "Soft", right: "Firm" });
assert.equal(quote.cartReady, false);
transition("ask_state_committed", { activeConfiguration: { ...journey.activeConfiguration, comfortLeft: "Firm", comfortRight: null },
  activeQuote: { productHandle: splitKing.mattressHandle, status: "quoted", cartReady: true } }, true);
assert.deepEqual([journey.activeConfiguration.comfortLeft, journey.activeConfiguration.comfortRight], ["Soft", "Firm"]);
transition("configuration_changed", { comfortLeft: "Medium Soft" });
assert.equal(journey.activeQuote.status, "invalidated");
visit("checkout");
assert.match(guide("checkout").text, /left Medium Soft, right Firm/);
transition("checkout_handoff", { cartId: "gid://shopify/Cart/test" });
assert.equal(journey.activeConfiguration.comfortRight, "Firm");
transition("product_selected", { productHandle: showroomPods[0].mattressHandle });
assert.equal(journey.activeConfiguration.comfortLeft, null);
assert.equal(journey.activeConfiguration.comfortRight, null);
visit("welcome");
assert.equal(guide("welcome").id, "returning");
console.log("Snooze Session guidance, six displays, per-pod history, and Dual Comfort handoff passed.");
