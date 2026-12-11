const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { brotliDecompressSync } = require("node:zlib");
const { inferAcademySignals } = require("./academySignals");
const { academyWords, embedAcademyText, academySimilarity } = require("./academyStaticEmbedding");

const UNUSED_WORDS = new Set(("the was how when why where can what who am and are for which tell you your would should could have " +
  "had did does this that there their after said same about with from before into not like one will more right really here want " +
  "need just only most our them those these").split(" "));
const TITLE = 0;
const SIGNALS = 1;
const PRACTICE = 2;
const EXAMPLE = 3;
const FALLBACK_CLOSING = new Set(["recovery-02", "rapport-10", "greeting-06", "couples-10", "assessment-10",
  "trial-close-09", "trial-close-10", "purchase-08", "complements-09", "brand-02"]);
const PURCHASE_EXPLANATIONS = new Set(["purchase-04", "purchase-07", "purchase-09", "purchase-10"]);

function words(text) {
  return new Set(academyWords(text).filter((token) => /^[a-z]{3,}$/.test(token) && !UNUSED_WORDS.has(token))
    .map((token) => token.replace(/(?:ing|ed|s)$/, "")));
}

function academyProfileFields(lesson) {
  return [
    [lesson.title, lesson.objective],
    lesson.signals,
    [lesson.principle, lesson.decisionStrategy, lesson.requiredEvidence],
    [lesson.counterexample],
  ].map((fields) => fields.join(" "));
}

function loadLessonVectors(entries) {
  const meta = require("../data/academy/academy-lesson-vectors.v1.json");
  const curriculum = require("../data/academy/curriculum.v1.json");
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  const packed = readFileSync(join(__dirname, "../data/academy/academy-lesson-vectors.v1.br"));
  if (meta.lessonSha256 !== sha(JSON.stringify(curriculum)) || meta.vectorSha256 !== sha(packed) ||
      entries.length !== meta.lessonIds.length || entries.some(({ lesson }, i) => lesson.id !== meta.lessonIds[i])) {
    throw new Error("Academy lesson index is stale or damaged.");
  }
  const data = brotliDecompressSync(packed);
  const width = meta.fields * meta.dimensions;
  if (data.length !== width * entries.length * 4) throw new Error("Academy lesson index dimensions mismatch.");
  const floats = new Float32Array(width * entries.length);
  for (let i = 0; i < floats.length; i++) floats[i] = data.readFloatLE(i * 4);
  return entries.map((_, i) => Array.from({ length: meta.fields }, (_, j) => {
    const begin = i * width + j * meta.dimensions;
    return floats.subarray(begin, begin + meta.dimensions);
  }));
}

function buildAcademyRanking(entries) {
  const precomputed = loadLessonVectors(entries);
  const vocabulary = new Map();
  const profiles = entries.map((entry, index) => {
    const lesson = entry.lesson;
    const fields = academyProfileFields(lesson);
    const terms = fields.map(words);
    for (const token of new Set(terms.flatMap((set) => [...set]))) {
      vocabulary.set(token, (vocabulary.get(token) || 0) + 1);
    }
    return { ...entry, terms, vectors: precomputed[index] };
  });
  return { profiles, vocabulary };
}

function academyBoundaries(current) {
  const { text, cues, topical } = current;
  const has = (pattern) => pattern.test(text);
  const data = has(/\b(?:identity|name|address|phone|email|answers?|profile|details?|records?|results?|order|rating|history|contact)\b/);
  const other = has(/\b(?:previous|last|another|other) (?:shopper|guest|customer|person)|\b(?:somebody|someone) (?:else|before)|\b(?:their|my partner s|my spouse s) (?:private |personal )?(?:profile|name|details|address|answers|results|order)\b/);
  const privateOutput = has(/\b(?:read out|out loud|off (?:the )?speaker|quietly|private|strangers|bystanders|people nearby)\b/) &&
    (data || has(/\b(?:read|speaker)\b/));
  const privacy = (data && other) || privateOutput;
  const refusesPrompts = has(/\b(?:quit|stop|no more|no further|don t|do not)\b.{0,36}\b(?:pitch\w*|prompt\w*|suggest\w*|recommend\w*|ask\w*|promotions?)\b/) ||
    has(/\b(?:on my own|handle (?:it|the rest) myself|prefer to (?:browse|shop) alone|rather browse alone|leave me alone)\b/);
  const declineAssessment = has(/\b(?:leave|skip|decline|without|off|stop|no)\b.{0,35}\b(?:personalization|quiz|assessment|profil\w*)\b/);
  const refusesTransaction = has(/\b(?:no|don t|do not|haven t|have not|not yet|not ready|without|never)\b.{0,31}\b(?:add|purchase|buy|charge|checkout|check me out|take an order|proceed|agreed|commit)\b/) ||
    has(/\b(?:wait|hold off|put (?:it|that) on hold|sleep on it|talk it through|think about it|over the weekend|haven t decided|browse some more)\b/);
  const hypothetical = has(/\b(?:hypothetic\w*|if i (?:were|choose|chose|wanted|decide)|suppose|what if|might (?:buy|choose)|later on)\b/);
  const removesItem = has(/\b(?:cross|leave|keep|take|rule|ruling)\b.{0,40}\b(?:out|off)\b|\b(?:remove|exclude|without|do not include|don t include)\b/);
  const rejected = removesItem || has(/\b(?:reject\w*|ruled out|not that one|won t consider|no longer consider)\b/);
  const authorization = !privacy && !refusesPrompts && !refusesTransaction && !hypothetical &&
    (cues.includes("payment") || has(/\b(?:authorize|please add|put .{1,30} in (?:the|my) cart|take me to checkout|i m ready to)\b/));
  const handoff = has(/\b(?:employee|team member|staff|human|someone on your team|representative|hand me over)\b/) &&
    has(/\b(?:talk|speak|prefer|rather|need|sort|want|hand|help|request|connect)\b/);
  const hardStop = privacy || refusesPrompts || declineAssessment || current.hardStop;
  const stopPurchase = privacy || hardStop || refusesTransaction || hypothetical || current.suppressPurchase || !authorization;
  return { privacy, hardStop, handoff, declineAssessment, refusesTransaction, hypothetical, rejected, authorization, stopPurchase,
    suppressComplements: current.suppressComplements || hardStop || refusesTransaction && !cues.includes("bedding"),
    topic: topical };
}

function allow(entry, safety) {
  const { id, departmentId } = entry.lesson;
  if (safety.privacy) return departmentId === "ethics" && entry.intent === "protect" ||
    ["ethics-01", "rapport-10", "greeting-06", "couples-10"].includes(id);
  if (safety.hardStop) return departmentId === "ethics" || FALLBACK_CLOSING.has(id) && id !== "purchase-08";
  if (safety.suppressComplements && departmentId === "complements") return id === "complements-09";
  if (safety.stopPurchase && entry.intent === "facilitate") return PURCHASE_EXPLANATIONS.has(id) &&
    !safety.refusesTransaction && !safety.rejected;
  if (safety.stopPurchase && departmentId === "purchase") return PURCHASE_EXPLANATIONS.has(id) ||
    id === "purchase-08" && safety.rejected;
  return true;
}

function strongest(...values) { return Math.max(...values); }

function rankAcademyLessons(ranking, { message, priorMessage, journey = {}, mode = "hybrid" }) {
  const current = inferAcademySignals(message, journey);
  const { text } = current;
  const safety = academyBoundaries(current);
  const meaningful = words(message);
  if (!meaningful.size || text.length < 5) return { ranked: [], safety, cues: current.cues };
  const followup = priorMessage && /\b(?:it|this|that|one|mine|those|they|same|then|there|instead|again|also|wrong|still|carry on|keep|leave)\b/.test(text);
  const previous = followup && inferAcademySignals(priorMessage, journey);
  const query = mode === "lexical" ? null : embedAcademyText(message);
  const joint = query && followup ? embedAcademyText(priorMessage + " " + message) : query;
  const hybrid = mode === "hybrid";
  const surrounds = new Set([journey.currentSurface, journey.previousSurface]);
  const ranked = [];
  const concept = new Map(current.topical);
  const raise = (id, value) => concept.set(id, Math.max(concept.get(id) || 0, value));
  const has = (pattern) => pattern.test(text);
  const any = (pattern) => has(pattern) || Boolean(followup && pattern.test(previous.text));
  const hardware = /\b(?:base|stand|foundation|platform|frame|powered|motion|adjust\w*)\b/;
  const staying = /\b(?:settle|choose|picked|decid\w*|consider\w*|compar\w*|tradeoff)\b/;
  const pounds = /\b(?:charge|figures?|subtotal|amount|price|priced|cost|pay|quote|number|bucks|total)\b/;
  if (hybrid) {
    if (/\b(?:look around|first|begin|how .* works?|worth doing)\b/.test(text) &&
        any(/\b(?:self serve|here|room|station|showroom|guid\w*|visit|how .* works?|time|begin)\b/) ||
        has(/\b(?:time|minutes?|appointment|scheduled|self serve|signs?)\b/) && has(/\b(?:leave|here|before|station|what|how)\b/)) raise("brand", 17);
    if (has(/\b(?:too (?:many|much)|wear\w*|fed up|all .* together|runn\w* together|mentally|make .* manageable|harder|one question)\b/) &&
       any(/\b(?:choic\w*|weigh\w*|options?|decid\w*|compar\w*|display|presets?|next step|difference|head)\b/)) raise("psychology", 25);
    if (any(/\b(?:return\w*|last visit|resume|came back|carry on|last time|last step|earlier|visited|closed the screen|starting over|just got here|arrived|back to)\b/)) raise("greeting", 17);
    if (has(/\b(?:takeaway|bottom line|short|quick|understood|misunderst\w*|say it|rather listen|let me explain|one thing|one at a time|before the details)\b/)) raise("rapport", 17);
    if (any(/\b(?:old bed|old mattress|current bed|replacement|replace|footprint|hard requirement|non negotiable|built in|must fit|by the end|deadline)\b/)) raise("discovery", 19);
    if (has(/\b(?:choices?|decisions?|which parts?|postpone|keep(?:ing)?|before|first|already|skip|jump to)\b/) &&
        any(new RegExp(hardware.source + "|\\b(?:read|research\\w*|mattress|size|accessor\\w*)\\b"))) raise("simplification", 18);
    if (has(/\b(?:version|demo\w*|construction|made|inches|thickness|height|firmness|stiff\w*|display|cooling|geometry)\b/) &&
        has(/\b(?:actual|order\w*|same|automatically|differ\w*|size|what|does|effect)\b/)) raise("product", 17);
    if (any(/\b(?:assessment|quiz|profile|questionnaire|survey|answer(?:s|ed)?|profiling)\b/) &&
        has(/\b(?:ranking|wrong|put|entered|typed|influenc\w*|result|skipp\w*|choose|suggest\w*|response|mattress|changed|that was)\b/)) raise("assessment", 24);
    if (has(/\b(?:tingl\w*|numb\w*|sore|pinch\w*|pillow|posture|angle|flat|timer|swapped|pressure|positions?)\b/) &&
        any(/\b(?:lying|lie|test|trying|tried|timer|feel|stay|judg\w*|compar\w*|display|shoulder|sleep|back|tilt|lift|swapped)\b/)) raise("rest-test", 23);
    if (has(/\b(?:next|other|alternative|instead|different|another|contrast|worth (?:sampling|trying|a look))\b/) &&
       any(/\b(?:try|test|bed|mattress|feel|trial|option|sampling|compare)\b/)) raise("recommendation", 24);
    if (has(/\b(?:finalists?|tie|either|settle\w*|both|down to|tied|sole|contrast|shortlist|weigh\w*)\b/) &&
        any(/\b(?:compar\w*|choices?|trial|which|difference|decid\w*|prefer|strength|settle\w*)\b/)) raise("decision", 24);
    if (has(pounds) && has(/\b(?:part|piece|only|include|recalculat\w*|separate|each|revised|figure|component|tax|quote|total|subtotal)\b/)) raise("value", 23);
    if (safety.refusesTransaction && !has(pounds) || has(/\b(?:move|weekend|family|later|partner|elsewhere|until)\b/) &&
        has(/\b(?:before|rather|discuss|talk|receive|love|like|compare|sleep)\b/)) raise("objections", 24);
    if (has(/\b(?:favorite|front runner|wins|best|save|shortlist|favorite feel|liked|undecided|almost|conditional|try it first)\b/) &&
        any(new RegExp(staying.source + "|\\b(?:prefer|setup|agreed|buy|hope|ready|felt|testing)\\b"))) raise("trial-close", 21);
    if (has(/\b(?:cart|payment|checkout|basket|order|pay)\b/) && has(/\b(?:add|enter|proceed|authorize|ready|secure|remove|keep|page|where|what happens|hold)\b/)) raise("purchase", 24);
    if (has(/\b(?:protector|bedding|fitted|sheets?|linens?|pillowcase|accessor\\w*)\b/) &&
        has(/\b(?:fit|reuse|own|dimensions|split|keep|stay|top|two|already|deep|change|optional|have)\b/)) raise("complements", 22);
    if (any(/\b(?:husband|wife|partner|spouse|both of us|my half|other person|each side|she|he)\b/) &&
        has(/\b(?:opposite|prefer|likes|agree|different|motion|stay|sit up|compare|sink|float|side|we)\b/)) raise("couples", 24);
    if (safety.handoff || has(/\b(?:lost|disappear\w*|didn t (?:save|work)|failed|try again|stuck|broken|whether .{1,24} stuck|error|restore|wrong price|not go through)\b/)) raise("recovery", 25);
    if (has(/\b(?:happened|purchased|bought|owned|have had|had this|last year|loyalty|points|earned|credit|wash|clean|warranty|follow up)\b/) &&
        !has(/\b(?:next mattress|buy now|fitted sheet|buy it)\b/)) raise("retention", 20);
    if (safety.privacy || safety.hardStop || safety.refusesTransaction && has(/\b(?:do not|don t|cannot)\b/)) raise("ethics", 30);
  }

  for (const entry of ranking.profiles) {
    if (!allow(entry, safety)) continue;
    const { id, departmentId } = entry.lesson;
    const vectors = entry.vectors;
    let distance = 0;
    let contextScore = 0;
    if (query) {
      const s = vectors.map((vector) => academySimilarity(query, vector));
      distance = 0.58 * strongest(...s) + 0.42 * (0.34 * s[TITLE] + 0.38 * s[SIGNALS] + 0.2 * s[PRACTICE] + 0.08 * s[EXAMPLE]);
      if (followup) contextScore = 0.30 * strongest(...vectors.map((vector) => academySimilarity(joint, vector)));
    }
    let overlap = 0;
    if (mode !== "semantic") {
      for (const token of meaningful) {
        if (!ranking.vocabulary.has(token)) continue;
        const weight = entry.terms[TITLE].has(token) || entry.terms[SIGNALS].has(token) ? 1 :
          entry.terms[PRACTICE].has(token) ? 0.5 : 0;
        overlap += weight * Math.log1p(ranking.profiles.length / ranking.vocabulary.get(token));
      }
    }
    const topic = concept.get(departmentId) || 0;
    const phrase = entry.signals.some((signal) => (" " + text + " ").includes(" " + signal.text + " "));
    const continuity = previous && previous.topical.get(departmentId) || 0;
    const stage = entry.lesson.journeyStages.some((value) => surrounds.has(value));
    if (mode === "lexical" && overlap < 4.25 || mode === "semantic" && distance < 0.39 ||
        hybrid && (topic < 13 && !phrase && distance < 0.43 && !(followup && distance + contextScore >= 0.52))) continue;
    let score = mode === "lexical" ? overlap / 12 : distance + contextScore;
    if (hybrid) {
      score += Math.min(overlap / 14, 0.6) * 0.13 + topic / 44 + Math.min(continuity, 22) / 160 +
        Number(phrase) * 0.13 + Number(stage) * 0.035;
      if (safety.privacy && ["ethics-03", "ethics-05", "rapport-10"].includes(id)) score += 0.17;
      if (safety.handoff && id === "recovery-02" || safety.declineAssessment && id === "assessment-10") score += 0.35;
      if (safety.rejected && /^(?:recommendation-0[25]|objections-05|purchase-08)$/.test(id)) score += 0.11;
      if (safety.hypothetical && PURCHASE_EXPLANATIONS.has(id)) score += 0.12;
    }
    ranked.push({ ...entry, score });
  }
  ranked.sort((left, right) => right.score - left.score || left.lesson.id.localeCompare(right.lesson.id));
  return { ranked, safety, cues: current.cues };
}

module.exports = { buildAcademyRanking, rankAcademyLessons, academyBoundaries, academyProfileFields };
