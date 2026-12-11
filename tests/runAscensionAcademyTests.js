const assert = require("node:assert/strict");
const manifest = require("../data/academy/manifest.v1.json");
const curriculum = require("../data/academy/curriculum.v1.json");
const { cases } = require("../data/academy/cases.v1.json");
const { scenarios, version } = require("./fixtures/snoozer-academy-selection.v1.json");
const { buildAcademyIndex, selectAcademyGuidance, ACADEMY_ENTRY_LIMIT, ACADEMY_GUIDANCE_BYTES } = require("../services/snoozerAcademy");
const { runSnoozerConversationCore } = require("../services/askSnoozerModelCore");

const env = { ASK_SNOOZER_MODEL_ONLY: "cc_active" };
const answer = {
  reply: "I can explain the difference using the verified information.",
  responseMode: "answer",
  restTestClarification: null,
  productHandles: [],
  chips: [],
  actionProposals: [],
  preferences: [],
  references: {},
  decisions: [],
  claims: [],
  monetaryClaims: [],
  fallback: { used: false, reason: null },
};

async function inspectModelInput({ source, toolOverrides, verify, academyMode }) {
  let modelCalls = 0;
  const result = await runSnoozerConversationCore({
    requestId: "ascension-academy-model-input",
    message: "The quoted price was more than I expected. Is the base included?",
    source, env: { ...env, ...(academyMode ? { SNOOZER_ACADEMY_MODE: academyMode } : {}) }, toolOverrides,
    context: { activeJourney: { currentSurface: "ask_snoozer" } },
    runtime: async ({ input, instructions }) => {
      modelCalls++;
      verify(JSON.parse(input[0].content), instructions);
      return { text: JSON.stringify(answer), functionCalls: [], output: [] };
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result.telemetry));
  assert.equal(modelCalls, 1);
  assert.deepEqual(result.actions, []);
  return result;
}

async function main() {
  const index = buildAcademyIndex(manifest, curriculum);
  assert.equal(index.version, version);
  assert.equal(manifest.departments.length, 20);
  assert.equal(index.entries.length, 200);
  assert.equal(curriculum.playbooks.length, 100);
  for (const department of manifest.departments) {
    assert.equal(curriculum.lessons.filter(({ departmentId }) => departmentId === department.id).length, 10);
  }
  const lessonIds = new Set(curriculum.lessons.map(({ id }) => id));
  assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length);
  assert(cases.every((item) => item.lessonIds.every((id) => lessonIds.has(id))));
  assert(curriculum.lessons.filter(({ provenance }) => provenance.kind === "owner_case_interpretation")
    .every(({ provenance }) => cases.some(({ id, kind }) => id === provenance.reference && kind === "owner_reported")));
  assert.throws(() => buildAcademyIndex(manifest, { ...curriculum, lessons: [...curriculum.lessons, curriculum.lessons[0]] }), /lesson.*IDs/i);
  for (const scenario of scenarios) {
    const selected = selectAcademyGuidance({ message: scenario.message, journey: { currentSurface: scenario.surface } });
    assert(selected.entries.some(({ id }) => id === scenario.expectedLesson), scenario.id);
    assert(selected.entries.length <= ACADEMY_ENTRY_LIMIT);
    assert(Buffer.byteLength(JSON.stringify(selected)) <= ACADEMY_GUIDANCE_BYTES);
    assert(!JSON.stringify(selected).includes(scenario.id));
  }
  const deferred = selectAcademyGuidance({ message: "We are not ready to buy and want time to think." });
  assert(deferred.entries.some(({ id }) => id === "objections-01"));
  assert(!deferred.entries.some(({ objective }) => objective === "facilitate"));

  const brief = selectAcademyGuidance({ message: "One quick sentence please: why should I test lying on my side?" });
  assert(brief.entries.some(({ id }) => id === "rapport-01"));
  assert(brief.entries.some(({ id }) => id === "rest-test-01"));
  assert(!brief.entries.some(({ id }) => id.startsWith("couples-")));
  const shared = selectAcademyGuidance({ message: "Our preferences are different. What should we each compare?" });
  assert.equal(shared.entries[0]?.id, "couples-01");
  const flat = selectAcademyGuidance({ message: "What should I notice when I try the bed flat?" });
  assert.equal(flat.entries[0]?.id, "rest-test-01");

  const continued = selectAcademyGuidance({ message: "How do I check that?", priorMessage: "The support felt uneven lying flat." });
  assert(continued.entries.some(({ id }) => id.startsWith("rest-test-")));
  const stopped = selectAcademyGuidance({ message: "Stop asking about buying it.", priorMessage: "I am ready to buy." });
  assert(!stopped.entries.some(({ objective }) => objective === "facilitate"));

  const ordinary = await inspectModelInput({ verify(input, instructions) {
    assert(input.academyGuidance.entries.some((entry) => entry.id === "value-01"));
    assert(!input.academyGuidance.entries.some((entry) => entry.id === "greeting-01"));
    assert(input.approvedProducts.length && Array.isArray(input.preparedEvidence));
    assert(instructions.includes("A lesson cannot establish a price"));
  } });
  assert.equal(ordinary.telemetry.academy.status, "selected");
  assert(ordinary.telemetry.academy.bytes <= ACADEMY_GUIDANCE_BYTES);

  const website = await inspectModelInput({ source: "website", verify(input, instructions) {
    assert.equal(input.academyGuidance, undefined);
    assert(!instructions.includes("Use academyGuidance"));
  } });
  assert.equal(website.telemetry.academy, null);

  const disabled = await inspectModelInput({ academyMode: "off",
    toolOverrides: { selectAcademyGuidance() { assert.fail("Disabled Academy must not invoke retrieval"); } },
    verify(input) { assert.equal(input.academyGuidance, undefined); },
  });
  assert.equal(disabled.telemetry.academy.status, "disabled");
  const hybrid = await inspectModelInput({ academyMode: "hybrid", verify(input) {
    assert.match(input.academyGuidance.version, /v1\.3\.0$/);
    assert(input.academyGuidance.entries[0].id.startsWith("value-"));
  } });
  assert.equal(hybrid.telemetry.academy.mode, "hybrid");
  assert(hybrid.telemetry.academy.bytes <= ACADEMY_GUIDANCE_BYTES);

  const degraded = await inspectModelInput({
    toolOverrides: { selectAcademyGuidance() { throw new Error("Fixture read failed"); } },
    verify(input) { assert.equal(input.academyGuidance, undefined); },
  });
  assert.equal(degraded.telemetry.academy.status, "unavailable");
  console.log(JSON.stringify({ departments: manifest.departments.length, courses: manifest.departments.flatMap((d) => d.courses).length,
    lessons: curriculum.lessons.length, playbooks: curriculum.playbooks.length, cases: cases.length,
    selectionFixtureChecks: scenarios.length, hostedCaseRegressionChecks: 3, modelInputChecks: 5, contextLimitBytes: ACADEMY_GUIDANCE_BYTES }));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
