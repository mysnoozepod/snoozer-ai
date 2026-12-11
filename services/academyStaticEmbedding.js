const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { brotliDecompressSync } = require("node:zlib");

const assetDirectory = join(__dirname, "../data/academy");
let runtime;
function load() {
  const { dimensions, words, weightSha256 } = require("../data/academy/academy-embedding-vocab.v1.json");
  const packed = readFileSync(join(assetDirectory, "academy-embedding-weights.v1.br"));
  if (createHash("sha256").update(packed).digest("hex") !== weightSha256) throw new Error("Academy embedding hash mismatch.");
  const bytes = brotliDecompressSync(packed);
  if (bytes.length !== words.length * (dimensions + 4)) throw new Error("Academy embedding shape mismatch.");
  const matrix = new Int8Array(words.length * dimensions);
  const scales = new Float32Array(words.length);
  for (let row = 0; row < words.length; row++) {
    const offset = row * (dimensions + 4);
    scales[row] = bytes.readFloatLE(offset);
    matrix.set(new Int8Array(bytes.buffer, bytes.byteOffset + offset + 4, dimensions), row * dimensions);
  }
  return { dimensions, vocab: new Map(words.map((token, index) => [token, index])), matrix, scales };
}

function wordpieces(word, vocab) {
  if (vocab.has(word)) return [vocab.get(word)];
  if (word.length > 48) return [];
  const ids = [];
  for (let start = 0; start < word.length;) {
    const prefix = start ? "##" : "";
    let end = word.length;
    while (end > start && !vocab.has(prefix + word.slice(start, end))) end--;
    if (end === start) return [];
    ids.push(vocab.get(prefix + word.slice(start, end)));
    start = end;
  }
  return ids;
}

function academyWords(value) {
  return (String(value || "").slice(0, 1800).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .match(/[\p{L}]+|\d+|[^\p{L}\p{N}\s]/gu) || []).slice(0, 160);
}

function embedAcademyText(text) {
  runtime ||= load();
  const { dimensions, vocab, matrix, scales } = runtime;
  const vector = new Float32Array(dimensions);
  for (const word of academyWords(text)) {
    for (const index of wordpieces(word, vocab)) {
      const offset = index * dimensions;
      const scale = scales[index];
      for (let j = 0; j < dimensions; j++) vector[j] += matrix[offset + j] * scale;
    }
  }
  const length = Math.hypot(...vector);
  if (length) for (let j = 0; j < dimensions; j++) vector[j] /= length;
  return vector;
}

function academySimilarity(left, right) {
  let score = 0;
  for (let j = 0; j < left.length; j++) score += left[j] * right[j];
  return score;
}

module.exports = { academyWords, embedAcademyText, academySimilarity };
