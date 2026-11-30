import { describe, it, expect, vi, afterEach } from "vitest";
import { cardSvg, downloadCard, shareText, summarise } from "./xray.ts";
import { defaultState } from "./test/fakeApi.ts";

afterEach(() => vi.unstubAllGlobals());

const { xray: report, xrayCosts: costs } = defaultState();

describe("X-ray summary", () => {
  it("counts servers, use, keys at risk and editors a sync would change", () => {
    expect(summarise(report, null)).toEqual({ servers: 3, editors: 2, used: 1, unused: 2, keysAtRisk: 4, outOfSync: 1 });
  });

  it("adds up tokens once measured; a server that couldn't be measured counts for nothing", () => {
    expect(summarise(report, costs)).toMatchObject({ tokens: 31700, unusedTokens: 30500 });
    expect(summarise(report, {})).toMatchObject({ tokens: 0, unusedTokens: 0 });
  });

  it("writes one line to share, with numbers only", () => {
    expect(shareText(summarise(report, null), 30)).toBe("My MCP setup: 3 servers in 2 editors, 1 used in the last 30 days. Measured with Meshora.");
    const withCost = shareText(summarise(report, costs), 7);
    expect(withCost).toBe("My MCP setup: 3 servers in 2 editors, 1 used in the last 7 days. Their tool definitions take ~31,700 tokens of every conversation, ~30,500 of that for servers I didn't use. Measured with Meshora.");
    for (const name of ["fetch", "Theirs", "cursor", "GITHUB_TOKEN"]) expect(withCost).not.toContain(name);
  });
});

describe("X-ray card", () => {
  it("draws the numbers, and the token figures only once they're measured", () => {
    const plain = cardSvg(summarise(report, null), 30);
    expect(plain).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1200" height="630"/);
    expect(plain).toContain(">3 servers</text>");
    expect(plain).toContain(">in 2 editors</text>");
    expect(plain).toContain(">1 of 3</text>");
    expect(plain).toContain(">used in the last 30 days</text>");
    expect(plain).toContain(">4 keys</text>");
    expect(plain).toContain(">at risk</text>");
    expect(plain).not.toContain("tokens");
    const measured = cardSvg(summarise(report, costs), 30);
    expect(measured).toContain(">~31,700</text>");
    expect(measured).toContain(">~30,500</text>");
    for (const name of ["fetch", "Theirs", "cursor", "mcp.json"]) expect(measured).not.toContain(name);
  });

  /** jsdom has no canvas and loads no images: stand-ins for the three browser pieces the download uses. */
  function browser(loads: boolean) {
    const made: string[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:card"), revokeObjectURL: vi.fn() }));
    vi.stubGlobal("Image", class {
      onload?: () => void;
      onerror?: () => void;
      set src(_url: string) { queueMicrotask(() => (loads ? this.onload : this.onerror)!()); }
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { made.push(`${this.download} ${this.href}`); });
    return { made, drawImage };
  }

  it("saves the card as a PNG", async () => {
    const { made, drawImage } = browser(true);
    await downloadCard("<svg/>");
    expect(drawImage).toHaveBeenCalledOnce();
    expect(made).toEqual(["mcp-xray.png data:image/png;base64,AAAA"]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:card");
    await downloadCard("<svg/>", "mine.png");
    expect(made[1]).toMatch(/^mine\.png /);
  });

  it("says so when the picture can't be drawn, and cleans up", async () => {
    const { made } = browser(false);
    await expect(downloadCard("<svg/>")).rejects.toThrow("The card couldn't be drawn");
    expect(made).toEqual([]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:card");
  });
});
