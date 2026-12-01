import { useEffect, useState } from "react";

export type Route =
  | { view: "dashboard" }
  | { view: "server"; id: string }
  | { view: "add" }
  | { view: "targets" }
  | { view: "diff" }
  | { view: "import" }
  | { view: "discover" }
  | { view: "xray" }
  | { view: "find-skills" }
  | { view: "skills" }
  | { view: "memories" }
  | { view: "secrets" }
  | { view: "team" }
  | { view: "knowledge" }
  | { view: "costs" }
  | { view: "people" }
  | { view: "github"; repo?: string }
  | { view: "404" };

export function matchRoute(hash: string): Route {
  const path = hash.replace(/^#/, "") || "/";
  if (path === "/") return { view: "dashboard" };
  const server = path.match(/^\/server\/(.+)$/);
  if (server) return { view: "server", id: decodeURIComponent(server[1]) };
  const gh = path.match(/^\/github(?:\/([\w.-]+\/[\w.-]+))?$/);
  if (gh) return gh[1] ? { view: "github", repo: gh[1] } : { view: "github" };
  const simple = ["add", "targets", "diff", "import", "discover", "find-skills", "skills", "memories", "secrets", "xray", "team", "knowledge", "costs", "people"] as const;
  const hit = simple.find((v) => path === `/${v}`);
  return hit ? { view: hit } : { view: "404" };
}

export function useRoute(): Route {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return matchRoute(hash);
}

export function navigate(to: string): void {
  window.location.hash = to;
}
