import { existsSync } from "fs";
import { basename } from "path";
import { tilde } from "../fs/paths.js";
import { repoFromRemote, sys } from "./client.js";

export interface GitInfo {
  branch: string;
  /** Local branches, most recently used first. */
  branches: string[];
  /** Files changed, added or untracked. */
  changes: number;
  upstream?: string;
  ahead: number;
  behind: number;
  /** `when` is an ISO date; the dashboard words it in your language. */
  lastCommit?: { hash: string; subject: string; when: string };
  /** "owner/name" when the origin remote is on GitHub. */
  repo?: string;
}

const git = (cwd: string, ...args: string[]) => sys.run("git", args, cwd).then((s) => s.trim());

/** Branch, changes, ahead/behind, last commit and GitHub repo of a folder; null when it isn't a git repo. */
export async function gitInfo(cwd: string): Promise<GitInfo | null> {
  if (!existsSync(cwd)) return null;
  let status: string;
  try {
    status = await git(cwd, "status", "--porcelain=v1", "--branch");
  } catch {
    return null;
  }
  const [head, ...files] = status.split("\n");
  const m = head.match(/^## (?:No commits yet on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(.*)\])?/);
  const info: GitInfo = {
    branch: m?.[1] ?? "HEAD",
    branches: [],
    changes: files.filter(Boolean).length,
    upstream: m?.[2],
    ahead: Number(m?.[3]?.match(/ahead (\d+)/)?.[1] ?? 0),
    behind: Number(m?.[3]?.match(/behind (\d+)/)?.[1] ?? 0),
  };
  const [branches, last, remote] = await Promise.all([
    git(cwd, "for-each-ref", "--sort=-committerdate", "--count=15", "--format=%(refname:short)", "refs/heads").catch(() => ""),
    git(cwd, "log", "-1", "--format=%h%x00%s%x00%cI").catch(() => ""),
    git(cwd, "remote", "get-url", "origin").catch(() => ""),
  ]);
  info.branches = branches.split("\n").filter(Boolean);
  const [hash, subject, when] = last.split("\0");
  if (hash && subject !== undefined) info.lastCommit = { hash, subject, when };
  info.repo = repoFromRemote(remote) ?? undefined;
  return info;
}

export interface Project {
  path: string;
  /** The path with your home folder as ~, for showing. */
  shortPath: string;
  name: string;
  /** Agents that work in this folder. */
  agents: string[];
  /** True for the hub's own folder. */
  hub: boolean;
  git: GitInfo | null;
}

/** The hub's folder and every agent's folder, each once, with its git state. */
export async function listProjects(hubPath: string, agents: { id: string; cwd: string }[]): Promise<Project[]> {
  const paths = [hubPath, ...agents.map((a) => a.cwd)].filter((p, i, all) => all.indexOf(p) === i);
  return Promise.all(
    paths.map(async (path) => ({
      path,
      shortPath: tilde(path),
      name: basename(path) || path,
      agents: agents.filter((a) => a.cwd === path).map((a) => a.id),
      hub: path === hubPath,
      git: await gitInfo(path),
    })),
  );
}
