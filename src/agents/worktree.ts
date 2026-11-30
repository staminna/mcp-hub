import { mkdir } from "fs/promises";
import { existsSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";
import { HUB_HOME } from "../config/defaults.js";
import { sys } from "../github/client.js";
import type { Agent } from "./store.js";

/** Where agents' own worktrees live: inside the hub folder, gitignored. */
export const WORKTREES_DIR = join(HUB_HOME, "worktrees");
export const agentBranch = (id: string) => `meshora/${id}`;

const git = (cwd: string, ...args: string[]) => sys.run("git", args, cwd).then((s) => s.trim());

/** One worktree per agent and repo: pointing the agent at another repo gets it a new one. */
const treePath = (id: string, top: string) => join(WORKTREES_DIR, `${id}-${createHash("sha1").update(top).digest("hex").slice(0, 8)}`);

export interface BranchStatus {
  agent: string;
  branch: string;
  /** Files changed in its worktree and not committed yet. */
  changes: number;
  /** Its commits that the repo's current branch doesn't have yet. */
  ahead: number;
}

/** How far an agent's own branch has got, without creating anything; null when it has none yet. */
export async function branchStatus(agent: Agent): Promise<BranchStatus | null> {
  if (agent.ownBranch === false || !existsSync(agent.cwd)) return null;
  let top: string;
  try {
    top = await git(agent.cwd, "rev-parse", "--show-toplevel");
  } catch {
    return null;
  }
  const tree = treePath(agent.id, top);
  if (!existsSync(join(tree, ".git"))) return null;
  const branch = agentBranch(agent.id);
  const [status, ahead] = await Promise.all([
    git(tree, "status", "--porcelain").catch(() => ""),
    git(top, "rev-list", "--count", `HEAD..${branch}`).catch(() => "0"),
  ]);
  return { agent: agent.id, branch, changes: status.split("\n").filter(Boolean).length, ahead: Number(ahead) || 0 };
}

export interface Place {
  /** The folder the agent runs in. */
  dir: string;
  /** Its own branch, when it works in a worktree. */
  branch?: string;
}

/**
 * Where an agent works. In a git repo with at least one commit, it gets its own worktree
 * of that repo on branch meshora/<id>, made once and reused for every task, so agents
 * never edit your checkout or each other's files, and its Claude session (tied to a
 * folder) keeps working. Anywhere else, or with ownBranch off, it works in its folder.
 */
export async function workplace(agent: Agent): Promise<Place> {
  await mkdir(agent.cwd, { recursive: true });
  if (agent.ownBranch === false) return { dir: agent.cwd };
  let top: string;
  let prefix: string;
  try {
    top = await git(agent.cwd, "rev-parse", "--show-toplevel");
    prefix = await git(agent.cwd, "rev-parse", "--show-prefix");
    await git(top, "rev-parse", "--verify", "--quiet", "HEAD");
  } catch {
    return { dir: agent.cwd }; // not a repo, or no commit to branch from yet
  }
  const branch = agentBranch(agent.id);
  const tree = treePath(agent.id, top);
  if (!existsSync(join(tree, ".git"))) {
    await git(top, "worktree", "prune"); // forget worktrees whose folder was deleted
    const exists = await git(top, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).then(() => true, () => false);
    await git(top, "worktree", "add", ...(exists ? [tree, branch] : ["-b", branch, tree, "HEAD"]));
  }
  // The same sub folder in the worktree; git doesn't keep empty folders, so make it
  const dir = join(tree, prefix.replace(/\/+$/, ""));
  await mkdir(dir, { recursive: true });
  return { dir, branch };
}
