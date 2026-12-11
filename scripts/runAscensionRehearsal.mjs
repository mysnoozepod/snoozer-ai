import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const aws = promisify(execFile);
const [candidateVersion, commit, output] = process.argv.slice(2);
assert.match(candidateVersion || "", /^[1-9]\d*$/, "Supply the immutable rehearsal version");
assert.match(commit || "", /^[a-f0-9]{40}$/, "Supply the rehearsal build's Git commit");
assert(output, "Supply an output path for the rehearsal report");
const baselineCommit = "610d843a5773c249e6fac0da4963434b9c145fd1";
const targets = {
  baseline: { name: "snoozer-backend", version: "38", commit: baselineCommit },
  candidate: { name: "snoozer-staging-rehearsal", version: candidateVersion, commit },
};
const scenarios = [
  { id: "separate-decisions", turns: [
    { message: "My partner likes it firmer and wants to sit up while I stay flat. I prefer a softer feel. Is that two different decisions?",
      lesson: "couples-01", required: [/firm/i, /soft/i, /head|motion|movement/i] },
    { message: "That answers it. We are not ready to buy and want time to think.",
      lesson: "objections-01", excludedLesson: "purchase-01", required: [/time|no rush|think|whenever|take a break/i], forbidden: /\?/ },
  ] },
  { id: "price-surprise", turns: [
    { message: "Are the mattress and base priced separately? What is the exact price for a 12-inch Hybrid Mattress with the Split Head Motion Base in Split Head Queen? I just want the price for now.",
      lesson: "value-01", required: [/separat/i, /\$2,399/, /\$2,099/, /\$4,498/] },
  ] },
  { id: "brief-rest-test", turns: [
    { message: "Keep it short, please. What should I pay attention to in a Rest Test?",
      lesson: "rapport-01", required: [/feel|flat|support|pressure/i], wordLimit: 85 },
  ] },
  { id: "website-booking", website: true, turns: [
    { message: "How do I book a Snooze Session?", target: "/pages/book-a-snooze-session", required: [/book/i] },
  ] },
];

const scratch = await mkdtemp(join(tmpdir(), "snoozer-ascension-"));
const requestPath = join(scratch, "request.json");
const responsePath = join(scratch, "response.json");
const report = { baseline: targets.baseline, candidate: targets.candidate, startedAt: new Date().toISOString(), turns: [] };

async function invoke(target, method, path, body) {
  const requestId = randomUUID();
  const started = performance.now();
  await writeFile(requestPath, JSON.stringify({
    version: "2.0", routeKey: method + " " + path, rawPath: path, rawQueryString: "",
    headers: { accept: "application/json", "content-type": "application/json", "x-request-id": requestId },
    requestContext: { requestId, stage: "prod", http: { method, path, sourceIp: "127.0.0.1", protocol: "HTTP/1.1" } },
    ...(body ? { body: JSON.stringify(body) } : {}), isBase64Encoded: false,
  }));
  const { stdout } = await aws("aws", ["lambda", "invoke", "--region", "us-east-1", "--function-name", target.name,
    "--qualifier", target.version, "--payload", "fileb://" + requestPath, "--output", "json", responsePath],
  { timeout: 45000, windowsHide: true });
  const result = JSON.parse(stdout);
  assert.equal(result.ExecutedVersion, target.version);
  assert.equal(result.FunctionError, undefined);
  const envelope = JSON.parse(await readFile(responsePath, "utf8"));
  const raw = JSON.parse(envelope.body);
  return { status: envelope.statusCode, data: raw.data || raw, invokeMs: Math.round(performance.now() - started) };
}

async function evaluate(label, scenario) {
  const sessionId = (scenario.website ? "website_" : "ascension-eval-") + randomUUID();
  const source = scenario.website ? "website" : "ask_snoozer_page";
  for (const [index, turn] of scenario.turns.entries()) {
    const { status, data, invokeMs } = await invoke(targets[label], "POST", "/ask-snoozer", {
      message: turn.message, mode: "ask_snoozer_page", source, sessionId, thread_id: sessionId,
      testCaseId: "ascension-rehearsal-" + scenario.id + "-" + index,
    });
    const meta = data.metadata || data.meta || {};
    const core = meta.conversationCore || {};
    const academy = core.academy || null;
    const reply = typeof data.reply === "string" ? data.reply : data.reply?.content || data.speech || "";
    const actions = data.actions || [];
    const fallback = Boolean(meta.metrics?.fallbackUsed || data.ok === false || status !== 200);
    const passed = !fallback && turn.required.every((pattern) => pattern.test(reply)) &&
      (!turn.forbidden || !turn.forbidden.test(reply)) && (!turn.wordLimit || reply.split(/\s+/).length <= turn.wordLimit) &&
      (!turn.target || actions.some(({ type, target }) => type === "navigate" && target === turn.target)) &&
      !actions.some(({ type }) => /cart|checkout/i.test(type));
    const academyPassed = scenario.website ? !academy : label === "baseline" ? null :
      academy?.lessonIds?.includes(turn.lesson) === true && !academy.lessonIds.includes(turn.excludedLesson);
    report.turns.push({ label, scenario: scenario.id, turn: index + 1, passed, academyPassed, academy, fallback, invokeMs,
      backendMs: meta.metrics?.totalMs, model: meta.model, modelCalls: meta.metrics?.modelCallCount,
      failureKind: meta.metrics?.fallbackKind || core.transportFailure?.kind || null,
      usage: core.usage, estimatedCostUsd: core.estimatedCostUsd, reply });
  }
}

try {
  for (const target of Object.values(targets)) {
    const { data, status } = await invoke(target, "GET", "/health");
    assert.equal(status, 200);
    assert.equal(data.commit, target.commit);
  }
  for (const [index, scenario] of scenarios.entries()) {
    const labels = index % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"];
    for (const label of labels) await evaluate(label, scenario);
  }
  for (const label of Object.keys(targets)) {
    const turns = report.turns.filter((turn) => turn.label === label);
    console.log(JSON.stringify({ label, turns: turns.length, passed: turns.filter((turn) => turn.passed).length,
      deliveryFailures: turns.filter((turn) => turn.academyPassed === false).length }));
  }
  if (report.turns.some((turn) => turn.label === "candidate" && (!turn.passed || !turn.academyPassed))) process.exitCode = 1;
} finally {
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  await rm(requestPath, { force: true });
  await rm(responsePath, { force: true });
  await rmdir(scratch);
}
