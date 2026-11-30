import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen } from "@testing-library/react";
import { App } from "./App.tsx";
import { initialTheme } from "./theme.ts";
import { installFakeApi } from "./test/fakeApi.ts";
import { renderWithToasts } from "./test/render.tsx";

// An in-memory localStorage, so tests don't depend on the runtime's own
beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
});
afterEach(() => {
  delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
});

describe("light and night vision", () => {
  it("uses the saved choice, else the system setting, and survives blocked storage", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("dark") }));
    expect(initialTheme()).toBe("dark");
    localStorage.setItem("mcp-hub-theme", "light");
    expect(initialTheme()).toBe("light");
    vi.stubGlobal("matchMedia", undefined);
    localStorage.setItem("mcp-hub-theme", "odd");
    expect(initialTheme()).toBe("light");
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    expect(initialTheme()).toBe("light");
  });

  it("toggles night vision from the sidebar, remembers it, and lists Team first", async () => {
    installFakeApi();
    const { user } = renderWithToasts(<App />);
    const toggle = screen.getByRole("button", { name: "Night vision" });
    expect(document.documentElement.dataset.theme).toBe("light");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("mcp-hub-theme")).toBe("dark");
    await user.click(toggle);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.querySelector(".nav a")!.textContent).toBe("Team");
  });
});
