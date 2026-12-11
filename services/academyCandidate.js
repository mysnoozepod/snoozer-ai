const { buildAcademyIndex, ACADEMY_GUIDANCE_BYTES, ACADEMY_ENTRY_LIMIT } = require("./snoozerAcademy");
const { buildAcademyRanking, rankAcademyLessons } = require("./academyRanking");
const manifest = require("../data/academy/manifest.v1.json");
const curriculum = require("../data/academy/curriculum.v1.json");
const { getAcademyVersion } = require("./academyMode");
const version = getAcademyVersion("hybrid");
let index;
function selectAcademyCandidate({ message, priorMessage, journey, mode = "hybrid" }) {
  index ||= buildAcademyRanking(buildAcademyIndex(manifest, curriculum).entries);
  const { ranked, safety, cues } = rankAcademyLessons(index, { message, priorMessage, journey, mode });
  const entries = [];
  const departments = new Set();
  const multiIntent = /\b(?:and|but|also|separately|plus|besides|as well)\b/i.test(String(message).slice(0, 1800));
  for (const { lesson, intent, score } of ranked) {
    if (entries.length >= ACADEMY_ENTRY_LIMIT) break;
    if (departments.has(lesson.departmentId)) continue;
    if (entries.length && (!multiIntent || score < ranked[0].score - 0.24 || safety.hardStop)) break;
    const proposed = { id: lesson.id, objective: intent, apply: lesson.decisionStrategy, stop: lesson.stoppingCondition };
    if (Buffer.byteLength(JSON.stringify({ version, entries: [...entries, proposed] })) > ACADEMY_GUIDANCE_BYTES) continue;
    entries.push(proposed);
    departments.add(lesson.departmentId);
  }
  const response = { version, entries };
  Object.defineProperty(response, "diagnostics", { value: {
    mode, cues, hardStop: safety.hardStop, suppressPurchase: safety.stopPurchase, protectedDetails: safety.privacy,
    suppressComplements: safety.suppressComplements, authorization: safety.authorization, explicitRejection: safety.rejected,
  } });
  return response;
}
module.exports = { selectAcademyCandidate, version };
