import { describe, expect, it } from "vitest";
import { coverageColor } from "./coverage";

const RED = "hsl(0 68% 46%)";
const ORANGE = "hsl(28 85% 50%)";
const YELLOW = "hsl(48 90% 48%)";
const GREEN = "hsl(120 50% 40%)";

describe("coverageColor", () => {
  it.each([
    [0, RED],
    [29, RED],
    [30, ORANGE],
    [49, ORANGE],
    [50, YELLOW],
    [69, YELLOW],
    [70, GREEN],
    [100, GREEN],
  ])("%i%% is drawn as %s", (percent, color) => {
    expect(coverageColor(percent)).toBe(color);
  });
});
