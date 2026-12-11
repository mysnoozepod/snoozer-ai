import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const archive = process.argv[2];
assert(archive, "Supply the packaged rehearsal ZIP");
const name = "snoozer-ascension-rehearsal-ws";
const connections = name + "-connections";
const sessionTable = "snoozer_sessions";
const environment = "ascension-rehearsal";
const region = "us-east-1";
const scratch = mkdtempSync(join(tmpdir(), "ascension-ws-"));
function aws(...args) {
  const result = execFileSync("aws", [...args, "--region", region, "--output", "json", "--no-cli-pager"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return result ? JSON.parse(result) : null;
}
function missing(action, code) {
  try { return action(); }
  catch (error) { if (String(error.stderr).includes(code)) return null; throw error; }
}
function json(name, payload) {
  const file = join(scratch, name);
  writeFileSync(file, JSON.stringify(payload));
  return "file://" + file;
}

try {
  const account = aws("sts", "get-caller-identity").Account;
  const previous = aws("apigatewayv2", "get-apis").Items.filter((api) => api.Name === name);
  assert(previous.length <= 1);
  const api = previous[0] || aws("apigatewayv2", "create-api", "--name", name, "--protocol-type", "WEBSOCKET",
    "--route-selection-expression", "$request.body.action");
  assert.equal(api.ProtocolType, "WEBSOCKET");
  const apiId = api.ApiId;
  const gatewayArn = "arn:aws:execute-api:" + region + ":" + account + ":" + apiId;
  const ddb = "arn:aws:dynamodb:" + region + ":" + account + ":table/";
  const log = "/aws/lambda/" + name;
  const logsArn = "arn:aws:logs:" + region + ":" + account + ":log-group:" + log;
  const groups = aws("logs", "describe-log-groups", "--log-group-name-prefix", log).logGroups;
  if (!groups.some(({ logGroupName }) => logGroupName === log)) aws("logs", "create-log-group", "--log-group-name", log);
  aws("logs", "put-retention-policy", "--log-group-name", log, "--retention-in-days", "14");

  if (!missing(() => aws("dynamodb", "describe-table", "--table-name", connections), "ResourceNotFoundException")) {
    aws("dynamodb", "create-table", "--table-name", connections, "--billing-mode", "PAY_PER_REQUEST",
      "--attribute-definitions", "AttributeName=PK,AttributeType=S", "AttributeName=GSI1PK,AttributeType=S", "AttributeName=GSI1SK,AttributeType=S",
      "--key-schema", "AttributeName=PK,KeyType=HASH", "--global-secondary-indexes", json("indices.json", [{
        IndexName: "GSI1", KeySchema: [{ AttributeName: "GSI1PK", KeyType: "HASH" }, { AttributeName: "GSI1SK", KeyType: "RANGE" }],
        Projection: { ProjectionType: "ALL" },
      }]));
  }
  aws("dynamodb", "wait", "table-exists", "--table-name", connections);
  const ttl = aws("dynamodb", "describe-time-to-live", "--table-name", connections).TimeToLiveDescription;
  if (ttl.TimeToLiveStatus === "DISABLED") aws("dynamodb", "update-time-to-live", "--table-name", connections,
    "--time-to-live-specification", "Enabled=true,AttributeName=expiresAt");
  const role = missing(() => aws("iam", "get-role", "--role-name", name), "NoSuchEntity") ||
    aws("iam", "create-role", "--role-name", name, "--assume-role-policy-document", json("trust.json", {
      Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
    }));
  aws("iam", "put-role-policy", "--role-name", name, "--policy-name", "ascension-isolated-device",
    "--policy-document", json("policy.json", { Version: "2012-10-17", Statement: [
      { Effect: "Allow", Action: ["logs:CreateLogStream", "logs:PutLogEvents"], Resource: logsArn + ":*" },
      { Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:PutItem"], Resource: ddb + sessionTable,
        Condition: { "ForAllValues:StringLike": { "dynamodb:LeadingKeys": ["showroom_auth#" + environment + "#station#*", "showroom_auth#" + environment + "#ticket#*"] } } },
      { Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "dynamodb:Query"],
        Resource: [ddb + connections, ddb + connections + "/index/GSI1"] },
    ] }));
  const vars = json("env.json", { Variables: { IOT_ENV: environment, SESSIONS_TABLE: sessionTable,
    SHOWROOM_CREDENTIAL_ENV: environment, SHOWROOM_DEVICE_CREDENTIALS: "required", WEBSOCKET_CONNECTIONS_TABLE: connections,
    WEBSOCKET_API_ENDPOINT: api.ApiEndpoint.replace(/^wss:/, "https:") + "/isolated",
  } });
  const current = missing(() => aws("lambda", "get-function-configuration", "--function-name", name), "ResourceNotFoundException");
  if (!current) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        aws("lambda", "create-function", "--function-name", name, "--runtime", "nodejs24.x", "--handler", "index.showroomDeviceGateway",
          "--role", role.Role.Arn, "--environment", vars, "--timeout", "5", "--zip-file", "fileb://" + resolve(archive));
        break;
      } catch (error) {
        if (attempt >= 4 || !String(error.stderr).includes("cannot be assumed")) throw error;
        await sleep(4000);
      }
    }
    aws("lambda", "wait", "function-active", "--function-name", name);
  } else {
    assert.equal(current.Handler, "index.showroomDeviceGateway");
    assert.equal(current.Role, role.Role.Arn);
    aws("lambda", "update-function-code", "--function-name", name, "--revision-id", current.RevisionId,
      "--zip-file", "fileb://" + resolve(archive));
    aws("lambda", "wait", "function-updated", "--function-name", name);
  }
  const release = aws("lambda", "publish-version", "--function-name", name, "--description", "Ascension isolated WebSocket gateway");
  const functionArn = release.FunctionArn;
  const uri = "arn:aws:apigateway:" + region + ":lambda:path/2015-03-31/functions/" + functionArn + "/invocations";
  const authorizers = aws("apigatewayv2", "get-authorizers", "--api-id", apiId).Items;
  const priorAuth = authorizers.find(({ Name }) => Name === "showroom-device");
  const { AuthorizerId } = aws("apigatewayv2", priorAuth ? "update-authorizer" : "create-authorizer", "--api-id", apiId,
    ...(priorAuth ? ["--authorizer-id", priorAuth.AuthorizerId] : ["--name", "showroom-device", "--authorizer-type", "REQUEST"]),
    "--identity-source", "route.request.querystring.ticket", "--authorizer-uri", uri);
  const integrations = aws("apigatewayv2", "get-integrations", "--api-id", apiId).Items;
  assert(integrations.length <= 1);
  const existing = integrations[0];
  const { IntegrationId } = aws("apigatewayv2", existing ? "update-integration" : "create-integration", "--api-id", apiId,
    ...(existing ? ["--integration-id", existing.IntegrationId] : ["--integration-type", "AWS_PROXY"]),
    "--integration-method", "POST", "--integration-uri", uri);
  const routeKeys = ["$connect", "$disconnect", "subscribe", "unsubscribe"];
  const configured = new Map(aws("apigatewayv2", "get-routes", "--api-id", apiId).Items.map((route) => [route.RouteKey, route]));
  assert([...configured.keys()].every((key) => routeKeys.includes(key)));
  for (const key of routeKeys) {
    const currentRoute = configured.get(key);
    aws("apigatewayv2", currentRoute ? "update-route" : "create-route", "--api-id", apiId,
      ...(currentRoute ? ["--route-id", currentRoute.RouteId] : ["--route-key", key]), "--target", "integrations/" + IntegrationId,
      ...(key === "$connect" ? ["--authorization-type", "CUSTOM", "--authorizer-id", AuthorizerId] : ["--authorization-type", "NONE"]));
  }
  for (const [statement, suffix] of [["routes", "/isolated/*"], ["authorizer", "/authorizers/" + AuthorizerId]]) {
    missing(() => aws("lambda", "add-permission", "--function-name", name, "--qualifier", release.Version, "--statement-id", "isolated-" + statement,
      "--action", "lambda:InvokeFunction", "--principal", "apigateway.amazonaws.com", "--source-arn", gatewayArn + suffix), "ResourceConflictException");
  }
  const stages = aws("apigatewayv2", "get-stages", "--api-id", apiId).Items;
  assert(stages.every(({ StageName }) => StageName === "isolated"));
  const deployment = aws("apigatewayv2", "create-deployment", "--api-id", apiId);
  aws("apigatewayv2", stages.length ? "update-stage" : "create-stage", "--api-id", apiId, "--stage-name", "isolated",
    "--deployment-id", deployment.DeploymentId, "--default-route-settings", json("limits.json", {
      ThrottlingRateLimit: 8, ThrottlingBurstLimit: 16, DataTraceEnabled: false, LoggingLevel: "OFF",
    }));
  console.log(JSON.stringify({ apiId, authorizer: AuthorizerId, deployment: deployment.DeploymentId, endpoint: api.ApiEndpoint + "/isolated",
    lambda: functionArn, version: release.Version, table: connections, codeSha256: release.CodeSha256 }));
} catch (error) {
  console.error(String(error.stderr || error.message));
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
