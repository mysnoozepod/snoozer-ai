import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const functionName = "snoozer-staging-rehearsal";
const region = "us-east-1";
function aws(...args) {
  const stdout = execFileSync("aws", [...args, "--region", region, "--output", "json", "--no-cli-pager"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, AWS_CLI_OUTPUT_ENCODING: "UTF-8" } });
  return stdout ? JSON.parse(stdout) : null;
}
const scratch = mkdtempSync(join(tmpdir(), "ascension-config-"));
const alias = (name) => aws("lambda", "get-alias", "--function-name", functionName, "--name", name);
try {
  const current = aws("lambda", "get-function-configuration", "--function-name", functionName);
  const active = alias("ascension-candidate");
  let env = current.Environment?.Variables;
  assert.equal(current.Runtime, "nodejs24.x");
  assert.equal(env.SHOWROOM_CREDENTIAL_ENV, "ascension-rehearsal");
  const safe = env.SHOPIFY_ADMIN_OPERATIONS === "disabled" && !Object.hasOwn(env, "SHOPIFY_ADMIN_TOKEN") &&
    !Object.hasOwn(env, "SHOPIFY_ADMIN_SECRET_ID") && !Object.hasOwn(env, "SHOPIFY_SECRET_ID") &&
    env.REWARDS_REDEMPTION_ENABLED === "false" && env.REWARDS_ISSUE_COUPONS === "false";
  if (safe) {
    const status = aws("lambda", "get-function-configuration", "--function-name", functionName, "--qualifier", active.FunctionVersion,
      "--query", "{Admin:Environment.Variables.SHOPIFY_ADMIN_OPERATIONS,Inline:contains(keys(Environment.Variables), `SHOPIFY_ADMIN_TOKEN`)}");
    assert(status.Admin === "disabled" && status.Inline === false, "Current candidate was not published with the contained configuration");
    console.log(JSON.stringify({ candidate: active.FunctionVersion, contained: true }));
  } else {
    const activeCode = aws("lambda", "get-function-configuration", "--function-name", functionName, "--qualifier", active.FunctionVersion, "--query", "CodeSha256");
    assert.equal(current.CodeSha256, activeCode, "Publish contained rollback from the current candidate code");
    assert(env.SHOPIFY_STOREFRONT_TOKEN || env.SHOPIFY_STOREFRONT_SECRET_ID, "Storefront requires an independent credential");
    for (const key of ["SHOPIFY_ADMIN_TOKEN", "SHOPIFY_ADMIN_SECRET_ID", "SHOPIFY_SECRET_ID"]) delete env[key];
    Object.assign(env, { SHOPIFY_ADMIN_OPERATIONS: "disabled", REWARDS_REDEMPTION_ENABLED: "false", REWARDS_ISSUE_COUPONS: "false" });
    const config = join(scratch, "env.json");
    writeFileSync(config, JSON.stringify({ Variables: env }));
    try {
      aws("lambda", "update-function-configuration", "--function-name", functionName, "--revision-id", current.RevisionId,
        "--environment", "file://" + config, "--query", "FunctionName");
    } finally { rmSync(config, { force: true }); }
    env = null;
    aws("lambda", "wait", "function-updated", "--function-name", functionName);
    const revision = aws("lambda", "get-function-configuration", "--function-name", functionName,
      "--query", "{Id:RevisionId,Admin:Environment.Variables.SHOPIFY_ADMIN_OPERATIONS,Inline:contains(keys(Environment.Variables), `SHOPIFY_ADMIN_TOKEN`)}");
    assert(revision.Admin === "disabled" && revision.Inline === false);
    const version = aws("lambda", "publish-version", "--function-name", functionName, "--code-sha256", activeCode,
      "--revision-id", revision.Id, "--description", "Development rollback with Admin operations disabled", "--query", "Version");
    for (const [key, previous] of [["ascension-rollback", alias("ascension-rollback")], ["ascension-candidate", active]]) {
      aws("lambda", "update-alias", "--function-name", functionName, "--name", key, "--function-version", version, "--revision-id", previous.RevisionId);
    }
    console.log(JSON.stringify({ previous: active.FunctionVersion, candidate: version, safeRollback: version, contained: true }));
  }
} catch (error) {
  const provider = String(error.stderr || "").match(/An error occurred \([A-Za-z]+\)/)?.[0];
  console.error(provider || (error.code === "ERR_ASSERTION" ? error.message : "Rehearsal configuration command failed"));
  process.exitCode = 1;
} finally { rmSync(scratch, { recursive: true, force: true }); }
