const { createHash, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");

const STATION_ID = "welcome-01";
const RECORD_PREFIX = "welcome_arrival#";
const ARRIVAL_WINDOW_MS = 5 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 15 * 1000;
const ACTIVATION_LEASE_MS = 60 * 1000;
const MAX_RECENT_EVENTS = 64;
const REQUEST_ID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const PROFILE_ID = /^shopper#(?:\d{4}|\d{6})$/;

const digest = (value) => createHash("sha256").update(value).digest("hex");
const unavailable = () => ({ ok: false, code: "WELCOME_ARRIVAL_UNAVAILABLE" });

function verifiedFirstName(value) {
  if (typeof value !== "string" || value.length > 120) return "";
  const name = value.normalize("NFC").trim().split(/\s+/)[0];
  return name?.length <= 40 && /^\p{L}[\p{L}\p{M}'’-]*$/u.test(name) ? name : "";
}

function hasCredential(record, token) {
  return /^[\w-]{43}$/.test(typeof token === "string" ? token : "") &&
    /^[a-f0-9]{64}$/.test(record?.credentialHash || "") &&
    timingSafeEqual(Buffer.from(record.credentialHash, "hex"), Buffer.from(digest(token), "hex"));
}

function createWelcomeArrivalService({ load, save, lookupProfile, activate, now = Date.now, recordPrefix = RECORD_PREFIX }) {
  async function mutate(stationId, transition) {
    const key = recordPrefix + stationId;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const previous = await load(key);
      const { next, result } = await transition(previous, now());
      if (!next) return result;
      const revision = (previous?.arrivalRevision || 0) + 1;
      if (await save(key, { ...next, arrivalRevision: revision }, previous?.arrivalRevision)) {
        return result;
      }
    }
    throw new Error("Welcome arrival changed concurrently");
  }

  async function admin(command = {}) {
    const { action, stationId, eventId, profileId, occurredAt, givenName } = command;
    if (stationId !== STATION_ID) return unavailable();

    if (action === "provision" || action === "revoke" || action === "clear") {
      const token = action === "provision" ? randomBytes(32).toString("base64url") : null;
      return mutate(stationId, (record) => ({
        next: {
          credentialHash: token ? digest(token) : action === "clear" ? record?.credentialHash || null : null,
          seen: record?.seen || [],
          priorRequests: record?.priorRequests || [],
        },
        result: token ? { ok: true, stationId, token } : { ok: true },
      }));
    }

    const timestamp = typeof occurredAt === "string" ? Date.parse(occurredAt) : NaN;
    if (action !== "confirm" || typeof eventId !== "string" || !/^[\w.:-]{1,100}$/.test(eventId) ||
        typeof profileId !== "string" || !PROFILE_ID.test(profileId) || !Number.isFinite(timestamp)) {
      return unavailable();
    }

    return mutate(stationId, async (record, time) => {
      if (!record?.credentialHash || timestamp > time + FUTURE_TOLERANCE_MS || timestamp + ARRIVAL_WINDOW_MS <= time) {
        return { result: unavailable() };
      }

      const seen = (record.seen || []).filter((entry) => entry.expiresAt > time);
      const expiresAt = timestamp + ARRIVAL_WINDOW_MS;
      if (seen.some((entry) => entry.eventId === eventId)) {
        return { result: { ok: true, duplicate: true } };
      }
      const next = { credentialHash: record.credentialHash, seen, priorRequests: record.priorRequests || [] };
      if (seen.length >= MAX_RECENT_EVENTS) {
        next.blockedUntil = Math.max(expiresAt, record.blockedUntil || 0);
        return { next, result: { ok: false, code: "WELCOME_ARRIVAL_AMBIGUOUS" } };
      }

      if (record.blockedUntil > time || record.pending?.expiresAt > time ||
          (record.claim?.expiresAt > time && (!record.claim.ready || timestamp <= record.claim.claimedAt))) {
        next.seen = [...seen, { eventId, expiresAt }];
        next.blockedUntil = Math.max(expiresAt, record.blockedUntil || 0, record.pending?.expiresAt || 0, record.claim?.expiresAt || 0);
        return { next, result: { ok: false, code: "WELCOME_ARRIVAL_AMBIGUOUS" } };
      }

      const shopper = await lookupProfile(profileId);
      if (!shopper) return { result: unavailable() };
      next.seen = [...seen, { eventId, expiresAt }];
      next.pending = {
        profileId,
        expiresAt,
        firstName: verifiedFirstName(givenName) || verifiedFirstName(shopper.preferredName),
        returning: shopper.returning,
      };
      return { next, result: { ok: true } };
    });
  }

  async function start({ stationId, token, requestId } = {}) {
    if (stationId !== STATION_ID || typeof requestId !== "string" || !REQUEST_ID.test(requestId)) {
      return unavailable();
    }
    const attemptId = randomUUID();
    const claim = await mutate(stationId, (record, time) => {
      if (!hasCredential(record, token) || record.blockedUntil > time) return { result: null };
      if (record.claim?.expiresAt > time && record.claim.requestId === requestId) {
        if (record.claim.ready) return { result: record.claim };
        if (record.claim.activatingUntil > time) throw new Error("Welcome activation is in progress");
        const claim = { ...record.claim, attemptId, activatingUntil: time + ACTIVATION_LEASE_MS };
        return { next: { ...record, claim }, result: claim };
      }
      const priorRequests = record.priorRequests || [];
      if (!(record.pending?.expiresAt > time) || priorRequests.includes(requestId)) return { result: null };
      const claim = { ...record.pending, requestId, sessionId: randomUUID(), claimedAt: time,
        attemptId, activatingUntil: time + ACTIVATION_LEASE_MS };
      const { pending, ...rest } = record;
      return { next: { ...rest, claim, priorRequests: [...priorRequests, requestId].slice(-MAX_RECENT_EVENTS) }, result: claim };
    });
    if (!claim) return unavailable();

    let result;
    try {
      result = await activate(claim);
    } finally {
      if (!result && !claim.ready) {
        await mutate(stationId, (record) => ({
          next: record?.claim?.attemptId === attemptId
            ? { ...record, claim: { ...record.claim, activatingUntil: 0 } }
            : undefined,
        }));
      }
    }
    if (!result) return unavailable();

    // An operator revoke or conflicting arrival can invalidate a claim while it activates.
    const accepted = await mutate(stationId, (record, time) => {
      if (!hasCredential(record, token) || record.claim?.sessionId !== claim.sessionId ||
          record.claim.expiresAt <= time || (!claim.ready && record.claim.attemptId !== attemptId)) {
        return { result: false };
      }
      return record.claim.ready
        ? { result: true }
        : { next: { ...record, claim: { ...record.claim, ready: true } }, result: true };
    });
    return accepted
      ? { ok: true, ...result, firstName: claim.firstName, returning: claim.returning }
      : unavailable();
  }

  return { admin, start };
}

module.exports = { createWelcomeArrivalService, RECORD_PREFIX, verifiedFirstName };
