import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [endpoint, expectedCommit] = process.argv.slice(2);
assert.match(endpoint || "", /^https:\/\/[a-z0-9]+\.execute-api\.us-east-1\.amazonaws\.com\/isolated$/);
assert.match(expectedCommit || "", /^[a-f0-9]{40}$/);
const name = "snoozer-staging-rehearsal";
const alias = "ascension-candidate";
const scratch = mkdtempSync(join(tmpdir(), "ascension-visit-proof-"));
const receipts = [];
const stations = [
  ["welcome-01", "welcome"], ["pod-6-ipad-01", "pod"],
  ["ask-snoozer-01", "ask_snoozer"], ["checkout-01", "checkout"],
];
const uuid = randomUUID();
function invoke(event, qualifier = alias) {
  const request = join(scratch, "request.json");
  const reply = join(scratch, "reply.json");
  writeFileSync(request, JSON.stringify(event));
  const details = JSON.parse(execFileSync("aws", [
    "lambda", "invoke", "--function-name", name, "--qualifier", qualifier,
    "--region", "us-east-1", "--payload", "fileb://" + request, "--output", "json", reply,
  ], { encoding: "utf8" }));
  assert.equal(details.FunctionError, undefined);
  return JSON.parse(readFileSync(reply, "utf8"));
}
async function invokeHttp(path, { body, headers, method } = {}) {
  const result = await fetch(endpoint + path, { method: method || (body !== undefined ? "POST" : "GET"),
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await result.json().catch(() => null);
  return { status: result.status, data: data?.data || data?.error || data, headers: result.headers };
}
const provisioned = new Map();
let arrivalToken;
let current;
const visitHeaders = ({ station, credential }) => ({ "x-showroom-station": station, "x-showroom-visit": credential });
try {
  const health = await invokeHttp("/health");
  assert.equal(health.data?.commit, expectedCommit);
  const preflight = (origin) => invokeHttp("/journey/resolve", { method: "OPTIONS", headers: {
    origin, "access-control-request-method": "POST", "access-control-request-headers": "x-showroom-visit",
  } });
  assert.equal((await preflight("https://staging.d1yszajjlde5t5.amplifyapp.com")).headers.get("access-control-allow-origin"),
    "https://staging.d1yszajjlde5t5.amplifyapp.com");
  assert.equal((await preflight("http://localhost:5173")).headers.get("access-control-allow-origin"), null);
  assert.equal((await invokeHttp("/journey/resolve", { body: { surface: "welcome" } })).status, 401);
  assert.equal((await invokeHttp("/identity/check-in", { body: {} })).status, 404);
  receipts.push("deployed release, explicit routes, origin restriction, protected journey");

  // Use the prior private version only to issue a new identity with no contact information.
  const issued = invoke({ rawPath: "/identity/snooze-code", requestContext: { http: { method: "POST" } },
    body: JSON.stringify({ sessionId: uuid, reason: "manual_create", sourceSurface: "ascension_rehearsal" }) }, "6");
  const profileId = JSON.parse(issued.body).data?.profileId;
  assert(profileId && /^shopper#[0-9]{6}$/.test(profileId), "Synthetic profile issuance failed");
  for (const [stationId] of stations) {
    const provision = invoke({ showroomStation: { action: "provision", stationId } });
    assert(provision?.token, "Station provisioning failed for " + stationId);
    provisioned.set(stationId, provision.token);
  }
  const stationId = "welcome-01";
  const station = invoke({ showroomArrival: { stationId, action: "provision" } });
  arrivalToken = station.token;
  assert(station.ok && arrivalToken);
  const confirmed = invoke({ showroomArrival: { stationId, action: "confirm", eventId: uuid,
    occurredAt: new Date().toISOString(), givenName: "Avery", profileId } });
  assert(confirmed.ok, "Synthetic arrival confirmation failed");
  const welcome = await invokeHttp("/welcome/arrival/start", {
    headers: { "x-showroom-enrollment": provisioned.get(stationId) },
    body: { stationId, requestId: uuid, token: arrivalToken },
  });
  assert.equal(welcome.status, 200, "Verified Welcome failed with " + welcome.status);
  assert.equal(welcome.data.identity.profileId, profileId);
  assert.equal(welcome.data.firstName, "Avery");
  const journey = welcome.data.activeJourney.journeyId;
  current = { station: stationId, credential: welcome.data.visit.credential };
  for (const [destination, surface] of stations) {
    if (destination !== current.station) {
      const pass = await invokeHttp("/visit/handoff", { headers: visitHeaders(current), body: { stationId: destination } });
      assert.equal(pass.status, 200, "Pass issuance failed");
      const redeemed = await invokeHttp("/visit/redeem", { headers: {
        "x-showroom-station": destination, "x-showroom-enrollment": provisioned.get(destination),
      }, body: { handoff: pass.data.handoff } });
      assert.equal(redeemed.status, 200, "Pass redemption failed");
      assert.equal(redeemed.data.sessionId, welcome.data.identity.sessionId);
      assert.equal(redeemed.data.profileId, profileId);
      current = { station: destination, credential: redeemed.data.credential };
    }
    const route = "/journey/resolve";
    const resumed = await invokeHttp(route, { headers: visitHeaders(current), body: { surface } });
    assert.equal(resumed.status, 200, destination + " failed at the journey route with " + resumed.status);
    assert.equal(resumed.data.activeJourney.journeyId, journey);
    receipts.push(destination + " resumed the same verified visit");
  }
  const ended = await invokeHttp("/visit/end", { headers: visitHeaders(current), body: {} });
  assert.equal(ended.status, 200);
  current = null;
  receipts.push("visit termination acknowledged");
  console.log(JSON.stringify({ commit: expectedCommit, receipts }));
} finally {
  if (arrivalToken) invoke({ showroomArrival: { stationId: "welcome-01", action: "revoke" } });
  for (const [stationId] of provisioned) invoke({ showroomStation: { action: "revoke", stationId } });
  rmSync(scratch, { recursive: true, force: true });
}
