import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markup } from "./Markup";

describe("Markup", () => {
  it("bolds paired markers", () => {
    const { container } = render(<Markup text="Cut time by **35%** fast" />);
    expect(container.querySelector("strong")?.textContent).toBe("35%");
    expect(container.textContent).toBe("Cut time by 35% fast");
  });

  it("shows an unpaired marker as typed", () => {
    const { container } = render(<Markup text="a **b** c **d" />);
    expect(container.querySelectorAll("strong")).toHaveLength(1);
    expect(container.textContent).toBe("a b c **d");
  });
});
