import { recordActiveJourneyEvent, saveRewardRatings } from "@/lib/api";
import { refreshRewardsState } from "@/state/rewardsStore";
import { getCanonicalIdentity, getSessionState } from "@/state/sessionStore";
import { isOnline } from "@/pwa/network";

const OUTBOX_KEY = "snooze.feedbackOutbox.v2";
const LEGACY_KEY = "snooze.pod.restTestFeedbackDraft.v1";
const RETENTION_MS = 4 * 60 * 60_000;
export const REST_TEST_FEEDBACK_SAVE_ERROR = "REST_TEST_FEEDBACK_SAVE_ERROR";
export const REST_TEST_VISIT_REQUIRED = "REST_TEST_VISIT_REQUIRED";
export const FEEDBACK_SYNC_EVENT = "snooze:feedback-sync";
let memory = [];
const inFlight = new Map();

function currentVisit() {
  const identity = getCanonicalIdentity();
  const journey = getSessionState()?.activeJourney;
  return { owner: identity.shopperId || identity.profileId, journeyId: journey?.journeyId, revision: journey?.revision || 0 };
}

function belongsToVisit(draft, visit) {
  return Boolean(visit.owner && visit.journeyId && draft.owner === visit.owner && draft.journeyId === visit.journeyId);
}

function keyFor(draft) {
  return JSON.stringify([draft.owner, draft.journeyId, draft.rewardJourneyId]);
}

function saveOutbox(next) {
  memory = next;
  try { sessionStorage.setItem(OUTBOX_KEY, JSON.stringify(next)); } catch { /* memory fallback */ }
}

function readOutbox() {
  let queue = memory;
  try {
    const stored = JSON.parse(sessionStorage.getItem(OUTBOX_KEY) || "null");
    if (Array.isArray(stored)) queue = stored;
    const legacy = JSON.parse(sessionStorage.getItem(LEGACY_KEY) || "null");
    if (legacy?.owner && legacy.journeyId && legacy.feedback) {
      queue = [...queue, { ...legacy, storedAt: Date.now() }];
      saveOutbox(queue);
      sessionStorage.removeItem(LEGACY_KEY);
    }
  } catch { /* use memory if storage is unavailable */ }
  const retained = queue.filter((draft) => draft?.feedback && Date.now() - draft.storedAt < RETENTION_MS);
  if (retained.length !== queue.length) saveOutbox(retained);
  return retained;
}

function updateDraft(draft, replace) {
  const queue = readOutbox();
  const index = queue.findIndex((item) => keyFor(item) === keyFor(draft));
  if (index < 0) {
    if (replace) saveOutbox([...queue, replace]);
  } else {
    saveOutbox([...queue.slice(0, index), ...(replace ? [replace] : []), ...queue.slice(index + 1)]);
  }
}

function pendingFor(visit, startedAt) {
  return readOutbox().find((draft) => belongsToVisit(draft, visit) && (!startedAt || draft.rewardJourneyId === startedAt));
}

function notify(status, draft, revision) {
  if (!belongsToVisit(draft, currentVisit())) return;
  window.dispatchEvent(new CustomEvent(FEEDBACK_SYNC_EVENT, { detail: {
    status, startedAt: draft.rewardJourneyId, favorite: draft.feedback.favorite === true, revision,
  } }));
}

function feedbackSaveError(cause, pending = false) {
  const message = pending
    ? "Your feedback is on this device and waiting to sync."
    : "Your Rest Test feedback couldn’t be saved. Retry to save it and ask Snoozer again.";
  return Object.assign(new Error(message, { cause }), { code: REST_TEST_FEEDBACK_SAVE_ERROR, pending });
}

function settledDraft(draft, visit, journey) {
  saveOutbox(readOutbox().filter((item) => keyFor(item) !== keyFor(draft)).map((item) =>
    belongsToVisit(item, visit) && !item.needsReview && item.revision <= draft.revision
      ? { ...item, revision: journey.revision }
      : item));
  notify("saved", draft, journey.revision);
}

function matchesConfirmedTest(draft, journey) {
  const { feedback } = draft;
  const confirmed = journey?.podFeedback?.[feedback.podId] || journey?.restTestState;
  return journey?.journeyId === draft.journeyId && feedback.completedAt &&
    confirmed?.completedAt === feedback.completedAt && confirmed.productHandle === feedback.productHandle &&
    (confirmed.preferredPosition || null) === (feedback.preferredPosition || null) &&
    (!feedback.favorite || confirmed.favorite) &&
    ["comfort", "pressureRelief", "support"].every((key) => confirmed.ratings?.[key] === feedback.ratings?.[key]) &&
    JSON.stringify(confirmed.observations || []) === JSON.stringify(feedback.observations || []);
}

function persist(draft, visit) {
  if (!isOnline()) return Promise.reject(feedbackSaveError(null, true));
  const promise = recordActiveJourneyEvent({ type: "rest_test_feedback", payload: draft.feedback }, {
    surface: "rest_test", expectedJourneyId: draft.journeyId, expectedRevision: draft.revision,
  }).then((data) => {
    const journey = data?.activeJourney;
    if (data?.ok !== true || !Number.isInteger(journey?.revision) || draft.journeyId !== journey.journeyId ||
        data.transition?.revisionAfter !== journey.revision ||
        journey.restTestState?.productHandle !== draft.feedback.productHandle ||
        (draft.feedback.completedAt && journey.restTestState?.completedAt !== draft.feedback.completedAt)) {
      throw new Error("Missing Rest Test write acknowledgment.");
    }
    if (!belongsToVisit(draft, currentVisit())) throw new Error("The Snooze Session changed.");
    settledDraft(draft, visit, journey);

    const { feedback, rewardJourneyId } = draft;
    if (feedback.favorite && rewardJourneyId && feedback.podId) {
      void saveRewardRatings({
        journeyId: rewardJourneyId, podId: feedback.podId, favoritePodId: feedback.podId, ratings: feedback.ratings,
      }).then(() => refreshRewardsState({ force: true })).catch(() => {});
    }
    return journey.revision;
  }).catch((error) => {
    const current = error?.data?.activeJourney || error?.data?.data?.activeJourney;
    const offline = !isOnline();
    if (belongsToVisit(draft, currentVisit())) {
      if (current?.journeyId === draft.journeyId && Number.isInteger(current?.revision)) {
        updateDraft(draft, { ...draft, revision: current.revision, needsReview: true });
      } else if (offline) updateDraft(draft, { ...draft, offline: true });
      notify(offline ? "pending" : "failed", draft);
    }
    throw feedbackSaveError(error, offline);
  }).finally(() => {
    if (inFlight.get(visit.journeyId) === promise) inFlight.delete(visit.journeyId);
  });
  inFlight.set(visit.journeyId, promise);
  return promise;
}

export function saveRestTestFeedback(feedback, rewardJourneyId) {
  const visit = currentVisit();
  if (!feedback) return Promise.reject(feedbackSaveError());
  if (!visit.owner) {
    return Promise.reject(Object.assign(new Error("Connect a Snooze Session to save preferences."), { code: REST_TEST_VISIT_REQUIRED }));
  }
  if (!visit.journeyId) return Promise.reject(feedbackSaveError());
  const current = inFlight.get(visit.journeyId);
  if (current) return current.then(() => {
    if (!belongsToVisit(visit, currentVisit())) throw feedbackSaveError();
    return saveRestTestFeedback(feedback, rewardJourneyId);
  });
  const draft = { ...visit, feedback, rewardJourneyId, offline: !isOnline(), storedAt: Date.now() };
  updateDraft(draft, draft);
  notify("pending", draft);
  return persist(draft, visit);
}

export function getPendingRestTestFeedback(startedAt) {
  const draft = pendingFor(currentVisit(), startedAt);
  return draft ? { startedAt: draft.rewardJourneyId, favorite: draft.feedback.favorite === true, needsReview: draft.needsReview === true } : null;
}

async function syncQueue(visit, { explicit = false, offlineOnly = false } = {}) {
  while (belongsToVisit(visit, currentVisit())) {
    const running = inFlight.get(visit.journeyId);
    if (running) { await running; continue; }
    const draft = pendingFor(visit);
    if (!draft || (offlineOnly && (!draft.offline || draft.needsReview))) return;
    if (!explicit && draft.needsReview) throw feedbackSaveError();
    const journey = getSessionState()?.activeJourney;
    if (matchesConfirmedTest(draft, journey)) { settledDraft(draft, visit, journey); continue; }
    await persist(draft, visit);
  }
}

export function synchronizeRestTestFeedback() {
  return isOnline() ? syncQueue(currentVisit(), { offlineOnly: true }) : null;
}

export function waitForRestTestFeedback({ retry = false } = {}) {
  const visit = currentVisit();
  const running = inFlight.get(visit.journeyId);
  if (running) return running.then(() => waitForRestTestFeedback({ retry }));
  if (!pendingFor(visit)) return null;
  if (!retry) throw feedbackSaveError(null, !isOnline());
  return syncQueue(visit, { explicit: true });
}
