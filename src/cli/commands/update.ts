import chalk from "chalk";
import { createInterface } from "readline/promises";
import { type UpdateItem } from "../../types.js";
import { checkUpdates } from "../../update/check.js";
import { runUpdates } from "../../update/run.js";

const what = (i: UpdateItem) =>
  i.action === "repin" ? `${i.current} → ${i.latest} (pinned in the hub)`
  : i.action === "clear-npx-cache" ? `${i.current} → ${i.latest} (npx cache)`
  : `${i.current} → ${i.latest} (uvx cache)`;

/** Ask once; anything but yes is no. Without a terminal to ask in, it's no. */
async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

export async function updateCommand(names: string[], options: { check?: boolean; yes?: boolean }): Promise<void> {
  console.log(chalk.dim("  Checking npm, PyPI and what's running…"));
  const items = await checkUpdates(names);
  const todo = items.filter((i) => i.action);
  const width = Math.max(4, ...items.map((i) => i.name.length));

  for (const i of items) {
    const running = i.running ? chalk.dim(`  ${i.running} running`) : "";
    if (i.action) console.log(`  ${chalk.yellow("↑")} ${i.name.padEnd(width)}  ${what(i)}${running}`);
    else if (i.note) console.log(chalk.dim(`    ${i.name.padEnd(width)}  ${i.note}`));
    else console.log(`  ${chalk.green("✓")} ${i.name.padEnd(width)}  ${i.current ?? i.latest} is the latest`);
  }
  if (todo.length === 0) return console.log(`\n  ${chalk.green("Everything is up to date.")}`);
  if (options.check) return console.log(chalk.dim(`\n  ${todo.length} can be updated. Run without --check to update them.`));

  const stopping = todo.reduce((n, i) => n + i.running, 0);
  console.log(`\n  Updating ${todo.length} server(s) stops ${stopping} running process(es); your editors start them again with the new version.`);
  if (!options.yes && !(await confirm("  Go ahead? (y/N) "))) {
    return console.log(chalk.dim("  Nothing changed. Add --yes to update without asking."));
  }

  await runUpdates(todo, (e) => {
    if (e.type === "step") {
      const mark = e.ok ? chalk.green("✓") : chalk.red("✗");
      console.log(`  [${e.index}/${todo.length}] ${mark} ${e.id}  ${e.ok ? chalk.dim(e.message) : chalk.red(e.message)}`);
    } else if (e.type === "done") {
      console.log(`\n  ${e.updated} updated, ${e.failed} failed, ${e.stopped} process(es) stopped${e.synced ? ", editors synced" : ""}.`);
      if (e.stopped) console.log(chalk.dim("  If an editor doesn't bring a server back, reconnect it there (Claude Code: /mcp)."));
    }
  });
}
