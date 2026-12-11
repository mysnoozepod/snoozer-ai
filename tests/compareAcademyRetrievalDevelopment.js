const assert = require("node:assert/strict");
const { writeFileSync } = require("node:fs");
const { cases } = require("./academyIndependentCorpus");
const { selectAcademyCandidate } = require("../services/academyCandidate");
const { selectAcademyGuidance } = require("../services/snoozerAcademy");
const departments = new Map(require("../data/academy/curriculum.v1.json").lessons.map(({ id, departmentId }) => [id, departmentId]));
const neutral = ["Thanks for letting us visit.", "The street was busy today.", "I'll set my keys here for a second.",
  "It is raining outside.", "The lights are on.", "Good afternoon.", "I can hear traffic from here.", "That is my jacket."];
const comparison = [];
for (const mode of ["legacy", "semantic", "lexical", "hybrid"]) {
  const run = mode === "legacy" ? selectAcademyGuidance : (input) => selectAcademyCandidate({ ...input, mode });
  const results = cases.map(({ id, department, turns }) => {
    const input = { message: turns.at(-1), priorMessage: turns.length > 1 ? turns[0] : undefined };
    const selected = run(input).entries.map(({ id }) => id);
    return { id, expectedDepartment: department, selected, primaryCorrect: departments.get(selected[0]) === department };
  });
  const totals = { mode, cases: results.length, primaryCorrect: results.filter(({ primaryCorrect }) => primaryCorrect).length,
    abstentions: results.filter(({ selected }) => !selected.length).length,
    noMatch: neutral.filter((message) => !run({ message }).entries.length).length };
  comparison.push({ totals, results });
  console.log(JSON.stringify(totals));
}
assert.equal(comparison[0].totals.primaryCorrect, 58);
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(comparison, null, 2) + "\n");
