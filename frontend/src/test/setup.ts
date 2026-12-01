import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
  localStorage.clear(); // e.g. the Tailor tab's saved draft, so tests don't leak into each other
});
