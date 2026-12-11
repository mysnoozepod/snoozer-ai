import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const frontend = createRequire(new URL("../omnia-journey/package.json", import.meta.url));
const { transform } = createRequire(frontend.resolve("vite/package.json"))("esbuild");
const runtimeDirs = ["handlers", "routes", "services", "utils"];
const runtimePaths = ["index.js", "package.json", "package-lock.json", "data", ...runtimeDirs, "shared", "faqs.json", "knowledge_base.json"];

async function stageLambdaRuntime(destination) {
  const relativeOutput = relative(root, destination);
  if (!relativeOutput.startsWith(".." + sep)) throw new Error("Stage Lambda outside the source tree.");
  await mkdir(destination);
  for (const item of runtimePaths) {
    await cp(join(root, item), join(destination, item), { recursive: true });
  }
  const shared = join(destination, "shared");
  const modules = (await readdir(shared)).filter((name) => name.endsWith(".mjs"));
  // Lambda disables require(ESM). Compile the shared sources only in the runtime package.
  for (const name of modules) {
    const source = await readFile(join(shared, name), "utf8");
    const { code } = await transform(source, { sourcefile: name, format: "cjs", platform: "node", target: "node24" });
    const compiled = code.replace(/\brequire\((["'])(\.\/[^"']+)\.mjs\1\)/g, "require($1$2.cjs$1)");
    await writeFile(join(shared, name.replace(/\.mjs$/, ".cjs")), compiled);
    await rm(join(shared, name));
  }
  const entries = ["index.js"];
  for (const directory of runtimeDirs) {
    for (const name of await readdir(join(destination, directory), { recursive: true })) {
      if (name.endsWith(".js")) entries.push(join(directory, name));
    }
  }
  for (const name of entries) {
    const filename = join(destination, name);
    const source = await readFile(filename, "utf8");
    const compiled = source.replace(/\brequire\((["'])((?:\.\.\/)+shared\/[^"']+)\.mjs\1\)/g, "require($1$2.cjs$1)");
    if (source !== compiled) await writeFile(filename, compiled);
  }
}

if (process.argv[2] === "--stage-to") {
  if (!process.argv[3]) throw new Error("Supply a new runtime staging directory.");
  await stageLambdaRuntime(resolve(process.argv[3]));
} else {
  const scratch = await mkdtemp(join(tmpdir(), "snoozer-lambda-"));
  try {
    const stage = join(scratch, "runtime");
    await stageLambdaRuntime(stage);
    const releaseCommit = process.env.SNOOZER_RELEASE_COMMIT;
    const paths = [...runtimePaths];
    if (releaseCommit) {
      if (!/^[a-f0-9]{40}$/.test(releaseCommit)) throw new Error("Release commit must be a full Git SHA.");
      const academyMode = process.env.SNOOZER_RELEASE_ACADEMY_MODE || "legacy";
      if (!["legacy", "hybrid", "off"].includes(academyMode)) throw new Error("Unsupported Academy release mode.");
      await writeFile(join(stage, "build-release.json"), JSON.stringify({ commit: releaseCommit, academyMode }));
      paths.push("build-release.json");
    }
    const smoke = spawnSync(process.execPath, [
      "--no-experimental-require-module", "--no-experimental-detect-module",
      "-e", [
        "const assert = require('node:assert/strict');",
        "assert.equal(typeof require('./index.js').lambdaHandler, 'function');",
        "assert.equal(typeof require('./services/askSnoozerModelCore.js').runSnoozerConversationCore, 'function');",
        "assert.ok(require('./services/snoozerAcademy.js').selectAcademyGuidance({ message: 'What is the price?' }).entries.length);",
        "if (require('./services/academyMode.js').getAcademyMode({}) === 'hybrid') assert.ok(require('./services/academyCandidate.js').selectAcademyCandidate({message:'What is the price?' }).entries.length);",
      ].join(" "),
    ], { cwd: stage, env: { ...process.env, NODE_PATH: join(root, "node_modules") }, stdio: "inherit" });
    if (smoke.error) throw smoke.error;
    if (smoke.status !== 0) throw new Error("Lambda runtime startup check failed.");
    const archive = join(scratch, "snoozer-backend.zip");
    if (process.platform !== "win32") await symlink(join(root, "node_modules"), join(stage, "node_modules"), "dir");
    const result = process.platform === "win32"
      ? spawnSync("tar", ["-a", "--dereference", "-cf", archive, "-C", stage, ...paths, "-C", root, "node_modules"], { stdio: "inherit" })
      : spawnSync("zip", ["-qr", archive, ...paths, "node_modules"], { cwd: stage, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("Lambda packaging failed.");
    const zip = await readFile(archive);
    if (zip.subarray(0, 4).toString("hex") !== "504b0304") throw new Error("Lambda artifact must be a ZIP archive.");
    await cp(archive, process.env.SNOOZER_RELEASE_ARCHIVE ? resolve(process.env.SNOOZER_RELEASE_ARCHIVE) : join(root, "snoozer-backend.zip"));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
