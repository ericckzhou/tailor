import { describe, expect, it } from "vitest";
import { estimateBrowserZoom, viewerZoom } from "./browserZoom";

// Inner width in CSS pixels shrinks or grows with page zoom; outer width (screen pixels) does not.
const at = (zoom: number, osScale = 1, outerWidth = 1920, border = 0) => ({
  outerWidth,
  innerWidth: Math.round((outerWidth - border) / zoom),
  devicePixelRatio: osScale * zoom,
});

describe("estimateBrowserZoom", () => {
  it.each([0.5, 2 / 3, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 2])("finds %s page zoom", (zoom) => {
    expect(estimateBrowserZoom(at(zoom))).toBeCloseTo(zoom, 5);
  });

  it("works on scaled displays", () => {
    expect(estimateBrowserZoom(at(0.8, 1.25))).toBeCloseTo(0.8, 5);
    expect(estimateBrowserZoom(at(0.9, 1.5, 2560))).toBeCloseTo(0.9, 5);
  });

  it("tolerates window borders", () => {
    expect(estimateBrowserZoom(at(1, 1, 1936, 16))).toBe(1);
    expect(estimateBrowserZoom(at(0.8, 1, 1936, 16))).toBeCloseTo(0.8, 5);
  });

  it("assumes no zoom when the widths don't match a zoom step", () => {
    // A side panel narrows the page without zooming it.
    expect(estimateBrowserZoom({ outerWidth: 1920, innerWidth: 1500, devicePixelRatio: 1.5 })).toBe(1);
  });

  it("assumes no zoom when the window size is unknown", () => {
    expect(estimateBrowserZoom({ outerWidth: 0, innerWidth: 0, devicePixelRatio: 1 })).toBe(1);
  });
});

describe("viewerZoom", () => {
  it("asks the PDF viewer for 80% at normal page zoom", () => {
    expect(viewerZoom(1)).toBe(80);
  });

  it("cancels out the page zoom so the PDF still shows at 80%", () => {
    expect(viewerZoom(0.8)).toBe(100);
    expect(viewerZoom(1.25)).toBe(64);
    expect(viewerZoom(2 / 3)).toBe(120);
  });
});
