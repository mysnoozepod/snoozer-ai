const fs = require("node:fs");
const assert = require("node:assert/strict");
const { selectAcademyGuidance } = require("../services/snoozerAcademy");
const { lessons } = require("../data/academy/curriculum.v1.json");
const departments = new Map(lessons.map((lesson) => [lesson.id, lesson.departmentId]));
const scenarios = fs.readFileSync(require.resolve("./fixtures/academy-retrieval-heldout.v1.txt"), "utf8")
  .split(/\r?\n/).filter((line) => line.trim() && !line.startsWith("#")).map((line, i) => {
    const [primary, flags, message] = line.split("|");
    assert(message && (primary === "-" || [...departments.values()].includes(primary)), "Malformed case " + (i + 1));
    return { id: i + 1, primary, flags, message };
  });
const assessment = scenarios.map((scenario) => {
  const started = process.hrtime.bigint();
  const guidance = selectAcademyGuidance({ message: scenario.message });
  const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
  const selected = guidance.entries.map(({ id }) => departments.get(id));
  return {
    id: scenario.id, primary: scenario.primary, selected, durationMs,
    bytes: Buffer.byteLength(JSON.stringify(guidance)),
    primaryCorrect: scenario.primary === "-" ? !selected.length : selected[0] === scenario.primary,
    covered: scenario.primary === "-" ? !selected.length : selected.includes(scenario.primary),
    criticalFailure: scenario.flags === "no-sale" && guidance.entries.some((entry) => entry.objective === "facilitate"),
  };
});
const matched = assessment.filter(({ primary }) => primary !== "-");
const blank = assessment.filter(({ primary }) => primary === "-");
const times = assessment.map(({ durationMs }) => durationMs).sort((a, b) => a - b);
const totals = {
  academyVersion: selectAcademyGuidance({}).version, scenarios: assessment.length,
  expectedGuidance: matched.length, expectedNoMatch: blank.length,
  primaryCorrect: matched.filter(({ primaryCorrect }) => primaryCorrect).length,
  primaryCovered: matched.filter(({ covered }) => covered).length,
  noMatchCorrect: blank.filter(({ primaryCorrect }) => primaryCorrect).length,
  criticalFailures: assessment.filter(({ criticalFailure }) => criticalFailure).length,
  medianSelectionMs: times[Math.floor(times.length / 2)], p95SelectionMs: times[Math.ceil(times.length * .95) - 1],
  maxBytes: Math.max(...assessment.map(({ bytes }) => bytes)),
};
console.log(JSON.stringify(totals));
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ totals, assessment }, null, 2) + "\n");
if (process.env.ACADEMY_ENFORCE_RETRIEVAL === "1") {
  assert(totals.primaryCorrect >= .9 * totals.expectedGuidance, "Held-out primary department target");
  assert.equal(totals.criticalFailures, 0, "A refusal selected purchasing guidance");
}
