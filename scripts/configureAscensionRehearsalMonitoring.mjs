import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const region = "us-east-1";
const apiId = "kk5q02okq4";
const lambda = "snoozer-staging-rehearsal";
const wsLambda = "snoozer-ascension-rehearsal-ws";
const wsLogGroup = "/aws/lambda/" + wsLambda;
const logGroup = "/aws/lambda/" + lambda;
const dashboard = "snoozer-ascension-rehearsal";
const metricsNamespace = "Snoozer/AscensionDevelopment";
const scratch = mkdtempSync(join(tmpdir(), "snoozer-metrics-"));
function aws(...args) {
  const result = execFileSync("aws", [...args, "--region", region, "--output", "json", "--no-cli-pager"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  return result ? JSON.parse(result) : null;
}
try {
  const { Name } = aws("apigatewayv2", "get-api", "--api-id", apiId);
  if (Name !== "snoozer-ascension-rehearsal-http") throw new Error("Expected isolated rehearsal API");
  const { logGroups } = aws("logs", "describe-log-groups", "--log-group-name-prefix", logGroup);
  if (!logGroups.some(({ logGroupName }) => logGroupName === logGroup)) {
    aws("logs", "create-log-group", "--log-group-name", logGroup);
  }
  aws("logs", "put-retention-policy", "--log-group-name", logGroup, "--retention-in-days", "14");
  const identity = aws("sts", "get-caller-identity");
  const functionConfig = aws("lambda", "get-function-configuration", "--function-name", lambda, "--qualifier", "ascension-candidate",
    "--query", "{role:Role,group:LoggingConfig.LogGroup}");
  if (functionConfig.group !== logGroup) throw new Error("Invalid rehearsal logging destination");
  const role = functionConfig.role.split("/").at(-1);
  const roleStatement = { Version: "2012-10-17", Statement: [{ Effect: "Allow",
    Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
    Resource: "arn:aws:logs:" + region + ":" + identity.Account + ":log-group:" + logGroup + ":log-stream:*",
  }] };
  const roleFile = join(scratch, "log-scope.json");
  writeFileSync(roleFile, JSON.stringify(roleStatement));
  aws("iam", "put-role-policy", "--role-name", role, "--policy-name", "AscensionRehearsalLogDelivery",
    "--policy-document", "file://" + roleFile);

  const widget = (y, title, stat, metrics) => ({ type: "metric", x: 0, y, width: 12, height: 6,
    properties: { region, title, stat, period: 300, view: "timeSeries", metrics } });
  const insights = (y, title, groups, query) => ({ type: "log", x: 0, y, width: 24, height: 6,
    properties: { region, title, view: "table", query: groups.map((name) => "SOURCE '" + name + "'").join(" | ") + "\n| " + query } });
  const modelFilters = [
    ["ModelFailures", '{ $.src = "ask-snoozer.conversation-core" && $.msg = "model_failure" }'],
    ["ProviderQuotaExhaustion", '{ $.src = "ask-snoozer.conversation-core" && $.msg = "model_failure" && $.transportFailure.kind = "upstream_quota_exhausted" }'],
    ["ConversationFallbacks", '{ $.src = "ask-snoozer.conversation-core" && $.msg = "fallback" }'],
    ["ConversationResponseMs", '{ $.src = "res" && $.routePath = "/ask-snoozer" && $.latencyMs = * }', "$.latencyMs"],
  ];
  for (const [metric, pattern, value = "1"] of modelFilters) {
    const transformation = join(scratch, metric + ".json");
    writeFileSync(transformation, JSON.stringify([{ metricName: metric, metricNamespace: metricsNamespace,
      metricValue: value, unit: value === "1" ? "Count" : "Milliseconds" }]));
    aws("logs", "put-metric-filter", "--log-group-name", logGroup, "--filter-name", "Ascension-" + metric,
      "--filter-pattern", pattern, "--metric-transformations", "file://" + transformation);
  }
  const definition = { widgets: [
    widget(0, "Gateway latency", "p95", [["AWS/ApiGateway", "Latency", "ApiId", apiId, "Stage", "isolated"],
      ["AWS/ApiGateway", "IntegrationLatency", "ApiId", apiId, "Stage", "isolated"]]),
    widget(6, "Gateway responses", "Sum", [["AWS/ApiGateway", "4xx", "ApiId", apiId, "Stage", "isolated"],
      ["AWS/ApiGateway", "5xx", "ApiId", apiId, "Stage", "isolated"]]),
    widget(12, "Backend errors and invocation throttles", "Sum", [["AWS/Lambda", "Errors", "FunctionName", lambda],
      ["AWS/Lambda", "Throttles", "FunctionName", lambda]]),
    widget(18, "Device invocation and errors", "Sum", [["AWS/Lambda", "Invocations", "FunctionName", wsLambda],
      ["AWS/Lambda", "Errors", "FunctionName", wsLambda]]),
    insights(24, "Model and Academy activity", [logGroup],
      "filter src = \"ask-snoozer.conversation-core\" or src = \"ask-snoozer.quality-trace\" | stats count(*) as events by src, msg, bin(5m)"),
    insights(30, "Authorization, commerce, and voice events", [logGroup, wsLogGroup],
      "filter src like /visit|shopify|rewards|hud|device|websocket/ | stats count(*) as events by src, msg, bin(5m)"),
    widget(36, "Model failures and protective fallbacks", "Sum", modelFilters.slice(0, 3).map(([name]) => [metricsNamespace, name])),
    widget(42, "Ask Snoozer response latency", "p95", [[metricsNamespace, "ConversationResponseMs"]]),
  ] };
  const file = join(scratch, "dashboard.json");
  writeFileSync(file, JSON.stringify(definition));
  const result = aws("cloudwatch", "put-dashboard", "--dashboard-name", dashboard, "--dashboard-body", "file://" + file);
  if (result.DashboardValidationMessages.length) throw new Error("Dashboard validation returned messages");
  for (const [metric, comparison, stat, threshold] of [
    ["Errors", "GreaterThanOrEqualToThreshold", ["--statistic", "Sum"], "3"],
    ["Throttles", "GreaterThanOrEqualToThreshold", ["--statistic", "Sum"], "1"],
    ["Duration", "GreaterThanThreshold", ["--extended-statistic", "p95"], "10000"],
  ]) {
    aws("cloudwatch", "put-metric-alarm", "--alarm-name", dashboard + "-" + metric.toLowerCase(),
      "--namespace", "AWS/Lambda", "--metric-name", metric, "--comparison-operator", comparison,
      "--dimensions", "Name=FunctionName,Value=" + lambda, "--period", "300", "--evaluation-periods", "2",
      "--datapoints-to-alarm", "2", "--threshold", threshold, "--treat-missing-data", "notBreaching", ...stat);
  }
  aws("cloudwatch", "put-metric-alarm", "--alarm-name", dashboard + "-gateway-5xx", "--namespace", "AWS/ApiGateway",
    "--metric-name", "5xx", "--comparison-operator", "GreaterThanOrEqualToThreshold",
    "--dimensions", "Name=ApiId,Value=" + apiId, "Name=Stage,Value=isolated", "--period", "300", "--evaluation-periods", "2",
    "--datapoints-to-alarm", "2", "--threshold", "3", "--treat-missing-data", "notBreaching", "--statistic", "Sum");
  aws("cloudwatch", "put-metric-alarm", "--alarm-name", dashboard + "-device-errors", "--namespace", "AWS/Lambda",
    "--metric-name", "Errors", "--comparison-operator", "GreaterThanOrEqualToThreshold",
    "--dimensions", "Name=FunctionName,Value=" + wsLambda, "--period", "300", "--evaluation-periods", "2",
    "--datapoints-to-alarm", "2", "--threshold", "3", "--treat-missing-data", "notBreaching", "--statistic", "Sum");
  aws("cloudwatch", "put-metric-alarm", "--alarm-name", dashboard + "-model-failure", "--namespace", metricsNamespace,
    "--metric-name", "ModelFailures", "--comparison-operator", "GreaterThanOrEqualToThreshold", "--period", "300",
    "--evaluation-periods", "2", "--datapoints-to-alarm", "2", "--threshold", "3", "--treat-missing-data", "notBreaching", "--statistic", "Sum");
  const alarms = aws("cloudwatch", "describe-alarms", "--alarm-name-prefix", dashboard);
  console.log(JSON.stringify({ dashboard, logRetentionDays: 14, alarms: alarms.MetricAlarms.map(({ AlarmName, StateValue }) => [AlarmName, StateValue]) }));
} catch (error) {
  console.error(String(error.stderr || error.message));
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
