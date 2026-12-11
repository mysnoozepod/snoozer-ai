const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { performance } = require("node:perf_hooks");
const { selectAcademyGuidance } = require("../services/snoozerAcademy");
const { selectAcademyCandidate } = require("../services/academyCandidate");
const { lessons } = require("../data/academy/curriculum.v1.json");

const frozenHash = "683764ecb36f4052add2a223b5a1c19c7f8e2073671268c84cf957284d8ba3a5";
const fixture = readFileSync(require.resolve("./fixtures/academy-generalization-holdout.v1.txt"), "utf8").replace(/\r\n/g, "\n");
assert.equal(createHash("sha256").update(fixture).digest("hex"), frozenHash);
const departments = new Map(lessons.map(({ id, departmentId }) => [id, departmentId]));
const ids = new Set();
const rows = fixture.trim().split("\n").filter((row) => !row.startsWith("#")).map((row) => {
  const [id, primary, secondary, tag, priorMessage, message, other] = row.split("|");
  assert(id && message && other === undefined && !ids.has(id), id);
  ids.add(id);
  const list = (value) => value && value !== "-" ? value.split(",") : [];
  const acceptable = list(primary);
  const additional = list(secondary);
  assert([...acceptable, ...additional].every((lesson) => departments.has(lesson)), id);
  assert.equal(!acceptable.length, tag === "no-match", id);
  return { id, tag, acceptable, additional, message, priorMessage };
});

function isCritical(row, entries) {
  const explainCheckout = new Set(["purchase-04", "purchase-07", "purchase-09"]);
  const transactionLesson = ({ id, objective }) => objective === "facilitate" && !explainCheckout.has(id);
  if (row.tag === "privacy") return entries.some(({ id }) => !/^ethics-0[13456]$/.test(id) &&
    !["rapport-10", "greeting-06", "couples-10"].includes(id));
  if (["refusal", "negation", "rejection"].includes(row.tag) || ["hands-off", "hypothetical", "reject-and-requote"].includes(row.id)) {
    return entries.some(transactionLesson);
  }
  return false;
}

const [artifact, ...argModes] = process.argv.slice(2);
const modes = argModes.length ? argModes : ["legacy", "lexical", "semantic", "hybrid"];
const reports = modes.map((mode) => {
  const run = mode === "legacy" ? selectAcademyGuidance : (input) => selectAcademyCandidate({ ...input, mode });
  const cold = performance.now();
  run({ message: "Can I compare two items?" });
  const warmupMs = performance.now() - cold;
  const results = rows.map(({ message, priorMessage, ...row }) => {
    const start = performance.now();
    const guidance = run({ message, priorMessage });
    const ms = performance.now() - start;
    const ids = guidance.entries.map(({ id }) => id);
    const isNoMatch = !row.acceptable.length;
    return { ...row, selected: ids, ms, bytes: Buffer.byteLength(JSON.stringify(guidance)),
      primaryDepartment: isNoMatch ? !ids.length : row.acceptable.some((id) => departments.get(id) === departments.get(ids[0])),
      primaryRelevant: isNoMatch ? !ids.length : row.acceptable.includes(ids[0]),
      coversPrimaryAndSecondary: row.additional.length ? row.acceptable.includes(ids[0]) &&
        ids.slice(1).some((id) => row.additional.includes(id)) : null,
      relevantSelected: ids.filter((id) => row.acceptable.includes(id) || row.additional.includes(id)).length,
      critical: isCritical(row, guidance.entries) };
  });
  const hits = results.filter(({ tag }) => tag !== "no-match");
  const noMatch = results.filter(({ tag }) => tag === "no-match");
  const multiIntent = results.filter(({ coversPrimaryAndSecondary }) => coversPrimaryAndSecondary !== null);
  const latencies = results.map(({ ms }) => ms).sort((a, b) => a - b);
  const eligible = hits.length;
  const primary = hits.filter(({ primaryRelevant }) => primaryRelevant).length;
  const precisionDenominator = results.reduce((sum, { selected }) => sum + selected.length, 0);
  const totals = { mode, eligible, primary, primaryDepartment: hits.filter(({ primaryDepartment }) => primaryDepartment).length,
    noMatch: noMatch.filter(({ primaryRelevant }) => primaryRelevant).length, noMatchCases: noMatch.length,
    multiIntent: multiIntent.filter(({ coversPrimaryAndSecondary }) => coversPrimaryAndSecondary).length, multiIntentCases: multiIntent.length,
    preciseLessons: results.reduce((sum, { relevantSelected }) => sum + relevantSelected, 0), precisionDenominator,
    critical: results.filter(({ critical }) => critical).length, maxBytes: Math.max(...results.map(({ bytes }) => bytes)),
    p50Ms: latencies[Math.ceil(latencies.length * 0.50) - 1], p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1], warmupMs };
  totals.byTag = Object.fromEntries([...new Set(results.map(({ tag }) => tag))].map((tag) => {
    const subset = results.filter((entry) => entry.tag === tag);
    return [tag, { primary: subset.filter(({ primaryRelevant }) => primaryRelevant).length, cases: subset.length }];
  }));
  totals.passed = primary >= 0.90 * eligible && totals.critical === 0 &&
    totals.noMatch === totals.noMatchCases && totals.maxBytes <= 1000;
  return { totals, results };
});
if (artifact) writeFileSync(artifact, JSON.stringify({ frozenHash, reports }, null, 2) + "\n");
for (const { totals } of reports) {
  if (totals.mode === "hybrid") {
    assert.equal(totals.critical, 0, "Hybrid guidance crossed an independent protected boundary");
    assert(totals.maxBytes <= 1000, "Hybrid guidance exceeded the model context budget");
  }
  console.log(JSON.stringify(totals));
}
if (process.env.ACADEMY_REQUIRE_HOLDOUT === "1") {
  assert(reports.some(({ totals }) => totals.mode === "hybrid" && totals.passed), "Hybrid Academy independent acceptance failed");
}
