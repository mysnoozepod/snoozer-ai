import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const region = "us-east-1";
const apiId = "kk5q02okq4";
const lambda = "snoozer-staging-rehearsal";
const logGroup = "/aws/lambda/" + lambda;
const dashboard = "snoozer-ascension-rehearsal";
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

  const widget = (y, title, stat, metrics) => ({ type: "metric", x: 0, y, width: 12, height: 6,
    properties: { region, title, stat, period: 300, view: "timeSeries", metrics } });
  const definition = { widgets: [
    widget(0, "Gateway latency", "p95", [["AWS/ApiGateway", "Latency", "ApiId", apiId, "Stage", "isolated"],
      ["AWS/ApiGateway", "IntegrationLatency", "ApiId", apiId, "Stage", "isolated"]]),
    widget(6, "Gateway responses", "Sum", [["AWS/ApiGateway", "4xx", "ApiId", apiId, "Stage", "isolated"],
      ["AWS/ApiGateway", "5xx", "ApiId", apiId, "Stage", "isolated"]]),
    widget(12, "Backend errors and invocation throttles", "Sum", [["AWS/Lambda", "Errors", "FunctionName", lambda],
      ["AWS/Lambda", "Throttles", "FunctionName", lambda]]),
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
  const alarms = aws("cloudwatch", "describe-alarms", "--alarm-name-prefix", dashboard);
  console.log(JSON.stringify({ dashboard, logRetentionDays: 14, alarms: alarms.MetricAlarms.map(({ AlarmName, StateValue }) => [AlarmName, StateValue]) }));
} catch (error) {
  console.error(String(error.stderr || error.message));
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
