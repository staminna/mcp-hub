import chalk from "chalk";
import { buildReport, readLedger, reportText } from "../../agents/ledger.js";
import { sendToSlack } from "../../report/slack.js";

/** `meshora report [--days 7] [--slack]`: agents' tokens and cost; --slack also posts it. */
export async function reportCommand({ days = "7", slack = false }: { days?: string; slack?: boolean }): Promise<void> {
  const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);
  const text = reportText(buildReport(await readLedger(), n));
  console.log(text.replace(/\*([^*]+)\*/g, (_m, s: string) => chalk.bold(s)));
  if (!slack) return;
  try {
    await sendToSlack(text);
    console.log(chalk.green("\n  Posted to Slack."));
  } catch (err) {
    console.error(chalk.red(`\n  ${(err as Error).message}`));
    process.exitCode = 1;
  }
}
