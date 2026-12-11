const fs = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { brotliCompressSync, constants } = require("node:zlib");
const { buildAcademyIndex } = require("../services/snoozerAcademy");
const { academyProfileFields } = require("../services/academyRanking");
const { embedAcademyText } = require("../services/academyStaticEmbedding");
const dir = path.join(__dirname, "../data/academy");
const curriculum = require("../data/academy/curriculum.v1.json");
const manifest = require("../data/academy/manifest.v1.json");
const entries = buildAcademyIndex(manifest, curriculum).entries;
const vectors = entries.flatMap(({ lesson }) => academyProfileFields(lesson).map(embedAcademyText));
const data = Buffer.alloc(vectors.length * vectors[0].length * 4);
let offset = 0;
for (const vector of vectors) for (const value of vector) {
  data.writeFloatLE(value, offset);
  offset += 4;
}
const packed = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 7 } });
const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
fs.writeFileSync(path.join(dir, "academy-lesson-vectors.v1.br"), packed);
fs.writeFileSync(path.join(dir, "academy-lesson-vectors.v1.json"), JSON.stringify({
  dimensions: vectors[0].length, fields: 4, lessonIds: entries.map(({ lesson }) => lesson.id),
  lessonSha256: sha(JSON.stringify(curriculum)), vectorSha256: sha(packed),
}) + "\n");
console.log(JSON.stringify({ lessons: entries.length, vectors: vectors.length, bytes: packed.length }));
