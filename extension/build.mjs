// Builds the unpacked extension into dist/: load that folder at chrome://extensions.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
const outdir = "dist";

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });
cpSync("static", outdir, { recursive: true });

const common = { bundle: true, target: "chrome116", outdir, logLevel: "info", legalComments: "eof" };
const builds = [
  // Pages and the worker are ES modules.
  { ...common, entryPoints: ["src/background.ts", "src/popup.ts", "src/options.ts"], format: "esm" },
  // Injected with chrome.scripting, which runs classic scripts only.
  { ...common, entryPoints: { content: "src/content/main.ts" }, format: "iife" },
];

if (watch) {
  for (const options of builds) await (await context(options)).watch();
} else {
  const results = await Promise.all(builds.map((options) => build({ ...options, metafile: true })));
  for (const { metafile } of results) {
    for (const input of Object.keys(metafile.inputs)) {
      if (input.split(/[\\/]/).includes("node_modules")) {
        throw new Error(`Review licenses before distributing bundled extension input: ${input}`);
      }
    }
  }
}
