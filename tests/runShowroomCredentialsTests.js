const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createShowroomCredentials } = require("../services/showroomCredentials");
const { stationAllowsJourney, createDeviceAuthorizer } = require("../routes/showroomCredentialRoutes");

async function main() {
  let time = 2000000000;
  let active = true;
  const rows = new Map();
  const identity = { profileId: "shopper#000000", sessionId: randomUUID() };
  const activeJourney = { journeyId: "fixture-journey", expiresAt: new Date((time + 3600) * 1000).toISOString() };
  const devices = {
    "welcome-01": { deviceMode: "welcome-kiosk" },
    "pod-6-ipad-01": { deviceMode: "pod-ipad", podId: "pod-6" },
    "ask-snoozer-01": { deviceMode: "ask-snoozer-kiosk" },
    "checkout-01": { deviceMode: "checkout-kiosk" },
  };
  const dependencies = {
    load: async (key) => structuredClone(rows.get(key)),
    async save(key, row, revision) {
      if (rows.get(key)?.authRevision !== revision) return false;
      rows.set(key, structuredClone({ ...row, sessionId: key }));
      return true;
    },
    currentVisit: async (row) => active && row.journeyId === activeJourney.journeyId && row.sessionId === identity.sessionId,
    getStation: (id) => devices[id],
    now: () => time,
  };
  const access = createShowroomCredentials({ ...dependencies, environment: "rehearsal" });
  const separate = createShowroomCredentials({ ...dependencies, environment: "another" });
  const enrollments = {};
  for (const stationId of Object.keys(devices)) enrollments[stationId] = await access.administerStation({ action: "provision", stationId });
  assert.equal(await access.administerStation({ action: "provision", stationId: "unknown" }), null);

  const welcome = { identity, activeJourney, stationId: "welcome-01", stationToken: enrollments["welcome-01"].token };
  assert.equal(await access.openVisit({ ...welcome, stationToken: "" }), null);
  const visit = await access.openVisit(welcome);
  assert.deepEqual(await access.openVisit(welcome), visit, "Welcome retries produce the same receipt");
  assert.equal(await access.authorize(identity.sessionId, "welcome-01"), null);
  assert.equal(await separate.authorize(visit.credential, "welcome-01"), null);
  assert.equal(await access.authorize(visit.credential, "pod-6-ipad-01"), null);
  assert.equal((await access.authorize(visit.credential, "welcome-01")).profileId, identity.profileId);

  let source = { stationId: "welcome-01", credential: visit.credential };
  for (const [stationId, surface] of [["pod-6-ipad-01", "pod"], ["ask-snoozer-01", "ask_snoozer"], ["checkout-01", "checkout"]]) {
    const { handoff } = await access.manageVisit({ ...source, action: "handoff", destination: stationId });
    assert.equal(await access.redeemHandoff({ handoff, stationId, stationToken: enrollments["welcome-01"].token }), null);
    const attempts = await Promise.all([0, 1].map(() =>
      access.redeemHandoff({ handoff, stationId, stationToken: enrollments[stationId].token })));
    assert.equal(attempts.filter(Boolean).length, 1);
    const receipt = attempts.find(Boolean);
    assert.equal(receipt.sessionId, identity.sessionId);
    assert.equal(receipt.journeyId, activeJourney.journeyId);
    const verified = await access.authorize(receipt.credential, stationId);
    assert(stationAllowsJourney(verified, { surface }));
    assert.equal(stationAllowsJourney(verified, { surface, event: { payload: { surface: "welcome", podId: "pod-1" } } }), false);
    source = { stationId, credential: receipt.credential };
  }
  const lapsed = await access.manageVisit({ ...source, action: "handoff", destination: "welcome-01" });
  time += 121;
  assert.equal(await access.redeemHandoff({ ...lapsed, stationId: "welcome-01", stationToken: welcome.stationToken }), null);
  const renewed = await access.manageVisit({ ...source, action: "renew" });
  assert.equal(renewed.credential, source.credential);
  assert(renewed.expiresAt > visit.expiresAt);
  active = false;
  assert.equal(await access.authorize(source.credential, source.stationId), null);
  active = true;

  const { ticket } = await access.createConnectionTicket(source.stationId, enrollments[source.stationId].token);
  const authorizer = createDeviceAuthorizer(access);
  const methodArn = "arn:aws:execute-api:us-east-1:123456789012:abcdefgh/rehearsal/$connect";
  const event = { requestContext: { routeKey: "$connect" }, queryStringParameters: { deviceId: source.stationId, ticket }, methodArn };
  await assert.rejects(authorizer({ ...event, requestContext: { routeKey: "subscribe" } }), /Unauthorized/);
  const policy = await authorizer(event);
  assert.equal(policy.policyDocument.Statement[0].Resource, methodArn);
  assert.equal(policy.context.deviceId, source.stationId);
  await assert.rejects(authorizer(event), /Unauthorized/);
  assert(await access.isStationCurrent(source.stationId, policy.context.deviceGeneration));
  assert.deepEqual(await access.administerStation({ action: "revoke", stationId: source.stationId }), { stationId: source.stationId, revoked: true });
  assert.equal(await access.isStationCurrent(source.stationId, policy.context.deviceGeneration), false);
  assert.equal(await access.authorize(source.credential, source.stationId), null);
  assert.deepEqual(await access.manageVisit({ stationId: "welcome-01", credential: visit.credential, action: "end" }), { ended: true });
  assert.equal(await access.authorize(visit.credential, "welcome-01"), null);
  assert.equal(await access.openVisit(welcome), null, "Ending a visit invalidates the previous Welcome receipt");
  assert(!JSON.stringify([...rows]).includes(visit.credential.split(".")[1]));
  console.log("Showroom credential lifecycle checks passed for Welcome, Pod, Ask Snoozer and Checkout");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
