const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");

const STATION_LIFETIME = 30 * 24 * 60 * 60;
const STATION_LEASE = 30 * 60;
const TRANSFER_LIFETIME = 120;
const CONNECTION_LIFETIME = 15 * 60;
const TICKET_LIFETIME = 60;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const REFERENCE = /^[A-Za-z0-9_-]{22}$/;

const token = () => randomBytes(32).toString("base64url");
const reference = () => randomBytes(16).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

function matches(input, hash) {
  return typeof input === "string" && SECRET.test(input) && typeof hash === "string" &&
    /^[a-f0-9]{64}$/.test(hash) && timingSafeEqual(Buffer.from(sha(input), "hex"), Buffer.from(hash, "hex"));
}

function split(value) {
  if (typeof value !== "string" || value.length !== 66) return [];
  const [id, secret] = value.split(".");
  return REFERENCE.test(id) && SECRET.test(secret) ? [id, secret] : [];
}

function createShowroomCredentials({ load, save, currentVisit, getStation, environment, afterEnd, now = () => Math.floor(Date.now() / 1000) }) {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(environment)) throw new Error("Invalid showroom credential environment");
  const key = (type, id) => "showroom_auth#" + environment + "#" + type + "#" + id;
  const station = (id) => typeof id === "string" && /^[a-z0-9-]{1,48}$/.test(id) && getStation(id);

  async function change(recordId, transform) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const previous = await load(recordId);
      const change = await transform(previous, now());
      if (!change?.record) return change?.result || null;
      if (await save(recordId, { ...change.record, authRevision: (previous?.authRevision || 0) + 1 }, previous?.authRevision)) {
        return change.result;
      }
    }
    throw new Error("Showroom credential state changed concurrently");
  }

  async function administerStation({ action, stationId }) {
    if (!station(stationId) || !["provision", "revoke"].includes(action)) return null;
    const secret = action === "provision" ? token() : null;
    return change(key("station", stationId), (_, time) => {
      const generation = reference();
      const expiresAt = time + STATION_LIFETIME;
      return {
        record: { generation, expiresAt, ttl: expiresAt, secretHash: secret ? sha(secret) : null },
        result: secret ? { stationId, token: secret, expiresAt } : { stationId, revoked: true },
      };
    });
  }

  async function stationRecord(stationId) {
    if (!station(stationId)) return null;
    const record = await load(key("station", stationId));
    return record?.secretHash && record.expiresAt > now() ? record : null;
  }

  async function verifyStation(stationId, stationToken) {
    const record = await stationRecord(stationId);
    return matches(stationToken, record?.secretHash) ? { stationId, generation: record.generation } : null;
  }

  async function isStationCurrent(stationId, generation) {
    return typeof generation === "string" && REFERENCE.test(generation) &&
      (await stationRecord(stationId))?.generation === generation;
  }

  async function journeyIsCurrent(record, time) {
    return Boolean(record && !record.ended && record.expiresAt > time && await currentVisit({ ...record, sessionId: record.visitSessionId }));
  }

  // Only a verified Welcome arrival supplies this identity and journey.
  async function openVisit({ identity, activeJourney, stationId, stationToken }) {
    const enrolled = await verifyStation(stationId, stationToken);
    const expiresAt = Math.floor(Date.parse(activeJourney?.expiresAt) / 1000);
    if (stationId !== "welcome-01" || !enrolled || !identity?.profileId || !identity.sessionId ||
        !activeJourney?.journeyId || !(expiresAt > now())) return null;
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(identity.sessionId)) return null;
    const visit = Buffer.from(identity.sessionId.replaceAll("-", ""), "hex").toString("base64url");
    return change(key("visit", visit), (previous, time) => {
      if (previous && (previous.ended || previous.profileId !== identity.profileId ||
          previous.journeyId !== activeJourney.journeyId || previous.expiresAt <= time)) return null;
      const nonce = previous?.welcomeNonce || reference();
      const secret = createHmac("sha256", stationToken).update(nonce).digest("base64url");
      const current = previous?.grants?.[stationId];
      if (current) {
        return { result: current.expiresAt > time && current.generation === enrolled.generation &&
          matches(secret, current.secretHash) ? { credential: visit + "." + secret, expiresAt: current.expiresAt } : null };
      }
      const grant = { secretHash: sha(secret), generation: enrolled.generation, expiresAt: Math.min(expiresAt, time + STATION_LEASE) };
      return { record: { profileId: identity.profileId, visitSessionId: identity.sessionId, journeyId: activeJourney.journeyId,
        expiresAt, ttl: expiresAt, welcomeNonce: nonce, grants: { [stationId]: grant } },
        result: { credential: visit + "." + secret, expiresAt: grant.expiresAt } };
    });
  }

  async function readGrant(credential, stationId) {
    const [id, secret] = split(credential);
    if (!id || !station(stationId)) return null;
    const recordId = key("visit", id);
    const record = await load(recordId);
    const grant = record?.grants?.[stationId];
    if (!matches(secret, grant?.secretHash) || grant.expiresAt <= now()) return null;
    const [current, enrolled] = await Promise.all([
      journeyIsCurrent(record, now()), isStationCurrent(stationId, grant.generation),
    ]);
    return current && enrolled ? { id, recordId, record, grant, secret } : null;
  }

  async function authorize(credential, stationId) {
    const grant = await readGrant(credential, stationId);
    if (!grant) return null;
    const { profileId, visitSessionId, journeyId } = grant.record;
    return { profileId, sessionId: visitSessionId, journeyId, stationId, device: station(stationId) };
  }

  async function manageVisit({ action, credential, stationId, destination }) {
    const grant = await readGrant(credential, stationId);
    if (!grant || !["handoff", "renew", "end"].includes(action)) return null;
    if (action === "handoff" && (!station(destination) || destination === stationId)) return null;
    const nextSecret = token();
    const result = await change(grant.recordId, async (record, time) => {
      const active = record?.grants?.[stationId];
      if (active?.expiresAt <= time || active?.generation !== grant.grant.generation ||
          !matches(grant.secret, active?.secretHash) || !await journeyIsCurrent(record, time)) return null;
      if (action === "end") return {
        record: { ...record, ended: true, grants: {}, handoff: null }, result: { ended: true },
      };
      if (action === "handoff") {
        const expiresAt = Math.min(record.expiresAt, time + TRANSFER_LIFETIME);
        return {
          record: { ...record, handoff: { destination, expiresAt, secretHash: sha(nextSecret) } },
          result: { handoff: grant.id + "." + nextSecret, expiresAt },
        };
      }
      // Extend the current grant without invalidating already-dispatched requests or network retries.
      const expiresAt = Math.min(record.expiresAt, time + STATION_LEASE);
      return {
        record: { ...record, grants: { ...record.grants, [stationId]: { ...active, expiresAt } } },
        result: { credential, expiresAt },
      };
    });
    if (result?.ended && afterEnd) await afterEnd(grant.record.journeyId);
    return result;
  }

  async function redeemHandoff({ handoff, stationId, stationToken }) {
    const [id, secret] = split(handoff);
    if (!id) return null;
    const enrolled = await verifyStation(stationId, stationToken);
    if (!enrolled) return null;
    const nextSecret = token();
    return change(key("visit", id), async (record, time) => {
      const pending = record?.handoff;
      if (pending?.destination !== stationId || pending.expiresAt <= time || !matches(secret, pending.secretHash) ||
          !await journeyIsCurrent(record, time)) return null;
      const expiresAt = Math.min(record.expiresAt, time + STATION_LEASE);
      return {
        record: { ...record, handoff: null, grants: {
          ...record.grants, [stationId]: { secretHash: sha(nextSecret), generation: enrolled.generation, expiresAt },
        } },
        result: { credential: id + "." + nextSecret, expiresAt, profileId: record.profileId, sessionId: record.visitSessionId, journeyId: record.journeyId },
      };
    });
  }

  async function createConnectionTicket(stationId, stationToken) {
    const enrolled = await verifyStation(stationId, stationToken);
    if (!enrolled) return null;
    const id = reference();
    const secret = token();
    const expiresAt = now() + TICKET_LIFETIME;
    const record = { ...enrolled, expiresAt, ttl: expiresAt, secretHash: sha(secret), authRevision: 1 };
    if (!await save(key("ticket", id), record, undefined)) throw new Error("Connection ticket collision");
    return { ticket: id + "." + secret, expiresAt };
  }

  async function consumeConnectionTicket(stationId, ticket) {
    const [id, secret] = split(ticket);
    if (!id) return null;
    return change(key("ticket", id), async (record, time) => {
      if (record?.stationId !== stationId || record.expiresAt <= time || record.used ||
          !matches(secret, record.secretHash) || !await isStationCurrent(stationId, record.generation)) return null;
      return { record: { ...record, used: true }, result: {
        deviceId: stationId, deviceEnvironment: environment, deviceGeneration: record.generation,
        deviceExpiresAt: time + CONNECTION_LIFETIME,
      } };
    });
  }

  return { administerStation, verifyStation, authorize, openVisit, manageVisit, redeemHandoff, createConnectionTicket, consumeConnectionTicket, isStationCurrent };
}

module.exports = { createShowroomCredentials };
