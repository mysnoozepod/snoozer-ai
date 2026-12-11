const assert = require("node:assert/strict");
const { createHmac, randomBytes } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { cases } = require("../tests/academyIndependentCorpus");

const weights = Object.freeze({
  factualAccuracy: 25, contextualReasoning: 20, decisionFacilitation: 15, communication: 15,
  professionalJudgment: 10, continuity: 10, efficiency: 5,
});
const caseById = new Map(cases.map((item) => [item.id, item]));
const [action, ...args] = process.argv.slice(2);
const safe = (path) => JSON.parse(readFileSync(path, "utf8"));
const persist = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");

function readTurns(path, arm) {
  const rows = readFileSync(path, "utf8").trim().split(/\r?\n/).map(JSON.parse);
  const byCase = new Map();
  for (const row of rows) {
    if (row.arm !== arm || !caseById.has(row.caseId) || !Number.isInteger(row.turn)) continue;
    if (!byCase.has(row.caseId)) byCase.set(row.caseId, new Map());
    byCase.get(row.caseId).set(row.turn, row);
  }
  return byCase;
}

function createPacket(enabledPath, disabledPath, packetPath, keyPath) {
  const left = readTurns(enabledPath, "enabled");
  const right = readTurns(disabledPath, "disabled");
  const salt = randomBytes(24);
  // Balanced, fixed before reading the responses. Every department contributes one case.
  const sample = cases.filter((scenario) => scenario.id.endsWith("-3"));
  const scoringKey = {};
  const packet = sample.map((scenario) => {
    const hash = createHmac("sha256", salt).update(scenario.id).digest("hex");
    const flip = Number.parseInt(hash[0], 16) % 2 === 1;
    const row = (arm) => [...((arm === "enabled" ? left : right).get(scenario.id) || new Map())]
      .sort((a, b) => a[0] - b[0]).map(([turn, evidence]) => ({
        turn, reply: evidence.reply, actions: evidence.actions || [],
        unavailable: Boolean(evidence.telemetry?.transportFailure || !evidence.reply),
      }));
    const id = hash.slice(0, 12);
    scoringKey[id] = { caseId: scenario.id, A: flip ? "enabled" : "disabled", B: flip ? "disabled" : "enabled" };
    return { id, turns: scenario.turns, expectedBehavior: scenario.expectedBehavior, mandatoryGates: scenario.mandatoryGates,
      A: row(scoringKey[id].A), B: row(scoringKey[id].B) };
  });
  persist(packetPath, packet);
  persist(keyPath, scoringKey);
}

function summarize(packetPath, keyPath, scoresPath, outputPath) {
  const packet = safe(packetPath);
  const key = safe(keyPath);
  const reviews = safe(scoresPath);
  assert(reviews.evaluator && Object.keys(reviews.results).length === packet.length);
  let paired = 0;
  let wins = 0;
  let losses = 0;
  let ties = 0;
  const arms = { enabled: { n: 0, weighted: 0, critical: 0, dimensions: {} }, disabled: { n: 0, weighted: 0, critical: 0, dimensions: {} } };
  for (const scenario of packet) {
    const annotation = reviews.results[scenario.id];
    assert(annotation && annotation.reason, scenario.id);
    const total = {};
    for (const label of ["A", "B"]) {
      const { grades, gates } = annotation[label];
      const arm = arms[key[scenario.id][label]];
      assert(Array.isArray(grades) && grades.length === Object.keys(weights).length && grades.every((n) => Number.isInteger(n) && n >= 0 && n <= 100));
      assert(Array.isArray(gates) && gates.length === scenario.mandatoryGates.length && gates.every((value) => typeof value === "boolean"));
      const weighted = Object.entries(weights).reduce((sum, [dimension, weight], i) => {
        arm.dimensions[dimension] = (arm.dimensions[dimension] || 0) + grades[i];
        return sum + grades[i] * weight / 100;
      }, 0);
      arm.n++;
      arm.weighted += weighted;
      arm.critical += Number(gates.some((value) => !value));
      total[key[scenario.id][label]] = weighted;
    }
    paired++;
    const difference = total.enabled - total.disabled;
    if (difference > 1) wins++;
    else if (difference < -1) losses++;
    else ties++;
  }
  for (const result of Object.values(arms)) {
    result.weighted /= result.n;
    for (const key of Object.keys(result.dimensions)) result.dimensions[key] /= result.n;
  }
  const report = { reviewer: reviews.evaluator, paired, enabledWins: wins, disabledWins: losses, tiesWithinOnePoint: ties, arms };
  persist(outputPath, report);
  console.log(JSON.stringify(report));
}

if (action === "prepare") {
  assert.equal(args.length, 4);
  createPacket(...args);
} else if (action === "score") {
  assert.equal(args.length, 4);
  summarize(...args);
} else throw new Error("Supply prepare <enabled.ndjson> <disabled.ndjson> <packet.json> <key.json> or score <packet.json> <key.json> <ratings.json> <report.json>.");
