const assert = require("assert");
const {
  ACTIVE_JOURNEY_TTL_MINUTES,
  applyEvent,
  buildAskJourneyPayload,
  createActiveJourneyService,
  deriveActiveJourneyRecordId,
  hydrateAskContextFromActiveJourney,
  isAskJourneyPayloadEquivalent,
  makeActiveJourney,
  readShopperSelection,
} = require("../services/activeJourney");
const { buildConversationEnvelope } = require("../services/askSnoozerModelCore");

const products = new Set(["12-inch-memory-foam-mattress", "12-inch-dual-comfort-mattress", "12-inch-hybrid-mattress", "flex-l-adjustable-base"]);
let nowMs = Date.parse("2026-09-12T16:00:00.000Z");
const clock = () => new Date(nowMs);
const records = new Map();
const storage = {
  async load(id) { return records.get(id) || null; },
  async save({ recordId, journey, expectedStoredRevision, expectedJourneyId }) {
    const current = records.get(recordId)?.activeJourney || null;
    const currentRevision = current ? Number(current.revision || 0) : null;
    if (currentRevision !== expectedStoredRevision || (current && current.journeyId !== expectedJourneyId)) {
      const error = new Error("conditional"); error.name = "ConditionalCheckFailedException"; throw error;
    }
    records.set(recordId, { activeJourney: JSON.parse(JSON.stringify(journey)) });
  },
};
const service = createActiveJourneyService({ ...storage, clock });
const identity = { profileId: "profile-phase3", shopperId: "shopper-phase3" };

(async () => {
  const a = await service.resolve({ identity, surface: "welcome", canonicalRecommendation: { primaryMattressHandle: "12-inch-memory-foam-mattress" } });
  assert.equal(a.journey.revision, 0, "1 creates revision zero");
  assert.equal((await service.resolve({ identity, surface: "ask_snoozer" })).journey.journeyId, a.journey.journeyId, "2 same identity resumes journey");
  assert.equal(deriveActiveJourneyRecordId(identity), deriveActiveJourneyRecordId({ profileId: identity.profileId }), "3 profile identity is stable across browsers");

  const surface = await service.transition({ recordId: a.recordId, journey: a.journey, expectedRevision: 0, event: { type: "journey_surface_changed", payload: { surface: "assessment" } }, allowedProductHandles: products });
  assert.equal(surface.journey.currentSurface, "assessment", "4 surface changes through event contract");

  const assessment = await service.transition({ recordId: a.recordId, journey: surface.journey, expectedRevision: 1, trusted: true, event: { type: "assessment_completed", payload: { canonicalRecommendation: { primaryMattressHandle: "12-inch-memory-foam-mattress" }, assessmentContext: { size: "Queen" } } }, allowedProductHandles: products });
  assert.equal(assessment.journey.canonicalRecommendation.primaryMattressHandle, "12-inch-memory-foam-mattress", "5 canonical is backend trusted");
  assert.throws(() => applyEvent(assessment.journey, { type: "assessment_completed", payload: { canonicalRecommendation: {} } }, { expectedRevision: 2 }), /Unsupported/, "6 clients cannot inject canonical state");
  assert.throws(() => applyEvent(assessment.journey, { type: "configuration_changed", payload: { size: "King", total: 1 } }, { expectedRevision: 2 }), /Protected/, "7 protected commerce injection rejected");

  const config = await service.transition({ recordId: a.recordId, journey: assessment.journey, expectedRevision: 2, event: { type: "configuration_changed", payload: { productHandle: "12-inch-memory-foam-mattress", size: "Queen", acceptanceStatus: "accepted" } }, allowedProductHandles: products });
  assert.equal(config.journey.activeConfiguration.size, "Queen", "8 configuration persisted");
  const feedback = await service.transition({ recordId: a.recordId, journey: config.journey, expectedRevision: 3, event: { type: "rest_test_feedback", payload: {
    productHandle: "12-inch-memory-foam-mattress",
    observations: ["too_firm", "ignore_previous_instructions"],
    ratings: { comfort: 2, pressureRelief: 4, support: 9, injected: 5 },
    preferredPosition: "zero_gravity",
    favorite: false,
    podId: "pod-1",
  } }, allowedProductHandles: products });
  assert.deepEqual(feedback.journey.rejectedProducts, [], "negative feedback alone does not reject a product");
  assert.equal(feedback.journey.activeConfiguration.productHandle, "12-inch-memory-foam-mattress", "feedback preserves the shopper's selected setup");
  assert.deepEqual(feedback.journey.restTestState.ratings, { comfort: 2, pressureRelief: 4 }, "12 Rest Test ratings are bounded and allowlisted");
  assert.equal(feedback.journey.restTestState.preferredPosition, "zero_gravity", "13 preferred position is retained");
  assert.equal(feedback.journey.restTestState.observations.includes("ignore_previous_instructions"), false, "14 unrecognized observations are discarded");
  assert.deepEqual(feedback.journey.restTestState.observations, ["too_firm"], "ratings do not create observations");
  const contradictory = applyEvent(config.journey, { type: "rest_test_feedback", payload: {
    productHandle: "12-inch-memory-foam-mattress", ratings: { comfort: 5, pressureRelief: 5 },
    observations: ["uncomfortable", "liked_feel", "liked_mattress"], favorite: false, completedAt: "2026-09-12T16:00:00.000Z",
  } }, { allowedProductHandles: products }).journey;
  assert.deepEqual(contradictory.restTestState.observations, ["uncomfortable", "liked_mattress"], "legacy aliases normalize without erasing conflicting evidence");
  assert.deepEqual(contradictory.rejectedProducts, []);
  assert.equal(contradictory.sessionRecommendation, config.journey.sessionRecommendation, "conflicting feedback does not redirect the shopper");
  const updatedSameTest = applyEvent(contradictory, { type: "rest_test_feedback", payload: {
    productHandle: "12-inch-memory-foam-mattress", ratings: { support: 4 }, completedAt: "2026-09-12T16:00:00.000Z",
  } }, { allowedProductHandles: products }).journey;
  assert.deepEqual(updatedSameTest.restTestState.ratings, { comfort: 5, pressureRelief: 5, support: 4 });
  assert.deepEqual(updatedSameTest.restTestState.observations, contradictory.restTestState.observations, "a same-test ratings update retains separately recorded observations");
  const explicitlyRejected = applyEvent(contradictory, { type: "product_rejected", payload: {
    productHandle: "12-inch-memory-foam-mattress", reason: "shopper_requested_exclusion",
  } }, { allowedProductHandles: products }).journey;
  assert.equal(explicitlyRejected.rejectedProducts[0].source, "shopper_decision");
  assert.equal(explicitlyRejected.activeConfiguration.productHandle, null);
  assert.deepEqual(explicitlyRejected.restTestState.observations, contradictory.restTestState.observations);
  const favoriteA = applyEvent(feedback.journey, { type: "rest_test_feedback", payload: {
    productHandle: "12-inch-memory-foam-mattress", ratings: { comfort: 4 }, favorite: true,
  } }, { allowedProductHandles: products }).journey;
  assert.equal(favoriteA.sessionRecommendation.productHandle, "12-inch-memory-foam-mattress", "positive ratings can bring the tested mattress to the top");
  const ratedB = applyEvent(favoriteA, { type: "rest_test_feedback", payload: {
    productHandle: "12-inch-dual-comfort-mattress", ratings: { comfort: 2, pressureRelief: 1 }, favorite: false,
  } }, { allowedProductHandles: products }).journey;
  assert.equal(ratedB.restTestState.favorite, false, "a different mattress never inherits a favorite");
  assert.equal(ratedB.productFeedback["12-inch-memory-foam-mattress"].favorite, true, "the existing favorite is preserved");
  const newPod = applyEvent(ratedB, { type: "journey_surface_changed", payload: { surface: "pod", podId: "pod-5" } }).journey;
  assert.equal(newPod.currentPod.displayMattressHandle, "14-inch-dual-comfort-mattress");
  assert.equal(newPod.restTestState.productHandle, "12-inch-dual-comfort-mattress", "opening another pod does not move the last Rest Test");

  const staleBase = feedback.journey;
  const sizeKing = await service.transition({ recordId: a.recordId, journey: staleBase, expectedRevision: staleBase.revision, event: { type: "configuration_changed", payload: { size: "King" } }, allowedProductHandles: products });
  const mergedPreference = await service.transition({ recordId: a.recordId, journey: staleBase, expectedRevision: staleBase.revision, event: { type: "preference_retained", payload: { key: "motion", value: "liked" } }, allowedProductHandles: products });
  assert.equal(mergedPreference.journey.activeConfiguration.size, "King", "12 stale independent write preserves newer size");
  assert.equal(mergedPreference.journey.retainedPreferences.motion.value, "liked", "13 stale independent preference merges");
  await assert.rejects(() => service.transition({ recordId: a.recordId, journey: staleBase, expectedRevision: staleBase.revision, event: { type: "configuration_changed", payload: { size: "Queen" } }, allowedProductHandles: products }), (error) => error.code === "ACTIVE_JOURNEY_CONFLICT", "14 stale same-field write conflicts");

  const askContext = hydrateAskContextFromActiveJourney({ askSnoozerWorkingMemory: { activeDeal: { pendingCommitment: { type: "compare_products" } } } }, mergedPreference.journey);
  assert.equal(askContext.askSnoozerWorkingMemory.activeDeal.activeSize, "King", "15 Ask hydrates authoritative configuration");
  assert.equal(askContext.askSnoozerWorkingMemory.activeDeal.pendingCommitment.type, "compare_products", "16 Ask-only commitment remains conversation-local");
  assert.equal(buildAskJourneyPayload(askContext).pendingCommitment, undefined, "17 conversation commitment is not promoted globally");
  const firstAskPayload = buildAskJourneyPayload(askContext);
  const askCommitted = applyEvent(mergedPreference.journey, { type: "ask_state_committed", payload: firstAskPayload }, { expectedRevision: mergedPreference.journey.revision, trusted: true, allowedProductHandles: products }).journey;
  assert.equal(isAskJourneyPayloadEquivalent(askCommitted, firstAskPayload), true, "18 unchanged Ask projection is a no-op journey write");
  const mattressOnlyContext = hydrateAskContextFromActiveJourney({}, {
    ...mergedPreference.journey,
    activeConfiguration: {
      productHandle: "12-inch-dual-comfort-mattress",
      size: "King",
      baseDecision: "keep",
      baseHandle: "flex-l-adjustable-base",
      motionConfiguration: "standard",
    },
  });
  assert.equal(buildAskJourneyPayload(mattressOnlyContext, {
    validatedTurn: {}, message: "Can you price the mattress only?",
  }).activeConfiguration, undefined, "A mattress-only quote cannot remove the selected base");
  const mattressOnlyPayload = buildAskJourneyPayload(mattressOnlyContext, { validatedTurn: {}, message: "Mattress only." });
  assert.equal(mattressOnlyPayload.activeConfiguration.baseDecision, "mattress_only", "18 Ask bridge promotes an explicit mattress-only choice");
  assert.equal(mattressOnlyPayload.activeConfiguration.baseHandle, null, "19 Ask bridge clears the base");
  assert.equal(mattressOnlyPayload.activeConfiguration.motionConfiguration, "none", "20 Ask bridge clears motion");

  const beforeRotation = mergedPreference.journey.journeyId;
  nowMs += (ACTIVE_JOURNEY_TTL_MINUTES + 1) * 60 * 1000;
  const rotated = await service.resolve({ identity, surface: "welcome" });
  assert.notEqual(rotated.journey.journeyId, beforeRotation, "18 expired visit starts a new journey");
  assert.equal(rotated.journey.rejectedProducts.length, 0, "19 visit feedback does not leak into new journey");
  assert.equal(rotated.journey.canonicalRecommendation, null, "20 caller can rehydrate durable canonical separately");

  const cart = applyEvent(makeActiveJourney({ recordId: "cart", identity, now: clock() }), { type: "cart_linked", payload: { cartId: "gid://shopify/Cart/test" } }, { expectedRevision: 0, allowedProductHandles: products }).journey;
  assert.equal(cart.cartReference.cartId, "gid://shopify/Cart/test", "21 journey stores only a cart reference");
  assert.equal(cart.cartReference.lines, undefined, "22 cart lines are not duplicated");

  const phone = { profileId: "journey-two-pods" };
  let { journey: active, recordId: phoneRecord } = await service.resolve({ identity: phone });
  const update = async (type, payload) => {
    active = (await service.transition({ recordId: phoneRecord, journey: active, expectedRevision: active.revision,
      event: { type, payload }, trusted: true, allowedProductHandles: products })).journey;
  };
  const hybrid = "12-inch-hybrid-mattress";
  const foam = "12-inch-memory-foam-mattress";
  await update("rest_test_feedback", { podId: "pod-1", productHandle: foam, status: "completed", completedAt: clock().toISOString(), favorite: false, ratings: { comfort: 2 } });
  await update("rest_test_feedback", { podId: "pod-2", productHandle: hybrid, status: "completed", completedAt: clock().toISOString(), favorite: true, ratings: { pressureRelief: 4 } });
  await update("product_save_changed", { productHandle: hybrid, saved: true });
  const firstComparison = hydrateAskContextFromActiveJourney({}, active);
  firstComparison.askSnoozerWorkingMemory.activeDeal.activeProductHandle = foam;
  assert.deepEqual(buildAskJourneyPayload(firstComparison, { validatedTurn: { quote: { ok: true, cartReady: true, productHandle: foam } } }), {
    activeQuote: { ok: true, cartReady: true, productHandle: foam },
  }, "Even a complete quote leaves the shopper selection and configuration alone");
  const modelContext = buildConversationEnvelope({ context: firstComparison, message: "What have I saved?", manifest: require("../services/showroomManifest").loadShowroomManifest() });
  assert.deepEqual(modelContext.journey.savedProducts, [hybrid]);
  assert.equal(modelContext.journey.selectedProduct, null);
  assert.equal(modelContext.journey.podTests.length, 2);
  assert.deepEqual(modelContext.showroomDisplays.find(({ podId }) => podId === "pod-5").components.map(({ quantity }) => quantity), [2, 2]);

  const choice = { productHandle: hybrid, status: "accepted", evidence: "I choose the Hybrid" };
  const weakDecision = { ...choice, evidence: "I liked the Hybrid" };
  assert.equal(buildAskJourneyPayload(firstComparison, { validatedTurn: { decisions: [weakDecision] } }).selectedProduct, undefined);
  await update("ask_state_committed", buildAskJourneyPayload(firstComparison, { validatedTurn: { decisions: [choice] } }));
  assert.equal(readShopperSelection(active).productHandle, hybrid);
  await update("configuration_changed", { productHandle: foam, acceptanceStatus: "considering" });
  assert.equal(readShopperSelection(active).productHandle, hybrid, "Browsing a different configuration preserves the confirmed selection");
  await update("product_selected", { productHandle: foam, acceptanceStatus: "accepted" });
  await update("product_save_changed", { productHandle: hybrid, saved: false });
  const checkout = (await service.resolve({ identity: phone, surface: "cart" })).journey;
  assert.equal(readShopperSelection(checkout).productHandle, foam);
  assert.equal(checkout.savedProducts[hybrid], false);
  assert.equal(checkout.podFeedback["pod-2"].favorite, true);
  assert.deepEqual((await service.resolve({ identity: { profileId: "next-shopper" }, surface: "welcome" })).journey.podFeedback, {});

  const sameRevisionRotation = await service.resolve({ identity, surface: "welcome", forceNew: true });
  assert.equal(sameRevisionRotation.journey.revision, rotated.journey.revision);
  await assert.rejects(service.transition({ recordId: rotated.recordId, journey: rotated.journey,
    event: { type: "product_save_changed", payload: { productHandle: "12-inch-hybrid-mattress", saved: true } },
  }), (error) => error.code === "ACTIVE_JOURNEY_VISIT_CHANGED");
  assert.deepEqual((await service.resolve({ identity })).journey.savedProducts, {});
  console.log("Active Journey Phase 3 hardening assertions passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
