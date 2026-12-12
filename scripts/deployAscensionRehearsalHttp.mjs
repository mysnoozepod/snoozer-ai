import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const name = "snoozer-ascension-rehearsal-http";
const functionName = "snoozer-staging-rehearsal";
const [mode, expectedCommit] = process.argv.slice(2);
assert(!mode || mode === "--promote-development");
const development = mode === "--promote-development";
if (development) assert.match(expectedCommit || "", /^[a-f0-9]{40}$/);
const candidateAlias = "ascension-candidate";
const devAlias = "ascension-development";
const alias = development ? devAlias : candidateAlias;
const apiId = "kk5q02okq4";
const prefixRoute = (route) => route.replace(" /", " /dev/");
const region = "us-east-1";
const headers = ["content-type", "x-request-id", "x-session-id", "x-snooze-code", "x-access-code",
  "x-showroom-visit", "x-showroom-station", "x-showroom-enrollment", "idempotency-key", "if-none-match", "x-hud"];
const routes = [
  "GET /health", "POST /welcome/arrival/start", "POST /journey/resolve", "POST /journey/event",
  "POST /visit/handoff", "POST /visit/redeem", "POST /visit/renew", "POST /visit/end",
  "POST /devices/showroom/connection-ticket", "POST /ask-snoozer", "POST /ask-snoozer/quality-event", "POST /hud/ask",
  "POST /hud/script", "POST /hud/tts", "POST /assessment", "GET /assessment/{shopper}",
  "GET /assessment-questions", "GET /content/assessment", "GET /content/assessment/meta",
  "GET /recommendations/{shopper}", "POST /recommendations/resolve",
  "POST /shopify/cart/owned/{proxy+}", "POST /shopify/showroom/catalog", "POST /shopify/sleepEssentials/catalog",
  "POST /shopify/getProduct", "POST /shopify/listProducts", "GET /rewards/{proxy+}", "POST /rewards/{proxy+}",
];
const scratch = mkdtempSync(join(tmpdir(), "ascension-http-"));
function aws(...args) {
  const result = execFileSync("aws", [...args, "--region", region, "--output", "json", "--no-cli-pager"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  return result ? JSON.parse(result) : null;
}
function json(name, payload) {
  const file = join(scratch, name);
  writeFileSync(file, JSON.stringify(payload));
  return "file://" + file;
}

try {
  const candidate = aws("lambda", "get-alias", "--function-name", functionName, "--name", candidateAlias);
  const { FunctionVersion } = candidate;
  assert(Number(FunctionVersion) >= 12);
  const awsConfig = aws("lambda", "get-function-configuration", "--function-name", functionName, "--qualifier", FunctionVersion,
    "--query", "{visit:Environment.Variables.SHOWROOM_VISIT_CREDENTIALS,device:Environment.Variables.SHOWROOM_DEVICE_CREDENTIALS,admin:Environment.Variables.SHOPIFY_ADMIN_OPERATIONS,inline:Environment.Variables.SHOPIFY_ADMIN_TOKEN != `null`,secret:Environment.Variables.SHOPIFY_ADMIN_SECRET_ID != `null`}");
  assert.deepEqual(awsConfig, { visit: "required", device: "required", admin: "disabled", inline: false, secret: false });
  const AliasArn = candidate.AliasArn.replace(/:[^:]+$/, ":" + alias);
  const cors = json("cors.json", { AllowOrigins: ["https://staging.d1yszajjlde5t5.amplifyapp.com", "https://ascension-rehearsal.d1yszajjlde5t5.amplifyapp.com"],
    AllowHeaders: headers, AllowMethods: ["GET", "POST", "OPTIONS"], MaxAge: 600 });
  const previous = aws("apigatewayv2", "get-apis").Items.filter((api) => api.Name === name);
  assert.equal(previous.length, 1);
  const api = previous[0];
  assert.equal(api.ApiId, apiId);
  assert.equal(api.ProtocolType, "HTTP");
  const endpoint = api.ApiEndpoint + "/isolated";
  if (development) {
    const response = await fetch(endpoint + "/health");
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.equal(data?.commit, expectedCommit);
    assert.equal(data.shopifyAdmin, "disabled");
    if (data.academyMode === "hybrid") {
      // Evaluate the packaged selector and frozen fixtures from this release.
      execFileSync("git", ["diff", "--quiet", expectedCommit, "--", "services", "data/academy", "tests"], { stdio: "inherit" });
      execFileSync(process.execPath, ["tests/benchmarkAscensionAcademyGeneralization.js"], {
        env: { ...process.env, ACADEMY_REQUIRE_HOLDOUT: "1" }, stdio: "inherit",
      });
    }
    const current = aws("lambda", "list-aliases", "--function-name", functionName).Aliases.find(({ Name }) => Name === alias);
    if (!current) aws("lambda", "create-alias", "--function-name", functionName, "--name", alias, "--function-version", FunctionVersion);
    else if (current.FunctionVersion !== FunctionVersion) {
      aws("lambda", "update-alias", "--function-name", functionName, "--name", alias,
        "--revision-id", current.RevisionId, "--function-version", FunctionVersion);
    }
  }
  aws("apigatewayv2", "update-api", "--api-id", api.ApiId, "--cors-configuration", cors);
  const id = api.ApiId;
  const integrations = aws("apigatewayv2", "get-integrations", "--api-id", id).Items;
  const suffix = (arn) => arn.split(":").at(-1);
  assert(integrations.every(({ IntegrationUri }) => [candidateAlias, devAlias].includes(suffix(IntegrationUri)) &&
    IntegrationUri === candidate.AliasArn.replace(/:[^:]+$/, ":" + suffix(IntegrationUri))), "Unexpected integration");
  const { IntegrationId } = integrations.find(({ IntegrationUri }) => IntegrationUri === AliasArn) || aws("apigatewayv2", "create-integration", "--api-id", id,
    "--integration-type", "AWS_PROXY", "--integration-uri", AliasArn, "--payload-format-version", "2.0");
  const configured = new Map(aws("apigatewayv2", "get-routes", "--api-id", id).Items.map((route) => [route.RouteKey, route.Target]));
  assert([...configured.keys()].every((route) => routes.includes(route) || routes.map(prefixRoute).includes(route)), "Unexpected route on rehearsal gateway");
  for (const route of development ? routes.map(prefixRoute) : routes) {
    const target = "integrations/" + IntegrationId;
    if (configured.has(route)) {
      assert.equal(configured.get(route), target);
      continue;
    }
    aws("apigatewayv2", "create-route", "--api-id", id, "--route-key", route, "--target", target);
  }
  const account = AliasArn.split(":")[4];
  const sid = "ascension-rehearsal-http-" + id;
  const policy = (() => {
    try { return JSON.parse(aws("lambda", "get-policy", "--function-name", functionName, "--qualifier", alias).Policy); }
    catch (error) { if (String(error.stderr).includes("ResourceNotFoundException")) return { Statement: [] }; throw error; }
  })();
  if (!policy.Statement.some(({ Sid }) => Sid === sid)) aws("lambda", "add-permission",
    "--function-name", functionName, "--qualifier", alias, "--statement-id", sid, "--action", "lambda:InvokeFunction",
    "--principal", "apigateway.amazonaws.com", "--source-arn", "arn:aws:execute-api:" + region + ":" + account + ":" + id + (development ? "/isolated/*/dev/*" : "/isolated/*/*"));
  const limits = json("limits.json", { ThrottlingRateLimit: 15, ThrottlingBurstLimit: 30 });
  const modelLimits = { "POST /ask-snoozer": { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 },
    "POST /hud/ask": { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 },
    "POST /ask-snoozer/quality-event": { ThrottlingRateLimit: 4, ThrottlingBurstLimit: 12 } };
  const routeLimits = json("model-limits.json", { ...modelLimits, ...Object.fromEntries(Object.entries(modelLimits)
    .filter(([route]) => development || configured.has(prefixRoute(route))).map(([route, limit]) => [prefixRoute(route), limit])) });
  const stages = aws("apigatewayv2", "get-stages", "--api-id", id).Items;
  assert(stages.every((stage) => stage.StageName === "isolated"));
  aws("apigatewayv2", stages.length ? "update-stage" : "create-stage", "--api-id", id, "--stage-name", "isolated",
    "--auto-deploy", "--default-route-settings", limits, "--route-settings", routeLimits);
  console.log(JSON.stringify({ id, endpoint: endpoint + (development ? "/dev" : ""), alias, version: FunctionVersion }));
} catch (error) {
  console.error(String(error.stderr || error.message));
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
