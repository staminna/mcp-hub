import { useRoute, type Route } from "./router.ts";
import { Dashboard } from "./pages/Dashboard.tsx";
import { ServerDetail } from "./pages/ServerDetail.tsx";
import { AddServer } from "./pages/AddServer.tsx";
import { Targets } from "./pages/Targets.tsx";
import { Diff } from "./pages/Diff.tsx";
import { Import } from "./pages/Import.tsx";
import { Discover } from "./pages/Discover.tsx";
import { FindSkills } from "./pages/FindSkills.tsx";
import { Xray } from "./pages/Xray.tsx";
import { MarkdownBrowser } from "./pages/MarkdownBrowser.tsx";
import { Secrets } from "./pages/Secrets.tsx";
import { Team } from "./pages/Team.tsx";
import { Knowledge } from "./pages/Knowledge.tsx";
import { GitHub } from "./pages/GitHub.tsx";
import { Costs } from "./pages/Costs.tsx";
import { People } from "./pages/People.tsx";
import { useAuth } from "./auth.tsx";
import { Empty } from "./components/ui.tsx";
import { useTheme } from "./theme.ts";

const NAV: ({ view: Route["view"]; label: string; hash: string; also?: Route["view"][] } | null)[] = [
  { view: "team", label: "Team", hash: "#/team" },
  { view: "knowledge", label: "Knowledge", hash: "#/knowledge" },
  { view: "github", label: "GitHub", hash: "#/github" },
  { view: "costs", label: "Costs", hash: "#/costs" },
  null,
  { view: "dashboard", label: "Servers", hash: "#/", also: ["server", "add"] },
  { view: "xray", label: "X-ray", hash: "#/xray" },
  { view: "diff", label: "Changes", hash: "#/diff" },
  { view: "targets", label: "Editors", hash: "#/targets" },
  { view: "secrets", label: "Secrets", hash: "#/secrets" },
  null,
  { view: "skills", label: "Skills", hash: "#/skills" },
  { view: "memories", label: "Memories", hash: "#/memories" },
  null,
  { view: "import", label: "Import", hash: "#/import" },
  { view: "discover", label: "Find servers", hash: "#/discover" },
  { view: "find-skills", label: "Find skills", hash: "#/find-skills" },
  null,
  { view: "people", label: "People", hash: "#/people" },
];

function Page({ route }: { route: Route }) {
  switch (route.view) {
    case "dashboard": return <Dashboard />;
    case "server": return <ServerDetail key={route.id} id={route.id} />;
    case "add": return <AddServer />;
    case "targets": return <Targets />;
    case "diff": return <Diff />;
    case "import": return <Import />;
    case "discover": return <Discover />;
    case "find-skills": return <FindSkills />;
    case "xray": return <Xray />;
    case "skills": return <MarkdownBrowser key="skills" kind="skills" />;
    case "memories": return <MarkdownBrowser key="memories" kind="memories" />;
    case "secrets": return <Secrets />;
    case "team": return <Team />;
    case "knowledge": return <Knowledge />;
    case "costs": return <Costs />;
    case "people": return <People />;
    case "github": return <GitHub key={route.repo ?? ""} repo={route.repo} />;
    default:
      return <div className="page"><Empty title="There's no page here" action={<a className="btn btn-ghost" href="#/">Go to servers</a>} /></div>;
  }
}

export function App() {
  const route = useRoute();
  const [theme, setTheme] = useTheme();
  const { user, logout } = useAuth();
  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          Meshora
        </a>
        <nav className="nav">
          {NAV.map((n, i) =>
            n ? (
              <a key={n.view} href={n.hash}
                className={`nav-item${route.view === n.view || n.also?.includes(route.view) ? " active" : ""}`}
                aria-current={route.view === n.view ? "page" : undefined}>
                {n.label}
              </a>
            ) : <hr key={i} />,
          )}
        </nav>
        {user && (
          <div className="sidebar-user">
            <a href="#/people" className="mono">{user.username}</a>
            <button type="button" className="link-btn" onClick={() => void logout()}>Log out</button>
          </div>
        )}
        <button type="button" className="theme-toggle" aria-pressed={theme === "dark"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          <span className="switch" role="presentation" aria-checked={theme === "dark"}><span /></span>
          Night vision
        </button>
      </aside>
      <main className="main">
        <Page route={route} />
      </main>
    </div>
  );
}
