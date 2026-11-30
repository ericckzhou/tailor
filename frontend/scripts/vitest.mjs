// Runs vitest from the real-cased working directory.
//
// On Windows a terminal can report the drive as "c:" instead of "C:"; vitest
// then loads itself twice under two paths and every suite fails with
// "Vitest failed to find the current suite". realpath fixes the casing.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";

const cwd = realpathSync.native(process.cwd());
const cli = join(cwd, "node_modules", "vitest", "vitest.mjs");
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { cwd, stdio: "inherit" });
process.exit(result.status ?? 1);
