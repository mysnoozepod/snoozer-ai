import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [commit, archiveArg, currentVersion, ...options] = process.argv.slice(2);
assert.match(commit || "", /^[a-f0-9]{40}$/, "Supply the expected artifact Git commit");
assert(archiveArg, "Supply the signed-off Node.js 24 deployment ZIP");
assert.match(currentVersion || "", /^[1-9][0-9]*$/, "Supply the expected current candidate alias version");
assert(options.every((option) => option === "--verify-only"), "Unrecognized release option");
const archive = resolve(archiveArg);
const verifyOnly = options.includes("--verify-only");
const target = "snoozer-staging-rehearsal";
const candidateAlias = "ascension-candidate";
const region = "us-east-1";
const scratch = mkdtempSync(join(tmpdir(), "ascension-publication-"));
const hash = createHash("sha256").update(readFileSync(archive)).digest("base64");

function aws(...args) {
  const result = execFileSync("aws", [...args, "--region", region, "--output", "json", "--no-cli-pager"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return result ? JSON.parse(result) : null;
}
function configuration(version = "$LATEST") {
  return aws("lambda", "get-function-configuration", "--function-name", target, "--qualifier", version,
    "--query", "{revision:RevisionId,archivedHash:CodeSha256,runtime:Runtime,isolation:Environment.Variables.SHOWROOM_CREDENTIAL_ENV,visit:Environment.Variables.SHOWROOM_VISIT_CREDENTIALS,device:Environment.Variables.SHOWROOM_DEVICE_CREDENTIALS,adminMode:Environment.Variables.SHOPIFY_ADMIN_OPERATIONS,inlineAdmin:Environment.Variables.SHOPIFY_ADMIN_TOKEN != `null`,adminSecret:Environment.Variables.SHOPIFY_ADMIN_SECRET_ID != `null`}");
}
function verifyHealth(version) {
  const input = join(scratch, "health.json");
  const output = join(scratch, "response.json");
  writeFileSync(input, JSON.stringify({ rawPath: "/health", requestContext: { http: { method: "GET" } } }));
  const invoke = aws("lambda", "invoke", "--function-name", target, "--qualifier", version,
    "--payload", "fileb://" + input, output);
  assert.equal(invoke.ExecutedVersion, version);
  assert.equal(invoke.FunctionError, undefined);
  const result = JSON.parse(readFileSync(output, "utf8"));
  assert.equal(result.statusCode, 200);
  assert.equal(JSON.parse(result.body).data.commit, commit);
}
function assertIsolated(config) {
  assert.equal(config.runtime, "nodejs24.x");
  assert.equal(config.isolation, "ascension-rehearsal");
  assert.equal(config.visit, "required");
  assert.equal(config.device, "required");
  assert.equal(config.adminMode, "disabled");
  assert.equal(config.inlineAdmin, false);
  assert.equal(config.adminSecret, false);
}

try {
  const current = aws("lambda", "get-alias", "--function-name", target, "--name", candidateAlias);
  assert.equal(current.FunctionVersion, currentVersion);
  if (verifyOnly) {
    const deployed = configuration(currentVersion);
    assertIsolated(deployed);
    assert.equal(deployed.archivedHash, hash);
    verifyHealth(currentVersion);
    console.log(JSON.stringify({ target, alias: candidateAlias, version: currentVersion, commit, hash, verified: true }));
  } else {
    const previous = configuration();
    assertIsolated(previous);
    if (previous.archivedHash !== hash) {
      const upload = aws("lambda", "update-function-code", "--function-name", target, "--revision-id", previous.revision,
        "--zip-file", "fileb://" + archive, "--query", "{archivedHash:CodeSha256,revision:RevisionId}");
      assert.equal(upload.archivedHash, hash);
    }
    aws("lambda", "wait", "function-updated", "--function-name", target);
    const staged = configuration();
    assertIsolated(staged);
    assert.equal(staged.archivedHash, hash);
    const version = aws("lambda", "publish-version", "--function-name", target, "--code-sha256", hash,
      "--revision-id", staged.revision, "--description", "Ascension isolated " + commit, "--query", "Version");
    verifyHealth(version);
    const rollback = aws("lambda", "get-alias", "--function-name", target, "--name", "ascension-rollback");
    aws("lambda", "update-alias", "--function-name", target, "--name", "ascension-rollback", "--revision-id",
      rollback.RevisionId, "--function-version", currentVersion);
    aws("lambda", "update-alias", "--function-name", target, "--name", candidateAlias,
      "--revision-id", current.RevisionId, "--function-version", version);
    console.log(JSON.stringify({ target, alias: candidateAlias, version, commit, hash, rollback: currentVersion, verified: true }));
  }
} catch (error) {
  console.error(String(error.stderr || error.message));
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
