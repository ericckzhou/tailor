import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { checkBundledLicenses } from "./check-bundled-licenses.mjs";

const packageName = basename(process.cwd());
const verify = process.argv.includes("--check");
const license = "AGPL-3.0-only";

const configs = {
  frontend: {
    entry: "index.html",
    runtime: {
      "@fontsource-variable/inter": "OFL-1.1",
      "@fontsource-variable/source-serif-4": "OFL-1.1",
      "js-tokens": "MIT",
      "loose-envify": "MIT",
      react: "MIT",
      "react-dom": "MIT",
      scheduler: "MIT",
    },
    // Vite emits a module-preload helper into the production JS.
    build: { vite: "MIT" },
  },
  extension: {
    entry: "manifest.json",
    runtime: {},
    build: { esbuild: "MIT" },
  },
};

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const config = configs[packageName];
check(config, "Run this from the frontend or extension directory");
check(readFileSync(join("dist", config.entry)).length > 0, "build the distribution first");
const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
check(manifest.license === license && packages[""].license === license, "incorrect project license metadata");
const lockedRuntime = Object.keys(packages).filter((path) => path && !packages[path].dev).sort();
const reviewedRuntime = Object.keys(config.runtime).map((name) => "node_modules/" + name).sort();
check(JSON.stringify(lockedRuntime) === JSON.stringify(reviewedRuntime), "review the changed runtime dependency licenses");

const reviewed = { ...config.runtime, ...config.build };
if (packageName === "frontend") {
  const bundled = JSON.parse(readFileSync("dist/.vite/bundled-licenses.json", "utf8"));
  checkBundledLicenses(bundled, reviewed, packages);
}

const files = new Map([["LICENSE", readFileSync("../LICENSE")]]);
const summary = [
  "# Tailor third-party notices",
  "",
  "The following packages are shipped, used by production dependencies, or supply build-generated code.",
  "They retain the licenses listed below.",
  "",
];
for (const [name, expected] of Object.entries(reviewed)) {
  const dir = join("node_modules", name);
  const locked = packages["node_modules/" + name];
  const installed = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  check(installed.name === name && installed.version === locked?.version, "installed package differs from lock: " + name);
  check(installed.license === expected && locked.license === expected, "review the changed license for " + name);
  const filename = name in config.build ? "LICENSE.md" : "LICENSE";
  const notice = readFileSync(join(dir, filename));
  check(notice.toString("utf8").trim(), "empty license text for " + name);
  const output = "licenses/" + name.replace(/^@/, "").replace("/", "-") + "-" + filename;
  files.set(output, notice);
  summary.push("- " + name + " " + installed.version + " (" + expected + "). [" + filename + "](" + output + ")");
}
files.set("THIRD_PARTY_NOTICES.md", Buffer.from(summary.join("\n") + "\n"));

if (!verify) mkdirSync("dist/licenses", { recursive: true });
for (const [file, content] of files) {
  const output = join("dist", file);
  if (!verify) writeFileSync(output, content);
  check(readFileSync(output).equals(content), "missing or altered " + output);
}
console.log("Verified " + packageName + " distribution licenses");
