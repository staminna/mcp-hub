import { useEffect, useState } from "react";

export type Theme = "light" | "dark";
const KEY = "meshora-theme";

/** What you picked last time; otherwise the system's light or dark setting. */
export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // storage blocked: fall through to the system setting
  }
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Light (off-white) or night vision (dark). Sets <html data-theme> and remembers the choice. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const choose = (t: Theme) => {
    setTheme(t);
    try {
      localStorage.setItem(KEY, t);
    } catch {
      // not remembered, still applied
    }
  };
  return [theme, choose];
}
