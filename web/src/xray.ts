import type { XrayCost, XrayReport } from "./api.ts";

/** The numbers on the X-ray card. Token figures are absent until the cost has been measured. */
export interface XraySummary {
  servers: number;
  editors: number;
  used: number;
  unused: number;
  keysAtRisk: number;
  outOfSync: number;
  tokens?: number;
  unusedTokens?: number;
}

export const count = (x: number) => x.toLocaleString("en");
/** "1 server", "2 servers" */
export const some = (x: number, one: string) => `${count(x)} ${one}${x === 1 ? "" : "s"}`;

export function summarise(report: XrayReport, costs: Record<string, XrayCost> | null): XraySummary {
  const tokens = (id: string) => { const c = costs?.[id]; return c && "tokens" in c ? c.tokens : 0; };
  const unused = report.servers.filter((s) => s.calls === 0);
  return {
    servers: report.servers.length,
    editors: report.editors.length,
    used: report.servers.length - unused.length,
    unused: unused.length,
    keysAtRisk: report.risks.reduce((n, r) => n + r.keys.length, 0),
    outOfSync: report.editors.filter((e) => e.pending > 0).length,
    ...(costs ? {
      tokens: report.servers.reduce((n, s) => n + tokens(s.id), 0),
      unusedTokens: unused.reduce((n, s) => n + tokens(s.id), 0),
    } : {}),
  };
}

/** One line to paste somewhere. Numbers only: no server names, paths or keys. */
export function shareText(s: XraySummary, days: number): string {
  const cost = s.tokens === undefined ? "" :
    ` Their tool definitions take ~${count(s.tokens)} tokens of every conversation, ~${count(s.unusedTokens!)} of that for servers I didn't use.`;
  return `My MCP setup: ${some(s.servers, "server")} in ${some(s.editors, "editor")}, ${s.used} used in the last ${some(days, "day")}.${cost} Measured with Meshora.`;
}

const CARD = { width: 1200, height: 630 };
// The picture is saved as a file, so it cannot read the CSS variables: these repeat the night tokens in styles.css.
const INK = { bg: "#0b0d10", text: "#eceef2", muted: "#9ba3b0", accent: "#9db1ff" };

/** The card as a picture: the same numbers, laid out at the size link previews use. */
export function cardSvg(s: XraySummary, days: number): string {
  const figures: [string, string][] = [
    [some(s.servers, "server"), `in ${some(s.editors, "editor")}`],
    [`${s.used} of ${s.servers}`, `used in the last ${some(days, "day")}`],
    ...(s.tokens === undefined ? [] : [
      [`~${count(s.tokens)}`, "tokens in every conversation"],
      [`~${count(s.unusedTokens!)}`, "of those for servers not used"],
    ] as [string, string][]),
    [some(s.keysAtRisk, "key"), "at risk"],
  ];
  const rows = figures.map(([big, small], i) => {
    const x = 80 + (i % 2) * 540, y = 250 + Math.floor(i / 2) * 120;
    return `<text x="${x}" y="${y}" font-size="64" font-weight="700" fill="${INK.accent}">${big}</text>` +
      `<text x="${x}" y="${y + 36}" font-size="24" fill="${INK.muted}">${small}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD.width}" height="${CARD.height}" viewBox="0 0 ${CARD.width} ${CARD.height}" font-family="-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif">` +
    `<rect width="100%" height="100%" fill="${INK.bg}"/>` +
    `<text x="80" y="120" font-size="44" font-weight="700" fill="${INK.text}">My MCP setup, X-rayed</text>` +
    rows +
    `<text x="80" y="590" font-size="24" fill="${INK.muted}">Measured with Meshora</text>` +
    `</svg>`;
}

/** Save the card as a PNG, the format social sites take. */
export async function downloadCard(svg: string, fileName = "mcp-xray.png"): Promise<void> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    await new Promise((loaded, failed) => {
      image.onload = loaded;
      image.onerror = () => failed(new Error("The card couldn't be drawn"));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = CARD.width;
    canvas.height = CARD.height;
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    const link = document.createElement("a");
    link.download = fileName;
    link.href = canvas.toDataURL("image/png");
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}
