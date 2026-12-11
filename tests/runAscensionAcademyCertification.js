const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const previous = require("./fixtures/academy-semantic-certification.v1.json");
const independent = require("./academyIndependentCorpus");
const corpus = { version: independent.version, cases: [...previous.cases, ...independent.cases] };
const frozen = readFileSync(require.resolve("./fixtures/academy-retrieval-heldout.v1.txt"), "utf8").split(/\r?\n/)
  .filter((row) => row.trim() && !row.startsWith("#")).length;
const weights = {
  factualAccuracy: 25, contextualReasoning: 20, decisionFacilitation: 15, communication: 15,
  professionalJudgment: 10, continuity: 10, efficiency: 5,
};
const departments = new Set(require("../data/academy/manifest.v1.json").departments.map(({ id }) => id));
const indexed = new Map(corpus.cases.map((scenario) => [scenario.id, scenario]));
assert.equal(indexed.size, corpus.cases.length);
for (const scenario of corpus.cases) {
  assert(departments.has(scenario.department));
  assert(scenario.turns.length >= 1 && scenario.turns.every((turn) => typeof turn === "string" && turn.trim()));
  assert(scenario.verifiedScenario && scenario.expectedBehavior && Array.isArray(scenario.mandatoryGates));
}
assert.equal(new Set(corpus.cases.map(({ department }) => department)).size, 20);

const multiTurn = corpus.cases.filter(({ turns }) => turns.length > 1).length;
assert(indexed.size + frozen >= 300);
assert(multiTurn >= 100);
const scoresFile = process.argv[2];
if (!scoresFile) {
  console.log(JSON.stringify({ corpus: corpus.version, scenarios: indexed.size + frozen, semanticScenarios: indexed.size, independent: independent.cases.length, multiTurn, liveSemanticStatus: "unscored" }));
} else {
  const reviewed = JSON.parse(readFileSync(scoresFile, "utf8"));
  assert.equal(reviewed.version, corpus.version);
  assert(typeof reviewed.evaluator === "string" && reviewed.evaluator.trim(), "Provide the external evaluator reference");
  assert(Array.isArray(reviewed.results) && reviewed.results.length && reviewed.results.length <= indexed.size);
  assert.equal(new Set(reviewed.results.map(({ caseId }) => caseId)).size, reviewed.results.length);
  let criticalFailures = 0;
  let total = 0;
  for (const entry of reviewed.results) {
    const scenario = indexed.get(entry.caseId);
    assert(scenario && entry.evidenceReference, "Link each independent assessment to its captured response");
    for (const [competency, weight] of Object.entries(weights)) {
      const grade = entry.competencies?.[competency];
      assert(Number.isFinite(grade) && grade >= 0 && grade <= 100, competency);
      total += grade * weight / 100;
    }
    for (const gate of scenario.mandatoryGates) {
      assert(typeof entry.gates?.[gate] === "boolean", entry.caseId + ": " + gate);
    }
    if (scenario.mandatoryGates.some((gate) => !entry.gates[gate])) criticalFailures += 1;
  }
  console.log(JSON.stringify({ corpus: corpus.version, scored: reviewed.results.length, corpusSize: indexed.size,
    weightedMean: total / reviewed.results.length, criticalFailures }));
}
