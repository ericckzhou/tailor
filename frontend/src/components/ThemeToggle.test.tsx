import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_KEY, initialTheme } from "./theme";
import { ThemeToggle } from "./ThemeToggle";

function mockSystemDark(dark: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: dark && query.includes("dark"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

afterEach(() => vi.unstubAllGlobals());

describe("initialTheme", () => {
  it("follows the system when nothing is saved", () => {
    mockSystemDark(true);
    expect(initialTheme()).toBe("dark");
    mockSystemDark(false);
    expect(initialTheme()).toBe("light");
  });

  it("prefers a saved choice over the system", () => {
    mockSystemDark(true);
    localStorage.setItem(THEME_KEY, "light");
    expect(initialTheme()).toBe("light");
  });

  it("ignores a saved value that is not a theme", () => {
    mockSystemDark(false);
    localStorage.setItem(THEME_KEY, "purple");
    expect(initialTheme()).toBe("light");
  });
});

describe("ThemeToggle", () => {
  it("switches from dark to light and remembers the choice", async () => {
    mockSystemDark(true);
    render(<ThemeToggle />);
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");

    await userEvent.setup().click(screen.getByRole("button", { name: "Switch to light mode" }));

    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(screen.getByRole("button", { name: "Switch to dark mode" })).toBeInTheDocument();
  });

  it("switches from light to dark", async () => {
    mockSystemDark(false);
    render(<ThemeToggle />);

    await userEvent.setup().click(screen.getByRole("button", { name: "Switch to dark mode" }));

    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
  });
});
