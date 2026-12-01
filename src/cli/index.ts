import { Command } from "commander";
import { importCommand } from "./commands/import.js";
import { listCommand } from "./commands/list.js";
import { addCommand } from "./commands/add.js";
import { removeCommand, enableCommand, disableCommand } from "./commands/remove.js";
import { syncCommand } from "./commands/sync.js";
import { diffCommand } from "./commands/diff.js";
import { targetsListCommand, targetsEnableCommand, targetsDisableCommand } from "./commands/targets.js";
import { backupCommand } from "./commands/backup.js";
import { healthCommand } from "./commands/health.js";
import { discoverCommand } from "./commands/discover.js";
import { xrayCommand } from "./commands/xray.js";
import { reportCommand } from "./commands/report.js";
import { updateCommand } from "./commands/update.js";
import { serveCommand } from "./commands/serve.js";
import { deployCommand } from "./commands/deploy.js";
import {
  skillsListCommand,
  skillsShowCommand,
  memoriesListCommand,
  memoriesShowCommand,
} from "./commands/content.js";

/**
 * `meshora` on its own, and `-help` typed by habit, both mean `--help`: the help on
 * stdout and exit code 0, where commander would exit 1 or say "unknown option".
 */
export function helpArgs(argv: string[]): string[] {
  const args = argv.map((a) => (a === "-help" ? "--help" : a));
  return args.length > 2 ? args : [...args, "--help"];
}

export function createCLI(): Command {
  const program = new Command();

  program
    .name("meshora")
    .description("Central MCP Server Manager")
    .version("1.2.0");

  program
    .command("import")
    .description("Import servers from IDE configs")
    .option("--from <ide>", "Import from specific IDE")
    .option("--all", "Import from all IDEs")
    .action(importCommand);

  program
    .command("list")
    .description("List all servers")
    .option("--tag <tag>", "Filter by tag")
    .option("--target <ide>", "Filter by target IDE")
    .option("--json", "Output as JSON")
    .action(listCommand);

  program
    .command("add <name>")
    .description("Add a new server")
    .option("--command <cmd>", "stdio command")
    .option("--args <args...>", "Command arguments")
    .option("--url <url>", "HTTP transport URL")
    .option("--env <vars...>", "Environment variables (KEY=VAL)")
    .option("--tags <tags...>", "Tags")
    .option("--targets <targets...>", "Target IDEs")
    .option("--description <desc>", "Description")
    .option("--cwd <dir>", "Working directory")
    .action(addCommand);

  program
    .command("remove <name>")
    .description("Remove a server")
    .action(removeCommand);

  program
    .command("enable <name>")
    .description("Enable a server")
    .action(enableCommand);

  program
    .command("disable <name>")
    .description("Disable a server")
    .action(disableCommand);

  const targets = program
    .command("targets")
    .description("List editors and whether sync writes to them")
    .action(targetsListCommand);
  targets
    .command("enable <ide>")
    .description("Turn an editor on: sync writes to it")
    .action(targetsEnableCommand);
  targets
    .command("disable <ide>")
    .description("Turn an editor off: sync, diff and auto-sync skip it")
    .action(targetsDisableCommand);

  program
    .command("sync")
    .description("Sync config to IDE targets")
    .option("--target <ide>", "Sync to specific IDE")
    .option("--dry-run", "Preview changes without writing")
    .option("--all", "Sync to all targets")
    .action(syncCommand);

  program
    .command("diff")
    .description("Show differences between hub and IDE configs")
    .option("--target <ide>", "Show diff for specific IDE")
    .action(diffCommand);

  program
    .command("backup")
    .description("Backup all IDE configs")
    .action(backupCommand);

  program
    .command("health [name]")
    .description("Check server health")
    .option("--all", "Include disabled servers")
    .action(healthCommand);

  program
    .command("xray")
    .description("What your editors have, what you used, what it costs and what's at risk (read-only)")
    .option("--cost", "Also measure each server's tools (starts every server)")
    .option("--days <n>", "How many days of Claude Code sessions to read", "30")
    .option("--json", "Output as JSON")
    .action(xrayCommand);

  program
    .command("report")
    .description("Agents' tokens and cost per agent and project (last 7 days)")
    .option("--days <n>", "How many days back, 1 to 90", "7")
    .option("--slack", "Also post it to Slack (SLACK_WEBHOOK_URL in .env)")
    .action(reportCommand);

  program
    .command("update [names...]")
    .description("Update MCP servers to their latest versions and restart the running ones")
    .option("--check", "Only show what has an update")
    .option("--yes", "Don't ask before updating")
    .action(updateCommand);

  program
    .command("discover [query]")
    .description("Find MCP servers in the official MCP Registry")
    .option("--npm", "Search npm instead")
    .option("--running", "Find running MCP processes")
    .action(discoverCommand);

  program
    .command("serve")
    .description("Start web dashboard")
    .option("--port <port>", "Port number", "3847")
    .option("--host <host>", "Address to listen on (default 127.0.0.1, this machine only)")
    .option("--no-watch", "Don't watch mcp-hub.json and .env")
    .option("--auto-sync", "Sync editors as soon as mcp-hub.json or .env changes (default: report, don't write)")
    .action(async (opts) => {
      // A busy port is already explained by serveCommand; don't add a stack trace
      await serveCommand({
        port: parseInt(opts.port),
        host: opts.host,
        watch: !opts.watch ? undefined : opts.autoSync ? "auto" : "review",
      }).catch(() => {});
    });

  program
    .command("deploy <name>")
    .description("Deploy config to remote")
    .option("--ssh <host>", "Deploy via SSH")
    .option("--k8s", "Deploy to Kubernetes")
    .option("--context <ctx>", "K8s context")
    .option("--target <ide>", "Target config format")
    .action(deployCommand);

  const skills = program
    .command("skills")
    .description("Browse skills (~/.claude/skills, ~/.gemini/skills)");
  skills
    .command("list")
    .description("List skills")
    .option("--json", "Output as JSON")
    .action(skillsListCommand);
  skills
    .command("show <name>")
    .description("Print a skill's SKILL.md")
    .action(skillsShowCommand);

  const memories = program
    .command("memories")
    .description("Browse memories (~/.claude/projects/*/memory)");
  memories
    .command("list")
    .description("List memory files")
    .option("--project <p>", "Filter by project (substring)")
    .option("--json", "Output as JSON")
    .action(memoriesListCommand);
  memories
    .command("show <file>")
    .description("Print a memory file")
    .option("--project <p>", "Disambiguate by project (substring)")
    .action(memoriesShowCommand);

  return program;
}
