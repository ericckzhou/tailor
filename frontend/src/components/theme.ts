import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";

/** localStorage key; public/theme-init.js reads the same key before first paint. */
export const THEME_KEY = "tailor.theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const THEME_COLOR: Record<Theme, string> = { light: "#1f3a5f", dark: "#0e131b" };

function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null; // storage blocked: fall back to the system setting
  }
}

function systemTheme(): Theme {
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** The saved choice if there is one, otherwise whatever the OS prefers. */
export function initialTheme(): Theme {
  return savedTheme() ?? systemTheme();
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
}

/** Current theme plus a toggle that saves the choice. Follows the OS until the user picks one. */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(DARK_QUERY);
    const onChange = () => {
      if (!savedTheme()) setTheme(media.matches ? "dark" : "light");
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const toggle = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        // storage blocked: the choice still applies for this session
      }
      return next;
    });
  }, []);

  return [theme, toggle];
}
