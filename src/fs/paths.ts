import { homedir } from "os";
import { sep } from "path";

/** /Users/you/code/app → ~/code/app, for showing a path without the user name in it. */
export function tilde(path: string, home = homedir()): string {
  return path === home ? "~" : path.startsWith(home + sep) ? "~" + path.slice(home.length) : path;
}
