const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const legacyVersion = require("../data/academy/manifest.v1.json").version;
const candidateVersion = "snoozer-academy.v1.3.0";
let packagedMode = "legacy";
try {
  const metadata = JSON.parse(readFileSync(join(__dirname, "../build-release.json"), "utf8"));
  packagedMode = metadata.academyMode || "legacy";
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

function getAcademyMode(env = process.env) {
  const selected = env.SNOOZER_ACADEMY_MODE ?? packagedMode;
  return selected === "hybrid" || selected === "legacy" ? selected : "off";
}

function getAcademyVersion(mode) {
  return mode === "hybrid" ? candidateVersion : mode === "legacy" ? legacyVersion : null;
}

module.exports = { getAcademyMode, getAcademyVersion };
