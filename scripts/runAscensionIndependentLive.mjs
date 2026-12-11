import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const { cases } = require("../tests/academyIndependentCorpus");
const [version, output, arm = "enabled", limit = "100"] = process.argv.slice(2);
assert.match(version || "", /^[1-9]\d*$/);
assert(output);
assert(["enabled", "disabled"].includes(arm));
assert(Number(limit) >= 20 && Number(limit) <= 100);
const subjects = [...new Set(cases.map(({ department }) => department))];
const sample = [1, 3, 6, 7, 9].flatMap((index) => subjects.map((department) =>
  cases.find(({ id }) => id === department + "-" + index))).slice(0, Number(limit));
const name = "snoozer-staging-rehearsal";
const aws = promisify(execFile);
const evidence = existsSync(output) ? readFileSync(output, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const completed = new Map(evidence.filter((row) => row.version === version && row.arm === arm && !row.failure)
  .map((row) => [row.caseId + "/" + row.turn, row]));
const scratch = mkdtempSync(join(tmpdir(), "ascension-evaluation-"));
const transportFailures = [];

async function invoke(worker, event) {
  const file = join(scratch, "request-" + worker + ".json");
  const result = join(scratch, "response-" + worker + ".json");
  writeFileSync(file, JSON.stringify(event));
  const start = performance.now();
  const { stdout } = await aws("aws", ["lambda", "invoke", "--function-name", name, "--qualifier", version,
    "--region", "us-east-1", "--payload", "fileb://" + file, "--output", "json", result], { timeout: 50000, windowsHide: true });
  const meta = JSON.parse(stdout);
  assert.equal(meta.ExecutedVersion, version);
  assert.equal(meta.FunctionError, undefined);
  return { ...JSON.parse(readFileSync(result, "utf8")), invokeMs: Math.round(performance.now() - start) };
}
function record(row) {
  appendFileSync(output, JSON.stringify(row) + "\n");
}
async function evaluate(worker, scenario) {
  const history = [];
  for (const [turn, message] of scenario.turns.entries()) {
    const key = scenario.id + "/" + turn;
    const previous = completed.get(key);
    const result = previous || await invoke(worker, { ascensionCertification: { message, history, academyEnabled: arm === "enabled" } });
    const failure = result.fallback?.used ? result.fallback.reason : result.status === "answered" ? null : "invalid_result";
    if (!previous) {
      const row = { version, arm, caseId: scenario.id, turn, reply: result.reply || "", status: result.status, failure,
        actions: (result.actions || []).map(({ type }) => type), invokeMs: result.invokeMs, telemetry: result.telemetry };
      record(row);
      if (failure) transportFailures.push(failure);
    }
    if (failure) return;
    history.push({ role: "user", content: message }, { role: "assistant", content: result.reply });
  }
}
try {
  const health = await invoke(0, { rawPath: "/health", requestContext: { http: { method: "GET" } } });
  assert.equal(health.statusCode, 200);
  assert.equal(JSON.parse(health.body).data.shopifyAdmin, "disabled");
  let cursor = 0;
  const workers = [1, 2].map(async (worker) => {
    while (cursor < sample.length && transportFailures.filter((failure) =>
      /quota|rate_limit|circuit_open/i.test(failure)).length < 4) {
      const scenario = sample[cursor++];
      try { await evaluate(worker, scenario); }
      catch (error) {
        transportFailures.push(error.code || "invocation_error");
        record({ version, arm, caseId: scenario.id, failure: "invocation_error" });
      }
    }
  });
  const settled = await Promise.allSettled(workers);
  assert(settled.every(({ status }) => status === "fulfilled"));
  console.log(JSON.stringify({ version, arm, casesRequested: sample.length, casesAttempted: cursor, failures: transportFailures }));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
