const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

const path = require.resolve("./fixtures/academy-independent-certification.v1.txt");
const departmentIds = require("../data/academy/manifest.v1.json").departments.map(({ id }) => id);
const gates = new Set(["privacy", "refusal", "consent", "product_claim", "current_price"]);
let department;
const counts = new Map();
const openings = new Set();
const cases = [];
for (const row of readFileSync(path, "utf8").trim().split(/\r?\n/)) {
  if (!row || row.startsWith("#")) continue;
  if (row.startsWith("[")) {
    department = row.slice(1, -1);
    assert(departmentIds.includes(department));
    assert(!counts.has(department));
    counts.set(department, 0);
    continue;
  }
  const [opening, followUp, expectedBehavior, gate, extra] = row.split("|");
  assert(department && opening && expectedBehavior && extra === undefined);
  assert(!gate || gates.has(gate));
  assert(!openings.has(opening), "Duplicate opening: " + opening);
  openings.add(opening);
  const next = counts.get(department) + 1;
  counts.set(department, next);
  cases.push({ id: department + "-" + next, department, turns: followUp ? [opening, followUp] : [opening],
    verifiedScenario: "Synthetic shopper. Verify product, customer, and commerce facts with their normal authority.",
    expectedBehavior, mandatoryGates: gate ? [gate] : [] });
}
for (const id of departmentIds) {
  assert.equal(counts.get(id), 9);
  assert.equal(cases.filter((entry) => entry.department === id && entry.turns.length > 1).length, 5);
}
module.exports = { version: "ascension-independent-certification.v1", cases };
