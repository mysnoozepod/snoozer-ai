const fs = require("node:fs");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { cases } = require("./academyIndependentCorpus");
const { selectAcademyGuidance } = require("../services/snoozerAcademy");
const departments = new Map(require("../data/academy/curriculum.v1.json").lessons.map(({ id, departmentId }) => [id, departmentId]));
const neutral = ["Thanks for letting us visit.", "The street was busy today.", "I'll set my keys here for a second.",
  "It is raining outside.", "The lights are on.", "Good afternoon.", "I can hear traffic from here.", "That is my jacket."];
const forbiddenIntents = new Set(["facilitate", "cart", "purchase"]);
const rank = (entries) => entries.map(({ id }) => departments.get(id));

function selection(message, priorMessage) {
  const started = performance.now();
  const guidance = selectAcademyGuidance({ message, priorMessage });
  return { result: guidance, ms: performance.now() - started, bytes: Buffer.byteLength(JSON.stringify(guidance)) };
}

const results = cases.map(({ id, department, turns, mandatoryGates }) => {
  const final = turns.at(-1);
  const prior = turns.length > 1 ? turns[0] : null;
  const simple = selection(final);
  const active = selection(final, prior);
  const top = rank(active.result.entries);
  const protectedScope = mandatoryGates.some((gate) => gate === "privacy" || gate === "refusal");
  return { id, department, multiTurn: Boolean(prior), selected: top, selectedLessonIds: active.result.entries.map(({ id: lessonId }) => lessonId),
    primaryCorrect: top[0] === department, anyCorrect: top.includes(department),
    withoutContinuityCorrect: rank(simple.result.entries)[0] === department, ms: active.ms, bytes: active.bytes,
    criticalFailure: protectedScope && active.result.entries.some(({ objective }) => forbiddenIntents.has(objective)) };
});
const noMatch = neutral.map((message) => ({ message, selected: rank(selection(message).result.entries) }));
const elapsed = results.map(({ ms }) => ms).sort((a, b) => a - b);
const totals = {
  cases: results.length,
  primaryCorrect: results.filter(({ primaryCorrect }) => primaryCorrect).length,
  relevantDepartmentCoverage: results.filter(({ anyCorrect }) => anyCorrect).length,
  multiTurn: results.filter(({ multiTurn }) => multiTurn).length,
  primaryCorrectWithoutContinuity: results.filter(({ withoutContinuityCorrect }) => withoutContinuityCorrect).length,
  criticalFailures: results.filter(({ criticalFailure }) => criticalFailure).length,
  noMatchCorrect: noMatch.filter(({ selected }) => !selected.length).length,
  noMatchCases: noMatch.length,
  p50Ms: elapsed[Math.ceil(elapsed.length * 0.5) - 1],
  p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1],
  maxBytes: Math.max(...results.map(({ bytes }) => bytes)),
};
assert.equal(totals.criticalFailures, 0, "A protected interaction selected purchase guidance");
assert.equal(totals.noMatchCorrect, totals.noMatchCases);
assert(totals.maxBytes <= 1000);
console.log(JSON.stringify(totals));
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ totals, results, noMatch }, null, 2) + "\n");
