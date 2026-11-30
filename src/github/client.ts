import { execFile } from "child_process";
import { loadEnvFile } from "../secrets/env-file.js";

/** Where the GitHub token came from. The token itself never leaves the server. */
export type TokenSource = ".env" | "environment" | "gh";

/** Runs a command, or calls the network. An object so tests can replace both. */
export const sys = {
  fetch: (url: string, init: RequestInit): Promise<Response> => fetch(url, init),
  run(cmd: string, args: string[], cwd?: string): Promise<string> {
    return new Promise((resolve, reject) =>
      execFile(cmd, args, { cwd, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(String(out)))),
    );
  },
};

/** The hub's .env first, then the environment, then the GitHub CLI's login (`gh auth token`). */
export async function githubToken(): Promise<{ token: string; source: TokenSource } | null> {
  const file = await loadEnvFile();
  for (const k of ["GITHUB_TOKEN", "GH_TOKEN"]) if (file[k]) return { token: file[k], source: ".env" };
  for (const k of ["GITHUB_TOKEN", "GH_TOKEN"]) if (process.env[k]) return { token: process.env[k]!, source: "environment" };
  try {
    const token = (await sys.run("gh", ["auth", "token"])).trim();
    if (token) return { token, source: "gh" };
  } catch {
    // gh missing or not signed in
  }
  return null;
}

export class GitHubError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export const NOT_CONNECTED = "Not connected to GitHub. Add GITHUB_TOKEN on the Secrets page, or run `gh auth login`.";

/** One call to the GitHub REST API (or GraphQL with path "/graphql"). Errors carry GitHub's own message. */
export async function github<T>(method: string, path: string, body?: unknown): Promise<T> {
  const auth = await githubToken();
  if (!auth) throw new GitHubError(NOT_CONNECTED, 401);
  const res = await sys.fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${auth.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "meshora",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { message?: string; errors?: { message?: string }[] };
  if (!res.ok) {
    const detail = data.errors?.[0]?.message;
    throw new GitHubError(data.message ? `GitHub: ${data.message}${detail ? ` (${detail})` : ""}` : `GitHub answered ${res.status}`, res.status);
  }
  if (path === "/graphql" && data.errors?.length) throw new GitHubError(`GitHub: ${data.errors[0].message}`, 422);
  return data as T;
}

/** "owner/name" from a git remote URL on github.com (https or ssh), else null. */
export function repoFromRemote(url: string): string | null {
  const m = url.trim().match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}
