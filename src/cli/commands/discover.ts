import chalk from "chalk";
import { searchNpm } from "../../discovery/npm.js";
import { searchOfficialRegistry } from "../../discovery/official.js";
import { findRunningMcpProcesses } from "../../discovery/process.js";

// A terminal wants a short list; the dashboard pages through all of them
const SHOWN = 20;

export async function discoverCommand(
  query: string | undefined,
  options: { npm?: boolean; running?: boolean }
): Promise<void> {
  if (options.npm) {
    console.log(chalk.blue("  npm registry:"));
    const results = (await searchNpm(query)).results.slice(0, SHOWN);
    if (results.length === 0) {
      console.log(chalk.dim("    No packages found"));
    } else {
      for (const r of results) {
        console.log(`    ${chalk.green(r.name)}`);
        if (r.description)
          console.log(chalk.dim(`      ${r.description.substring(0, 80)}`));
      }
    }
    console.log();
  }

  if (options.running) {
    console.log(chalk.blue("  Running processes:"));
    const results = await findRunningMcpProcesses();
    if (results.length === 0) {
      console.log(chalk.dim("    No MCP processes found"));
    } else {
      for (const r of results) {
        console.log(`    ${chalk.yellow(r.name)}: ${r.description}`);
      }
    }
    console.log();
  }

  // The public list of MCP servers is the official MCP Registry
  if (!options.npm && !options.running) {
    console.log(chalk.blue("  MCP Registry:"));
    try {
      const { results } = await searchOfficialRegistry(query);
      if (results.length === 0) console.log(chalk.dim("    No servers found"));
      for (const r of results.slice(0, SHOWN)) {
        console.log(`    ${chalk.green(r.name)}`);
        if (r.description) console.log(chalk.dim(`      ${r.description}`));
        // How it would be added: a URL for a remote server, a command for a package
        const how = r.url ?? (r.command ? `$ ${[r.command, ...(r.args ?? [])].join(" ")}` : "");
        if (how) console.log(chalk.dim(`      ${how}`));
      }
      if (results.length > SHOWN) {
        console.log(chalk.dim(`\n    Showing the first ${SHOWN}. Add a word to narrow it down (discover github), or page through them all in the dashboard.`));
      }
    } catch (err) {
      console.log(chalk.red(`    ${(err as Error).message}`));
    }
  }
}
