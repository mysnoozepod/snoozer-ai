const { inferAcademySignals, normalizedAcademyText } = require("./academySignals");

const ACADEMY_GUIDANCE_BYTES = 1000;
const ACADEMY_ENTRY_LIMIT = 2;
const STAGES = new Set(["welcome", "assessment", "results", "pod", "ask_snoozer", "cart", "checkout"]);
const EVIDENCE_KINDS = new Set(["owner_case_interpretation", "general_retail_methodology"]);
const normalize = normalizedAcademyText;

function requireField(condition, message) {
  if (!condition) throw new Error("Invalid Snoozer Academy: " + message);
}

function indexById(rows, label) {
  requireField(Array.isArray(rows) && rows.length, label + " required");
  const index = new Map(rows.map((row) => [row.id, row]));
  requireField(index.size === rows.length && rows.every(({ id }) => /^[a-z][a-z0-9-]+$/.test(id)), label + " IDs");
  return index;
}

function buildAcademyIndex(manifest, curriculum) {
  requireField(/^snoozer-academy\.v\d+\.\d+\.\d+$/.test(manifest.version) &&
    manifest.version === curriculum.version, "version mismatch");
  const departments = indexById(manifest.departments, "departments");
  const lessons = indexById(curriculum.lessons, "lessons");
  const playbooks = indexById(curriculum.playbooks, "playbooks");
  const allCourses = manifest.departments.flatMap((department) => department.courses);
  indexById(allCourses, "courses");
  const principles = new Set();
  for (const lesson of lessons.values()) {
    const department = departments.get(lesson.departmentId);
    requireField(department?.courses.some(({ id }) => id === lesson.courseId), lesson.id + " course");
    requireField(lesson.journeyStages.length > 0 && lesson.journeyStages.every((stage) => STAGES.has(stage)), lesson.id + " stages");
    requireField(lesson.relatedLessons.every((id) => id !== lesson.id && lessons.has(id)), lesson.id + " related lessons");
    requireField(EVIDENCE_KINDS.has(lesson.provenance?.kind) && typeof lesson.provenance.reference === "string" &&
      lesson.provenance.reference.trim(), lesson.id + " provenance");
    for (const field of ["title", "objective", "principle", "decisionPrerequisite", "decisionStrategy", "requiredEvidence",
      "technique", "preferredOutcome", "nextAction", "stoppingCondition", "commonMistake", "counterexample", "escalationCondition"]) {
      requireField(typeof lesson[field] === "string" && lesson[field].trim(), lesson.id + " " + field);
    }
    const fingerprint = normalize(lesson.principle);
    requireField(!principles.has(fingerprint), lesson.id + " duplicate principle");
    principles.add(fingerprint);
    requireField(!/\$\s*\d|gid:\/\/|\bguarantee(?:s|d)?\b/i.test(lesson.decisionStrategy), lesson.id + " protected claim");
    requireField(lesson.signals.length > 0 && lesson.signals.every((signal) => normalize(signal).length >= 4), lesson.id + " signals");
  }
  for (const playbook of playbooks.values()) {
    const lesson = lessons.get(playbook.lessonId);
    requireField(lesson?.intents.includes(playbook.intent) && playbook.stoppingCondition === lesson.stoppingCondition,
      playbook.id + " lesson association");
  }
  const playbookByLesson = new Map([...playbooks.values()].map((item) => [item.lessonId, item]));
  return {
    version: manifest.version,
    entries: [...lessons.values()]
      .filter((lesson) => lesson.reviewStatus === "engineering_reviewed" && lesson.approvalStatus === "behavioral_guidance")
      .map((lesson) => ({ lesson, playbook: playbookByLesson.get(lesson.id),
        intent: playbookByLesson.get(lesson.id)?.intent || lesson.intents[0],
        signals: lesson.signals.map((signal) => { const text = normalize(signal); return { text, words: text.split(" ").length }; }) })),
  };
}

let runtimeIndex;
function selectAcademyGuidance({ message, journey = {}, priorMessage }) {
  runtimeIndex ||= buildAcademyIndex(require("../data/academy/manifest.v1.json"), require("../data/academy/curriculum.v1.json"));
  const { text: turn, cues, topical, suppressPurchase, suppressComplements, hardStop } = inferAcademySignals(message, journey);
  const text = " " + turn + " ";
  const followsPreviousTurn = /\b(?:it|that|those|then|same|this one|instead)\b/.test(turn);
  const prior = followsPreviousTurn && priorMessage ? inferAcademySignals(priorMessage, journey) : null;
  const surfaces = new Set([journey.currentSurface, journey.previousSurface]);
  const ranked = runtimeIndex.entries.flatMap((entry) => {
    const department = entry.lesson.departmentId;
    if (suppressPurchase && entry.intent === "facilitate" ||
        suppressComplements && department === "complements" || hardStop && department !== "ethics") return [];
    const matches = entry.signals.filter((signal) => text.includes(" " + signal.text + " "));
    const currentScore = topical.get(department) || 0;
    const priorScore = entry.intent !== "facilitate" && (prior?.topical.get(department) || 0);
    const contextual = currentScore || (priorScore ? Math.min(8, Math.ceil(priorScore * 0.75)) : 0);
    const foundational = entry.lesson.id.endsWith("-01");
    if (!matches.length && !(contextual && foundational)) return [];
    if (priorScore && !currentScore && !matches.length && department === "purchase") return [];
    const stageBonus = entry.lesson.journeyStages.some((stage) => surfaces.has(stage)) ? 1 : 0;
    const phraseScore = matches.length ? Math.min(14, Math.max(...matches.map((signal) => signal.words)) * 3 + matches.length) : 0;
    const score = contextual + phraseScore + stageBonus;
    return [{ ...entry, score }];
  }).sort((a, b) => b.score - a.score || a.lesson.id.localeCompare(b.lesson.id));
  const entries = [];
  const usedDepartments = new Set();
  for (const { lesson, playbook, intent, score } of ranked) {
    if (entries.length === ACADEMY_ENTRY_LIMIT) break;
    if (score < 7 || usedDepartments.has(lesson.departmentId)) continue;
    const candidate = [...entries, { id: lesson.id, ...(playbook ? { playbook: playbook.id } : {}), objective: intent,
      principle: lesson.principle, apply: lesson.decisionStrategy, stop: lesson.stoppingCondition }];
    if (Buffer.byteLength(JSON.stringify({ version: runtimeIndex.version, entries: candidate })) <= ACADEMY_GUIDANCE_BYTES) {
      entries.push(candidate.at(-1));
      usedDepartments.add(lesson.departmentId);
    }
  }
  const guidance = { version: runtimeIndex.version, entries };
  Object.defineProperty(guidance, "diagnostics", { value: {
    cues, scores: entries.map(({ id }) => ranked.find(({ lesson }) => lesson.id === id).score),
    suppressPurchase, suppressComplements, hardStop,
  } });
  return guidance;
}

module.exports = { buildAcademyIndex, selectAcademyGuidance, ACADEMY_GUIDANCE_BYTES, ACADEMY_ENTRY_LIMIT };
