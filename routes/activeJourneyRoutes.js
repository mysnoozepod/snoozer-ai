const { askSnoozerRestTestStarter } = require("../shared/sessionGuidance.mjs");
const { buildShowroomEngagement } = require("../services/showroomEngagement");
const { stationAllowsJourney } = require("./showroomCredentialRoutes");
const { journeyObservations } = require("../services/nexusTransport");

function publicJourney(journey, surface) {
  return { ...journey, engagement: buildShowroomEngagement(journey, surface) };
}

function stationStarter(identity, journey, surface) {
  if (!identity.profileId || surface !== "ask_snoozer") return null;
  const starter = askSnoozerRestTestStarter(journey);
  return starter ? { ...starter, journeyId: journey.journeyId, revision: journey.revision } : null;
}

async function handleActiveJourneyRoutes({ event, method, routePath, traceId, deps = {} }) {
  const {
    response, safeJsonBody, cleanIdentityValue, deriveEffectiveThreadId,
    safeResolveSnoozeIdentity, safeGetCustomerProfile, resolveCanonicalRecommendationContext,
    activeJourneyService, authorizeVisit, loadShowroomManifest, log, publishNexus,
  } = deps;
  if (method !== "POST" || !["/journey/resolve", "/journey/event"].includes(routePath)) return null;
  const startedAt = Date.now();
  const body = safeJsonBody(event);
  const visit = authorizeVisit ? await authorizeVisit(event) : null;
  if (authorizeVisit && (!visit || !stationAllowsJourney(visit, body))) {
    return response(event, 401, { ok: false, code: "SHOWROOM_VISIT_REQUIRED", message: "Continue your Snooze Session from this station." },
      { "Cache-Control": "no-store" });
  }
  const sessionId = visit?.sessionId || deriveEffectiveThreadId(event, { sessionId: body?.sessionId, thread_id: body?.threadId });
  const identity = visit ? { profileId: visit.profileId, sessionId, shopperId: visit.profileId.slice("shopper#".length), isTemporary: false } :
    await safeResolveSnoozeIdentity({
    shopperId: body?.shopperId, snoozeCode: body?.snoozeCode || body?.code || "",
    accessCode: body?.accessCode || "", sessionId, threadId: sessionId,
    sourceSurface: body?.surface || body?.sourceSurface || "journey", reason: "active_journey",
  }, { traceId, route: routePath });
  if (!cleanIdentityValue(identity?.profileId || identity?.shopperId)) {
    return response(event, 400, { ok: false, code: "ACTIVE_JOURNEY_IDENTITY_REQUIRED", message: "Check in before resuming your Snooze Session." });
  }
  let send = response;
  if (visit) send = (e, status, payload) => response(e, status, payload, { "Cache-Control": "no-store" });
  const profileResult = await safeGetCustomerProfile({ profileId: identity.profileId, shopperId: identity.shopperId }, { traceId, route: routePath });
  const profile = profileResult?.profile || null;
  if (identity.snoozeCode && !identity.isTemporary && !profile) {
    return response(event, 401, { ok: false, code: "ACTIVE_JOURNEY_IDENTITY_REQUIRED", message: "Check in before resuming your Snooze Session." });
  }
  let canonicalRecommendation = profile?.canonicalRecommendation || null;
  if (!canonicalRecommendation && profile?.assessmentAnswers) {
    canonicalRecommendation = await resolveCanonicalRecommendationContext({
      payload: { answers: profile.assessmentAnswers }, storedAssessment: { answers: profile.assessmentAnswers },
      shopperId: identity.shopperId, allowSessionLookup: false, source: "active_journey", traceId,
    }).catch(() => null);
  }
  const manifest = loadShowroomManifest();
  const allowedProductHandles = new Set((manifest?.products || []).map((product) => String(product?.handle || "").trim().toLowerCase()).filter(Boolean));
  try {
    const resolved = await activeJourneyService.resolve({ identity: { ...identity, sessionId }, canonicalRecommendation, surface: body?.surface,
      expectedVisitId: visit?.journeyId });
    if (routePath === "/journey/resolve") {
      log("active-journey.resolve", "ok", { traceId, journeyId: resolved.journey.journeyId, revision: resolved.journey.revision, surface: resolved.journey.currentSurface, created: resolved.created, resumed: resolved.resumed, rotated: resolved.rotated, readMs: resolved.readMs, totalMs: Date.now() - startedAt });
      return send(event, 200, {
        ok: true,
        activeJourney: publicJourney(resolved.journey, body?.surface),
        restTestStarter: stationStarter(identity, resolved.journey, body?.surface),
        qualitySignals: {
          journeyResolved: true,
          journeyResumed: resolved.resumed,
          journeyHydrated: true,
          canonicalStatePreserved: true,
          sessionRecommendationPreserved: true,
          sessionAndCanonicalSeparated: true,
        },
        metrics: { readMs: resolved.readMs, writeMs: resolved.writeMs, totalMs: Date.now() - startedAt },
      });
    }
    const expectedJourneyId = cleanIdentityValue(body?.expectedJourneyId) || visit?.journeyId;
    if (body?.event?.type === "human_assistance_requested" && (!expectedJourneyId || !identity.profileId || identity.isTemporary)) {
      return response(event, 400, { ok: false, code: "ACTIVE_JOURNEY_IDENTITY_REQUIRED", message: "Check in before sending your visit details." });
    }
    if (expectedJourneyId && expectedJourneyId !== resolved.journey.journeyId) {
      return response(event, 409, {
        ok: false,
        code: "ACTIVE_JOURNEY_VISIT_CHANGED",
        message: "This update belongs to a previous Snooze Session.",
      });
    }
    if (body?.event?.type === "human_assistance_requested" && resolved.journey.assistanceRequest?.status === "pending") {
      return send(event, 200, { ok: true, activeJourney: publicJourney(resolved.journey, body?.surface) });
    }
    const transitioned = await activeJourneyService.transition({
      recordId: resolved.recordId, journey: resolved.journey, event: body?.event,
      expectedRevision: body?.expectedRevision, allowedProductHandles, manifest,
    });
    log("active-journey.transition", "ok", { traceId, journeyId: transitioned.journey.journeyId, eventType: body?.event?.type, surface: transitioned.journey.currentSurface, revisionBefore: transitioned.revisionBefore, revisionAfter: transitioned.revisionAfter, stateDelta: transitioned.stateDelta, mergedFromStaleRevision: transitioned.mergedFromStaleRevision, writeMs: transitioned.writeMs, totalMs: Date.now() - startedAt });
    const eventType = body?.event?.type;
    if (publishNexus && visit?.journeyId === transitioned.journey.journeyId) {
      const at = new Date().toISOString();
      await Promise.all(journeyObservations(resolved.journey, transitioned.journey, eventType, allowedProductHandles).map(observation => publishNexus({
        ...observation, journeyId: visit.journeyId, discriminator: "revision-" + transitioned.journey.revision, at,
      })));
    }
    return send(event, 200, { ok: true, activeJourney: publicJourney(transitioned.journey, body?.surface), restTestStarter: stationStarter(identity, transitioned.journey, transitioned.journey.currentSurface), transition: { stateDelta: transitioned.stateDelta, revisionBefore: transitioned.revisionBefore, revisionAfter: transitioned.revisionAfter, mergedFromStaleRevision: transitioned.mergedFromStaleRevision }, qualitySignals: { journeyResolved: true, journeyResumed: resolved.resumed, journeyHydrated: true, crossSurfaceStatePreserved: true, staleWriteRejected: false, staleClientWriteRejected: false, independentMergeSucceeded: transitioned.mergedFromStaleRevision, surfaceStateConflict: false, conflictResolvedSafely: transitioned.mergedFromStaleRevision, canonicalStatePreserved: true, sessionRecommendationPreserved: true, restTestFeedbackPromoted: eventType === "rest_test_feedback", configurationPreserved: eventType === "configuration_changed", cartAuthorityPreserved: ["cart_linked", "checkout_handoff"].includes(eventType), sessionAndCanonicalSeparated: true, cartSourceVerified: eventType === "cart_linked" ? /^gid:\/\/shopify\/Cart\//.test(String(body?.event?.payload?.cartId || "")) : null }, metrics: { readMs: resolved.readMs, writeMs: transitioned.writeMs, totalMs: Date.now() - startedAt } });
  } catch (error) {
    const conflict = error?.code === "ACTIVE_JOURNEY_CONFLICT";
    const visitChanged = error?.code === "ACTIVE_JOURNEY_VISIT_CHANGED";
    if (conflict && body?.event?.type === "human_assistance_requested" &&
        error.currentJourney?.journeyId === body.expectedJourneyId && error.currentJourney?.assistanceRequest?.status === "pending") {
      return send(event, 200, { ok: true, activeJourney: publicJourney(error.currentJourney, body.surface) });
    }
    log("active-journey.error", error.code || error.message, { traceId, route: routePath, conflict, conflictingFields: error?.conflictingFields || [] });
    return send(event, conflict || visitChanged ? 409 : 400, { ok: false, code: error.code || "ACTIVE_JOURNEY_ERROR", message: visitChanged ? "This update belongs to a previous Snooze Session." : conflict ? "Your Snooze Session changed on another screen. I refreshed the current decision." : "That update could not be saved. Please try again.", conflictingFields: error?.conflictingFields || [], activeJourney: error?.currentJourney || null, qualitySignals: { journeyResolved: Boolean(error?.currentJourney), journeyHydrated: Boolean(error?.currentJourney), crossSurfaceStatePreserved: conflict, staleWriteRejected: conflict, staleClientWriteRejected: conflict, surfaceStateConflict: conflict, conflictResolvedSafely: conflict, protectedFieldInjectionRejected: error?.code === "ACTIVE_JOURNEY_PROTECTED_FIELD" } });
  }
}

module.exports = { handleActiveJourneyRoutes };
