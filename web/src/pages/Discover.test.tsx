import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { Discover } from "./Discover.tsx";
import { takePrefill } from "../prefill.ts";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";

describe("Discover (Find servers)", () => {
  it("lists popular servers and hands one to the Add form", async () => {
    installFakeApi({
      registry: [
        { name: "@modelcontextprotocol/server-filesystem", source: "registry", description: "Files" },
        { name: "github-mcp-server", source: "registry" },
        { name: "plain", source: "registry" },
        { name: "com.githubcard/mcp", source: "registry" },
        { name: "@eslint/mcp", source: "registry" },
        { name: "mcp", source: "registry" },
      ],
    });
    const { user } = renderWithToasts(<Discover />);
    expect(await screen.findByText("Files")).toBeTruthy();
    const buttons = screen.getAllByText("Use this");
    await user.click(buttons[0]);
    expect(window.location.hash).toBe("#/add");
    expect(takePrefill()).toMatchObject({ name: "filesystem", description: "Files", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem"] });
    await user.click(buttons[1]);
    expect(takePrefill()!.name).toBe("github");
    await user.click(buttons[2]);
    expect(takePrefill()!.name).toBe("plain");
    // a name that's only "mcp" says nothing: the owner is used instead, when there is one
    const names: string[] = [];
    for (const b of buttons.slice(3)) { await user.click(b); names.push(takePrefill()!.name!); }
    expect(names).toEqual(["githubcard", "eslint", "mcp"]);
  });

  it("searches npm and shows no-result states", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<Discover />);
    await screen.findByText("Files");
    await user.click(screen.getByRole("tab", { name: "Search npm" }));
    expect(screen.getByText("Search npm for MCP servers")).toBeTruthy();
    const box = screen.getByLabelText("Search npm");
    await user.clear(box);
    await user.click(screen.getByText("Search", { selector: "button" }));
    expect(st.calls.some((c) => c.path === "/api/discover/npm")).toBe(false); // empty query ignored
    await user.type(box, " postgres ");
    await user.click(screen.getByText("Search", { selector: "button" }));
    expect(await screen.findByText("postgres-mcp-server")).toBeTruthy();
    st.npm = [];
    await user.click(screen.getByText("Search", { selector: "button" }));
    expect(await screen.findByText("Nothing found")).toBeTruthy();
  });

  it("pages through npm results, and Next keeps to the search that was run", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    const st = installFakeApi({ pageSize: 2, npm: ["a", "b", "c", "d", "e"].map((n) => ({ name: `${n}-mcp`, source: "npm" as const })) });
    const { user } = renderWithToasts(<Discover />);
    await screen.findByText("Files");
    await user.click(screen.getByRole("tab", { name: "Search npm" }));
    await user.click(screen.getByText("Search", { selector: "button" }));
    expect(await screen.findByText("1–2 of 5")).toBeTruthy();
    const off = (label: string) => (screen.getByText(label) as HTMLButtonElement).disabled;
    expect([off("Previous"), off("Next")]).toEqual([true, false]);

    // typing in the box without searching doesn't change what Next pages through
    await user.type(screen.getByLabelText("Search npm"), "-edited");
    await user.click(screen.getByText("Next"));
    expect(await screen.findByText("3–4 of 5")).toBeTruthy();
    expect(screen.getByText("c-mcp")).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    await user.click(screen.getByText("Next"));
    expect(await screen.findByText("5–5 of 5")).toBeTruthy();
    expect([off("Previous"), off("Next")]).toEqual([false, true]);
    await user.click(screen.getByText("Previous"));
    expect(await screen.findByText("3–4 of 5")).toBeTruthy();
    expect(st.calls.filter((c) => c.path === "/api/discover/npm").map((c) => c.query)).toEqual([
      "?q=mcp-server&page=1", "?q=mcp-server&page=2", "?q=mcp-server&page=3", "?q=mcp-server&page=2",
    ]);
  });

  it("browses the MCP Registry page by page and fills the Add form from an entry", async () => {
    vi.stubGlobal("scrollTo", vi.fn());
    const st = installFakeApi({
      pageSize: 1,
      official: [
        { name: "io.github.acme/weather-mcp", source: "official", description: "Weather", transport: "stdio", command: "uvx", args: ["weather-mcp"], env: { WEATHER_KEY: "${WEATHER_KEY}" }, link: "https://github.com/acme/weather" },
        { name: "com.acme/remote", source: "official", transport: "streamable-http", url: "https://acme.example/mcp" },
        { name: "com.acme/manual", source: "official", description: "Build it yourself" },
      ],
    });
    const { user } = renderWithToasts(<Discover />);
    await user.click(screen.getByRole("tab", { name: "MCP Registry" }));
    expect(await screen.findByText("io.github.acme/weather-mcp")).toBeTruthy();
    expect(screen.getByText("Page 1")).toBeTruthy();
    expect(screen.getByText("Project page").getAttribute("href")).toBe("https://github.com/acme/weather");
    await user.click(screen.getByText("Use this"));
    expect(window.location.hash).toBe("#/add");
    expect(takePrefill()).toEqual({
      name: "weather", description: "Weather", transport: "stdio", command: "uvx", args: ["weather-mcp"],
      url: undefined, env: { WEATHER_KEY: "${WEATHER_KEY}" }, targets: "*",
    });

    // a server reached by URL: no command, and no project page to link to
    await user.click(screen.getByText("Next"));
    expect(await screen.findByText("com.acme/remote")).toBeTruthy();
    expect(screen.queryByText("Project page")).toBeNull();
    await user.click(screen.getByText("Use this"));
    expect(takePrefill()).toMatchObject({ name: "remote", transport: "streamable-http", url: "https://acme.example/mcp" });

    // an entry the hub can't launch is shown, without the button
    await user.click(screen.getByText("Next"));
    expect(await screen.findByText("Set up by hand")).toBeTruthy();
    expect(screen.queryByText("Use this")).toBeNull();
    expect((screen.getByText("Next") as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByText("Previous"));
    expect(await screen.findByText("com.acme/remote")).toBeTruthy();
    expect(screen.getByText("Page 2")).toBeTruthy();

    // a search starts again at the first page; one page of results needs no pager
    await user.type(screen.getByLabelText("Search the MCP Registry"), " manual ");
    await user.click(screen.getByText("Search", { selector: "button" }));
    expect(await screen.findByText("com.acme/manual")).toBeTruthy();
    expect(screen.queryByText("Previous")).toBeNull();
    expect(st.calls.filter((c) => c.path === "/api/discover/official").map((c) => c.query)).toEqual([
      "?q=", "?q=&cursor=1", "?q=&cursor=2", "?q=&cursor=1", "?q=manual",
    ]);
  });

  it("scans running processes and rescans", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<Discover />);
    await screen.findByText("Files");
    await user.click(screen.getByRole("tab", { name: "Running on this Mac" }));
    expect(await screen.findByText("node mcp.js")).toBeTruthy();
    st.running = [];
    await user.click(screen.getByText("Scan again"));
    expect(await screen.findByText("No MCP processes running")).toBeTruthy();
    // switching back reuses the cached registry result
    const before = st.calls.filter((c) => c.path === "/api/discover/registry").length;
    await user.click(screen.getByRole("tab", { name: "Popular" }));
    expect(st.calls.filter((c) => c.path === "/api/discover/registry").length).toBe(before);
  });

  it("reports a failed search", async () => {
    installFakeApi({ fail: { "GET /api/discover/registry": { status: 500, body: "offline" } } });
    renderWithToasts(<Discover />);
    expect(await screen.findByText("Search failed")).toBeTruthy();
  });

  it("a process without a description still renders", async () => {
    installFakeApi({ running: [{ name: "p", source: "process" }] });
    const { user } = renderWithToasts(<Discover />);
    await user.click(screen.getByRole("tab", { name: "Running on this Mac" }));
    expect(await screen.findByRole("listitem")).toBeTruthy();
  });
});
