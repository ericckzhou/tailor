import { expect, it } from "vitest";
import { checkBundledLicenses } from "../../../scripts/check-bundled-licenses.mjs";

const reviewed = { react: "MIT" };
const lock = {
  "node_modules/react": { version: "18.3.1", license: "MIT" },
  "node_modules/lru-cache": { version: "11.5.4", license: "BlueOak-1.0.0", dev: true },
};
const react = { name: "react", version: "18.3.1", identifier: "MIT" };

it("requires a notice for a bundled dev dependency", () => {
  const bundled = [react, { name: "lru-cache", version: "11.5.4", identifier: "BlueOak-1.0.0" }];
  expect(() => checkBundledLicenses(bundled, reviewed, lock)).toThrow("lru-cache@11.5.4");
});

it("checks the license and version for reviewed bundled dependencies", () => {
  expect(() => checkBundledLicenses([react], reviewed, lock)).not.toThrow();
  expect(() => checkBundledLicenses([{ ...react, identifier: "ISC" }], reviewed, lock)).toThrow("react@18.3.1");
  expect(() => checkBundledLicenses([{ ...react, version: "19.0.0" }], reviewed, lock)).toThrow("react@19.0.0");
});
