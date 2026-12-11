const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { brotliCompressSync, constants } = require("node:zlib");

const [source, target] = process.argv.slice(2);
assert(source && target, "Supply the pinned source directory and Academy data directory.");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const model = readFileSync(join(source, "model.safetensors"));
const tokenizer = readFileSync(join(source, "tokenizer.json"));
assert.equal(sha(model), "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2");
assert.equal(sha(tokenizer), "e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50");
const headerBytes = Number(model.readBigUInt64LE(0));
const { embeddings } = JSON.parse(model.toString("utf8", 8, 8 + headerBytes));
const [rows, dimensions] = embeddings.shape;
assert.equal(embeddings.dtype, "F32");
assert.equal(dimensions, 256);
const weights = new Float32Array(model.buffer, model.byteOffset + 8 + headerBytes + embeddings.data_offsets[0], rows * dimensions);
const vocab = JSON.parse(tokenizer).model.vocab;
const words = Object.entries(vocab).sort((a, b) => a[1] - b[1]).map(([token], id) => {
  assert.equal(vocab[token], id);
  return token;
});
assert.equal(words.length, rows);
const matrix = Buffer.alloc(rows * (dimensions + 4));
for (let row = 0; row < rows; row++) {
  const start = row * dimensions;
  const offset = row * (dimensions + 4);
  let peak = 0;
  for (let col = 0; col < dimensions; col++) peak = Math.max(peak, Math.abs(weights[start + col]));
  const scale = peak / 127 || 1;
  matrix.writeFloatLE(scale, offset);
  for (let col = 0; col < dimensions; col++) {
    matrix.writeInt8(Math.round(weights[start + col] / scale), offset + 4 + col);
  }
}
const packed = brotliCompressSync(matrix, { params: { [constants.BROTLI_PARAM_QUALITY]: 7 } });
writeFileSync(join(target, "academy-embedding-vocab.v1.json"), JSON.stringify({
  model: "minishlab/potion-base-8M", revision: "bf8b056651a2c21b8d2565580b8569da283cab23",
  license: "MIT", dimensions, weightSha256: sha(packed), words,
}) + "\n");
writeFileSync(join(target, "academy-embedding-weights.v1.br"), packed);
console.log(JSON.stringify({ rows, dimensions, compressedBytes: packed.length, hash: sha(packed) }));
