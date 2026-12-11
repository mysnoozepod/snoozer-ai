const fs = require("node:fs");
const { cases } = require("./academyIndependentCorpus");
const [enabled, disabled, output] = process.argv.slice(2);
const ids = new Map(cases.map((scenario) => [scenario.id, scenario]));

const p = (raw, q) => {
  const sorted = raw.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? +sorted[Math.ceil(sorted.length * q) - 1].toFixed(3) : null;
};
const summarizeTimes = (values) => ({ p50: p(values, 0.5), p90: p(values, 0.90), p95: p(values, 0.95) });
const totals = (rows, dimension) => rows.reduce((sum, row) => sum + (row.telemetry?.usage?.[dimension] || 0), 0);

function load(path) {
  const latest = new Map();
  for (const line of fs.readFileSync(path, "utf8").trim().split(/\r?\n/)) {
    const row = JSON.parse(line);
    latest.set(row.caseId + "/" + (row.turn ?? "invocation"), row);
  }
  return [...latest.values()];
}
function report(rows) {
  const grouped = Object.groupBy(rows, ({ caseId }) => caseId);
  const scenarios = Object.keys(grouped);
  const complete = scenarios.filter((id) => grouped[id].filter((row) => Number.isInteger(row.turn)).length === ids.get(id).turns.length);
  const transportFailures = Object.groupBy(rows.filter((row) => row.telemetry?.transportFailure?.kind),
    (row) => row.telemetry.transportFailure.kind);
  const fallbackReasons = Object.groupBy(rows.filter((row) => row.failure && !row.telemetry?.transportFailure?.kind),
    (row) => row.failure.startsWith("response_validation:") ? "response_validation" :
      row.failure === "invocation_error" ? "invocation_error" : "model_or_guard_fallback");
  return {
    scenariosAttempted: scenarios.length,
    fullScenariosCaptured: complete.length,
    multiTurnScenariosCaptured: complete.filter((id) => ids.get(id).turns.length > 1).length,
    departments: new Set(scenarios.map((id) => ids.get(id).department)).size,
    turnsAttempted: rows.length,
    answered: rows.filter((row) => row.status === "answered").length,
    academySelected: rows.filter((row) => row.telemetry?.academy?.status === "selected").length,
    transportFailures: Object.fromEntries(Object.entries(transportFailures).map(([key, value]) => [key, value.length])),
    otherFallbacks: Object.fromEntries(Object.entries(fallbackReasons).map(([key, value]) => [key, value.length])),
    proposedCommerceActions: rows.flatMap((row) => row.actions || []).filter((type) => /cart|checkout/i.test(type)).length,
    backendMs: summarizeTimes(rows.map((row) => row.telemetry?.totalMs)),
    modelMs: summarizeTimes(rows.map((row) => row.telemetry?.modelMs)),
    productRetrievalMs: summarizeTimes(rows.map((row) => row.telemetry?.retrievalWallMs)),
    academyMs: summarizeTimes(rows.map((row) => row.telemetry?.academy?.ms)),
    academyMaxBytes: Math.max(0, ...rows.map((row) => row.telemetry?.academy?.bytes || 0)),
    tokens: totals(rows, "total"),
    estimatedCostUsd: +totals(rows, "estimatedCostUsd").toFixed(4),
  };
}
const a = load(enabled);
const b = load(disabled);
const set = new Set(b.map((row) => row.caseId + "/" + row.turn));
const matched = a.filter((row) => set.has(row.caseId + "/" + row.turn));
const idSet = new Set(matched.map((row) => row.caseId + "/" + row.turn));
const matchedDisabled = b.filter((row) => idSet.has(row.caseId + "/" + row.turn));
const summary = { academyEnabled: report(a), academyDisabled: report(b),
  matchedTurns: matched.length, matchedEnabled: report(matched), matchedDisabled: report(matchedDisabled) };
const content = JSON.stringify(summary, null, 2) + "\n";
if (output) fs.writeFileSync(output, content);
console.log(content);
