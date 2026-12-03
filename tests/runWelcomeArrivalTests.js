const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createWelcomeArrivalService } = require("../services/welcomeArrival");

const stationId = "welcome-01";
const newProfile = "shopper#222222";
const returningProfile = "shopper#333333";

async function fixture(overrides = {}) {
  let record;
  let now = Date.parse("2026-12-02T19:00:00Z");
  const activations = [];
  const service = createWelcomeArrivalService({
    load: async () => structuredClone(record),
    save: async (_key, next, revision) => {
      if (record?.arrivalRevision !== revision) return false;
      record = structuredClone(next);
      return true;
    },
    now: () => now,
    lookupProfile: async (profileId) => {
      if (profileId === newProfile) return { returning: false, preferredName: "Marcus Doe" };
      if (profileId === returningProfile) return { returning: true, preferredName: "" };
      return null;
    },
    activate: async (claim) => {
      if (!claim.ready) activations.push(claim);
      return { identity: { profileId: claim.profileId, sessionId: claim.sessionId }, activeJourney: { journeyId: "journey-1" } };
    },
    ...overrides,
  });
  const enrollment = await service.admin({ action: "provision", stationId });
  const { token } = enrollment;
  return {
    service, activations, token,
    confirm: (eventId, profileId = newProfile, fields = {}) => service.admin({
      action: "confirm", stationId, eventId, profileId, occurredAt: new Date(now).toISOString(), ...fields,
    }),
    start: (requestId = randomUUID(), fields = {}) => service.start({ stationId, token, requestId, ...fields }),
    advance: (elapsed) => { now += elapsed; },
  };
}

async function main() {
  {
    const f = await fixture();
    const event = "door-entry-1";
    const request = randomUUID();
    assert.equal((await f.start()).ok, false);
    assert.equal((await f.confirm(event)).ok, true);
    assert.deepEqual(await f.confirm(event), { ok: true, duplicate: true });
    assert.equal((await f.start(randomUUID(), { token: "a".repeat(43) })).ok, false);
    assert.equal((await f.start(randomUUID(), { stationId: "pod-01" })).ok, false);
    const first = await f.start(request, { profileId: returningProfile, givenName: "Other" });
    assert.equal(first.identity.profileId, newProfile);
    assert.equal(first.firstName, "Marcus");
    assert.equal(first.returning, false);
    const retry = await f.start(request);
    assert.deepEqual(retry, first);
    assert.equal(f.activations.length, 1);
    assert.equal((await f.start()).ok, false);

    f.advance(2000);
    assert.equal((await f.confirm("door-entry-2", returningProfile, { givenName: "Zoë Briar" })).ok, true);
    assert.equal((await f.start(request)).ok, false);
    const next = await f.start();
    assert.equal(next.identity.profileId, returningProfile);
    assert.equal(next.firstName, "Zoë");
    assert.equal(f.activations.at(-1).profileId, returningProfile);
    assert.notEqual(first.identity.sessionId, f.activations.at(-1).sessionId);
  }
  {
    const f = await fixture();
    assert.equal((await f.confirm("unknown", "shopper#444444")).ok, false);
    assert.equal((await f.confirm("stale", newProfile, { occurredAt: "2026-12-02T18:54:00Z" })).ok, false);
    assert.equal((await f.confirm("future", newProfile, { occurredAt: "2026-12-02T19:01:00Z" })).ok, false);
    assert.equal((await f.confirm("pending", returningProfile, { givenName: "name@example.invalid" })).ok, true);
    const anonymous = await f.start();
    assert.equal(anonymous.firstName, "");
    assert.equal(anonymous.returning, true);
    f.advance(2000);
    await f.confirm("expiry");
    f.advance(300000);
    assert.equal((await f.start()).ok, false);
    assert.equal(f.activations.length, 1);
  }
  {
    const f = await fixture();
    const results = await Promise.all([f.confirm("one"), f.confirm("two", returningProfile)]);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(results.filter((result) => result.code === "WELCOME_ARRIVAL_AMBIGUOUS").length, 1);
    assert.equal((await f.start()).ok, false);
    await f.service.admin({ action: "clear", stationId });
    assert.deepEqual(await f.confirm("two", returningProfile), { ok: true, duplicate: true });
    assert.equal((await f.start()).ok, false);
    await f.confirm("three");
    await f.service.admin({ action: "revoke", stationId });
    assert.equal((await f.start()).ok, false);
    assert.equal(f.activations.length, 0);
  }
  {
    let complete;
    let started;
    const gate = new Promise((resolve) => { complete = resolve; });
    const activated = new Promise((resolve) => { started = resolve; });
    const f = await fixture({
      activate: async (claim) => {
        started();
        await gate;
        return { identity: { profileId: claim.profileId } };
      },
    });
    const request = randomUUID();
    await f.confirm("entry");
    const pending = f.start(request);
    await activated;
    await assert.rejects(f.start(request), /in progress/);
    assert.equal((await f.start()).ok, false);
    await f.confirm("late-overlap", returningProfile);
    complete();
    assert.equal((await pending).ok, false);
  }
  {
    let firstAttempt = true;
    const f = await fixture({
      activate: async (claim) => {
        if (firstAttempt) {
          firstAttempt = false;
          throw new Error("temporary write failure");
        }
        return { identity: { profileId: claim.profileId, sessionId: claim.sessionId } };
      },
    });
    await f.confirm("entry");
    const request = randomUUID();
    await assert.rejects(f.start(request), /temporary write failure/);
    assert.equal((await f.start()).ok, false);
    assert.equal((await f.start(request)).ok, true);
  }
  console.log("PASS Welcome arrival credentials, confirmation, returning status, expiry, replay, overlap and retry");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
