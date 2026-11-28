import chalk from "chalk";
import { getAdapter } from "../../targets/registry.js";
import { type XrayCost } from "../../types.js";
import { buildXray, measureCosts, summarise } from "../../xray/report.js";

const n = (x: number) => x.toLocaleString("en");
/** "1 server", "2 servers" */
const some = (x: number, one: string) => `${n(x)} ${one}${x === 1 ? "" : "s"}`;

/** One line a person can paste somewhere: numbers only, no server names. */
export function shareText(s: ReturnType<typeof summarise>, days: number): string {
  const cost = s.tokens === undefined ? "" :
    ` Their tool definitions take ~${n(s.tokens)} tokens of every conversation, ~${n(s.unusedTokens!)} of that for servers I didn't use.`;
  return `My MCP setup: ${some(s.servers, "server")} in ${some(s.editors, "editor")}, ${s.used} used in the last ${some(days, "day")}.${cost} Measured with MCP Hub.`;
}

export async function xrayCommand(options: { cost?: boolean; json?: boolean; days?: string }): Promise<void> {
  const days = Number(options.days);
  const report = await buildXray(Number.isInteger(days) && days > 0 ? days : 30);
  let costs: Record<string, XrayCost> | undefined;
  if (options.cost) {
    if (!options.json) console.log(chalk.dim("  Starting each server to read its tool list…"));
    costs = await measureCosts();
  }
  const summary = summarise(report, costs);
  if (options.json) {
    console.log(JSON.stringify({ ...report, costs, summary }, null, 2));
    return;
  }

  console.log(chalk.blue(`  MCP X-ray: last ${some(report.days, "day")}, ${some(report.sessions, "Claude Code session")}`));
  if (report.servers.length === 0) {
    console.log(chalk.dim("  No MCP servers found in any editor's config on this machine."));
    return;
  }
  console.log(`\n  ${some(summary.servers, "server")} in ${some(summary.editors, "editor")}: ${chalk.green(`${summary.used} used`)}, ${chalk.yellow(`${summary.unused} not used`)}`);
  if (summary.tokens !== undefined) {
    console.log(`  ~${n(summary.tokens)} tokens of tool definitions in every conversation (estimate), ~${n(summary.unusedTokens!)} for servers not used`);
  }
  console.log(`  ${some(summary.keysAtRisk, "key")} at risk, ${some(summary.outOfSync, "editor")} out of sync`);

  const width = Math.max(...report.servers.map((s) => s.name.length));
  const cost = (id: string) => {
    const c = costs?.[id];
    return !c ? "" : "tokens" in c ? chalk.dim(`  ~${n(c.tokens)} tokens, ${some(c.tools, "tool")}`) : chalk.red(`  not measured: ${c.error}`);
  };
  const where = (editors: string[]) => chalk.dim(editors.map((e) => getAdapter(e as never).config.displayName).join(", "));
  for (const [title, used] of [["USED", true], ["NOT USED", false]] as const) {
    const rows = report.servers.filter((s) => (s.calls > 0) === used);
    if (rows.length === 0) continue;
    console.log(chalk.dim(`\n  ${title}`));
    for (const s of rows) {
      const use = used ? `${some(s.calls, "call").padStart(11)}  ${some(s.projects, "project").padStart(11)}  last ${s.lastUsed}  ` : "";
      console.log(`    ${s.name.padEnd(width)}  ${use}${where(s.editors)}${cost(s.id)}`);
    }
  }

  if (report.risks.length > 0) {
    console.log(chalk.dim("\n  KEYS AT RISK"));
    for (const r of report.risks) {
      const why = r.kind === "hub-file" ? "holds keys that belong in .env"
        : r.kind === "open-file" ? "can be read by other users of this Mac"
        : r.tracked ? "is tracked by git, so its keys travel with the repo" : "is a project file with keys in it";
      console.log(`    ${chalk.red(r.path)} ${why}: ${r.keys.join(", ")}`);
    }
  }

  console.log(chalk.dim("\n  EDITORS"));
  for (const e of report.editors) {
    const state = e.error ? chalk.red(e.error) : `${some(e.servers, "server")}, ${some(e.pending, "change")} pending, ${e.unmanaged} not managed by the hub`;
    console.log(`    ${e.label}  ${chalk.dim(e.path)}  ${state}`);
  }
  console.log(chalk.dim(`\n  ${shareText(summary, report.days)}`));
  if (!options.cost) console.log(chalk.dim("  Add --cost to measure what each server's tools take of every conversation (it starts each server)."));
}
