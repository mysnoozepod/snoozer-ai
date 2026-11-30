import { recordActiveJourneyEvent, saveRewardRatings } from "@/lib/api";
import { refreshRewardsState } from "@/state/rewardsStore";
import { getCanonicalIdentity, getSessionState } from "@/state/sessionStore";

const DRAFT_KEY = "snooze.pod.restTestFeedbackDraft.v1";
export const REST_TEST_FEEDBACK_SAVE_ERROR = "REST_TEST_FEEDBACK_SAVE_ERROR";
let localDraft = null;
const inFlight = new Map();

function currentVisit() {
  const identity = getCanonicalIdentity();
  const journey = getSessionState()?.activeJourney;
  return {
    owner: identity.shopperId || identity.profileId || null,
    journeyId: journey?.journeyId || null,
    revision: journey?.revision || 0,
  };
}

function belongsToVisit(draft, visit) {
  return draft.owner === visit.owner && (!draft.journeyId || !visit.journeyId || draft.journeyId === visit.journeyId);
}

function storeDraft(draft) {
  localDraft = draft;
  try {
    if (draft) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Keep the draft in memory if browser storage is unavailable.
  }
}

function getDraft(visit) {
  let draft = localDraft;
  if (!draft) {
    try { draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null"); } catch { /* no stored draft */ }
  }
  return draft?.feedback && belongsToVisit(draft, visit) ? draft : null;
}

function feedbackSaveError(cause) {
  return Object.assign(new Error("Your Rest Test feedback couldn’t be saved. Retry to save it and ask Snoozer again.", { cause }), {
    code: REST_TEST_FEEDBACK_SAVE_ERROR,
  });
}

function persist(draft, visit) {
  const promise = recordActiveJourneyEvent({ type: "rest_test_feedback", payload: draft.feedback }, {
    surface: "rest_test",
    expectedJourneyId: draft.journeyId || undefined,
    expectedRevision: Math.max(visit.revision, draft.revision || 0),
  }).then((data) => {
    const journey = data?.activeJourney;
    if (data?.ok !== true || !Number.isInteger(journey?.revision) ||
        (draft.journeyId && draft.journeyId !== journey.journeyId) ||
        data.transition?.revisionAfter !== journey.revision ||
        journey.restTestState?.productHandle !== draft.feedback.productHandle) {
      throw new Error("Missing Rest Test write acknowledgment.");
    }
    if (!belongsToVisit(draft, currentVisit())) throw new Error("The Snooze Session changed.");
    if (localDraft === draft) storeDraft(null);

    const { feedback, rewardJourneyId } = draft;
    if (feedback.favorite && rewardJourneyId && feedback.podId) {
      void saveRewardRatings({
        journeyId: rewardJourneyId,
        podId: feedback.podId,
        favoritePodId: feedback.podId,
        ratings: feedback.ratings,
      }).then(() => refreshRewardsState({ force: true })).catch((error) => {
        console.warn("[rewards] Rest Test ratings were not recorded", { code: error?.code || "REWARD_RATINGS_SAVE_FAILED" });
      });
    }
    return journey.revision;
  }).catch((error) => {
    const current = error?.data?.activeJourney;
    if (localDraft === draft && current?.journeyId === draft.journeyId && Number.isInteger(current?.revision)) {
      storeDraft({ ...draft, revision: current.revision });
    }
    throw feedbackSaveError(error);
  }).finally(() => {
    if (inFlight.get(visit.owner)?.promise === promise) inFlight.delete(visit.owner);
  });
  inFlight.set(visit.owner, { draft, promise });
  return promise;
}

export function saveRestTestFeedback(feedback, rewardJourneyId) {
  if (!feedback) return Promise.reject(feedbackSaveError());
  const visit = currentVisit();
  const pending = inFlight.get(visit.owner);
  if (pending && belongsToVisit(pending.draft, visit)) return pending.promise;
  const previous = getDraft(visit);
  const draft = { ...visit, revision: Math.max(visit.revision, previous?.revision || 0), feedback, rewardJourneyId };
  storeDraft(draft);
  return persist(draft, visit);
}

export function waitForRestTestFeedback({ retry = false } = {}) {
  const visit = currentVisit();
  const pending = inFlight.get(visit.owner);
  if (pending && belongsToVisit(pending.draft, visit)) return pending.promise;
  const draft = getDraft(visit);
  if (!draft) return null;
  if (!retry) throw feedbackSaveError();
  localDraft = draft;
  return persist(draft, visit);
}
