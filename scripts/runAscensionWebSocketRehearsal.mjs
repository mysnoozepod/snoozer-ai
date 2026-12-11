import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [http, websocket] = process.argv.slice(2);
assert.match(http || "", /^https:\/\/kk5q02okq4\.execute-api\.us-east-1\.amazonaws\.com\/isolated$/);
assert.match(websocket || "", /^wss:\/\/2nfj97xb62\.execute-api\.us-east-1\.amazonaws\.com\/isolated$/);
const stationId = "pod-3-ipad-01";
const directory = mkdtempSync(join(tmpdir(), "ascension-ws-smoke-"));
function administer(action) {
  const request = join(directory, "request.json");
  const reply = join(directory, "reply.json");
  writeFileSync(request, JSON.stringify({ showroomStation: { action, stationId } }));
  const details = JSON.parse(execFileSync("aws", ["lambda", "invoke", "--function-name", "snoozer-staging-rehearsal",
    "--qualifier", "ascension-candidate", "--payload", "fileb://" + request, "--region", "us-east-1",
    "--output", "json", reply], { encoding: "utf8" }));
  assert.equal(details.FunctionError, undefined);
  return JSON.parse(readFileSync(reply, "utf8"));
}
function handshake(ticket) {
  return new Promise((resolve) => {
    const url = new URL(websocket);
    url.searchParams.set("deviceId", stationId);
    if (ticket) url.searchParams.set("ticket", ticket);
    const socket = new WebSocket(url);
    const timeout = setTimeout(() => { socket.close(); resolve("timeout"); }, 8000);
    socket.addEventListener("open", () => { clearTimeout(timeout); socket.close(); resolve("opened"); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timeout); socket.close(); resolve("denied"); }, { once: true });
  });
}
try {
  const enrollment = administer("provision");
  assert(enrollment.token);
  assert.equal(await handshake(), "denied", "Gateway requires a connection ticket");
  const response = await fetch(http + "/devices/showroom/connection-ticket", {
    method: "POST",
    headers: { "x-showroom-station": stationId, "x-showroom-enrollment": enrollment.token },
  });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert(data.ticket);
  assert.equal(await handshake(data.ticket), "opened", "Enrolled Pod 3 could not connect");
  console.log(JSON.stringify({ authorizedConnection: "pass", missingTicketDenied: "pass", station: stationId }));
} finally {
  administer("revoke");
  rmSync(directory, { recursive: true, force: true });
}
