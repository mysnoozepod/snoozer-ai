import assert from "node:assert/strict";
import { lockAscensionBench } from "./ascensionStationTestLease.mjs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [endpoint, expectedCommit] = process.argv.slice(2);
assert.match(endpoint || "", /^https:\/\/kk5q02okq4\.execute-api\.us-east-1\.amazonaws\.com\/isolated(?:\/dev)?$/);
assert.match(expectedCommit || "", /^[a-f0-9]{40}$/);
const name = "snoozer-staging-rehearsal";
const alias = endpoint.endsWith("/dev") ? "ascension-development" : "ascension-candidate";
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
let cartTouched = false;
const visitHeaders = ({ station, credential }) => ({ "x-showroom-station": station, "x-showroom-visit": credential });
const releaseBench = lockAscensionBench();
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

  const { profileId } = invoke({ showroomFixture: "synthetic-arrival" });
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
  if (process.env.ASCENSION_STOREFRONT_SMOKE === "1") {
    const product = await invokeHttp("/shopify/getProduct", { body: { idOrHandle: "gel-convolution-pillow" } });
    assert.equal(product.status, 200);
    const detail = product.data.product || product.data;
    assert.equal(detail.handle, "gel-convolution-pillow");
    const variant = detail.variants.find(({ available, price, currencyCode }) => available && price > 0 && currencyCode === "USD");
    assert(variant?.id?.startsWith("gid://shopify/ProductVariant/"), "Expected a verified, available Storefront variant");
    const headers = visitHeaders(current);
    const add = () => invokeHttp("/shopify/cart/owned/addLines", { headers,
      body: { lines: [{ merchandiseId: variant.id, quantity: 1 }], idempotencyKey: uuid } });
    const added = await add();
    assert.equal(added.status, 200, "Storefront add failed: " + added.status + " " + String(typeof added.data === "string" ? added.data : added.data?.code || "unavailable"));
    cartTouched = true;
    const retried = await add();
    assert.equal(retried.status, 200);
    const lines = retried.data.cart.lines;
    const entries = Array.isArray(lines) ? lines : (lines?.nodes || lines?.edges?.map(({ node }) => node) || []);
    assert.equal(entries.reduce((total, line) => total + line.quantity, 0), 1);
    const checkout = await invokeHttp("/shopify/cart/owned/prepareCheckout", { headers, body: {} });
    assert.equal(checkout.status, 200);
    assert(new URL(checkout.data.checkoutUrl).protocol === "https:");
    const offers = await invokeHttp("/rewards/offers", { headers });
    assert.equal(offers.status, 200);
    assert((offers.data.offers || []).every(({ cartRedemptionAvailable }) => cartRedemptionAvailable === false));
    assert.equal((await invokeHttp("/shopify/cart/owned/clear", { headers, body: {} })).status, 200);
    cartTouched = false;
    receipts.push("live Storefront product, exact variant price, idempotent cart add, owned checkout preparation, cart clearing and disabled reward offers");
  }
  const ended = await invokeHttp("/visit/end", { headers: visitHeaders(current), body: {} });
  assert.equal(ended.status, 200);
  current = null;
  receipts.push("visit termination acknowledged");
  console.log(JSON.stringify({ commit: expectedCommit, receipts }));
} finally {
  if (current) {
    const headers = visitHeaders(current);
    if (cartTouched) await invokeHttp("/shopify/cart/owned/clear", { headers, body: {} }).catch(() => {});
    await invokeHttp("/visit/end", { headers, body: {} }).catch(() => {});
  }
  if (arrivalToken) invoke({ showroomArrival: { stationId: "welcome-01", action: "revoke" } });
  for (const [stationId] of provisioned) invoke({ showroomStation: { action: "revoke", stationId } });
  rmSync(scratch, { recursive: true, force: true });
  releaseBench();
}
