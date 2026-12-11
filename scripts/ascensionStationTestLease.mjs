import { mkdirSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Rehearsal and development use the same bench station IDs. Provisioning replaces
// the station generation, so overlapping hosted or HTTP tests invalidate each other.
export function lockAscensionBench() {
  const directory = join(tmpdir(), "snoozer-ascension-bench-stations");
  try { mkdirSync(directory); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("An Ascension station test is already using these bench credentials.");
    throw error;
  }
  const release = () => { try { rmdirSync(directory); } catch (error) { if (error.code !== "ENOENT") throw error; } };
  process.once("exit", release);
  return () => { process.removeListener("exit", release); release(); };
}
