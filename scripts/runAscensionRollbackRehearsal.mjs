import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const expectedCandidate = process.argv[2];
const expectedRollback = process.argv[3];
for (const commit of [expectedCandidate, expectedRollback]) assert.match(commit || "", /^[a-f0-9]{40}$/);
const functionName = "snoozer-staging-rehearsal";
const development = process.argv[4] === "--development";
assert(!process.argv[4] || development);
const candidate = development ? "ascension-development" : "ascension-candidate";
const rollback = "ascension-rollback";
const endpoint = "https://kk5q02okq4.execute-api.us-east-1.amazonaws.com/isolated" + (development ? "/dev" : "") + "/health";
function aws(...args) {
  return JSON.parse(execFileSync("aws", [...args, "--region", "us-east-1", "--output", "json", "--no-cli-pager"], { encoding: "utf8" }));
}
function read(name) {
  return aws("lambda", "get-alias", "--function-name", functionName, "--name", name);
}
function update(current, target) {
  return aws("lambda", "update-alias", "--function-name", functionName, "--name", candidate,
    "--function-version", target, "--revision-id", current.RevisionId);
}
async function verify(commit) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const result = await fetch(endpoint, { cache: "no-store" });
    const health = await result.json();
    if (result.ok && health.data?.commit === commit && health.data.shopifyAdmin === "disabled") return;
    await delay(1250);
  }
  throw new Error("The isolated health endpoint did not serve the expected immutable version");
}
const initial = read(candidate);
const previous = read(rollback);
assert.notEqual(initial.FunctionVersion, previous.FunctionVersion);
await verify(expectedCandidate);
let switched;
try {
  switched = update(initial, previous.FunctionVersion);
  await verify(expectedRollback);
} finally {
  if (switched) {
    const current = read(candidate);
    if (current.RevisionId !== switched.RevisionId) throw new Error("Another isolated rollout changed the alias. Inspect the current route.");
    update(current, initial.FunctionVersion);
    await verify(expectedCandidate);
  }
}
console.log(JSON.stringify({ rollback: "verified", alias: candidate, from: initial.FunctionVersion, rolledBackTo: previous.FunctionVersion,
  restoredTo: initial.FunctionVersion }));
