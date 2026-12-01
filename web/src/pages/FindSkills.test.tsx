import { describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { FindSkills } from "./FindSkills.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";

const skillCalls = (st: ReturnType<typeof installFakeApi>) => st.calls.filter((c) => c.path === "/api/skill-repos/skills").map((c) => c.query);

describe("FindSkills", () => {
  it("lists the first repo's skills, filters them and installs one", async () => {
    let release = () => {};
    const st = installFakeApi({ delay: { "POST /api/skill-repos/install": new Promise<void>((r) => { release = r; }) } });
    const { user } = renderWithToasts(<FindSkills />);
    expect(await screen.findByText("Work with PDF files")).toBeTruthy();
    expect(screen.getByText("acme/skills on GitHub").getAttribute("href")).toBe("https://github.com/acme/skills");
    expect(screen.getByRole("tab", { name: "Acme" }).getAttribute("aria-selected")).toBe("true");

    // docx is already installed and has no description; sizes read in KB or MB
    const docx = screen.getByText("docx").closest("article")!;
    expect(docx.textContent).toContain("No description.");
    expect(docx.textContent).toContain("Installed");
    expect(docx.textContent).toContain("· 1.1 MB");
    expect(screen.queryByLabelText("Install docx")).toBeNull();
    const pdf = screen.getByText("pdf").closest("article")!;
    expect(pdf.textContent).toContain("· 67 KB");
    expect(pdf.querySelector("a")!.getAttribute("href")).toBe("https://github.com/acme/skills/tree/HEAD/skills/pdf");
    const xlsx = screen.getByText("xlsx").closest("article")!;
    expect(xlsx.textContent).toContain("· 1 KB");
    expect(xlsx.querySelector("a")!.getAttribute("href")).toBe("https://github.com/acme/skills/tree/HEAD/skills/office%20tools/xlsx");

    const filter = screen.getByLabelText("Filter skills");
    await user.type(filter, "zzz");
    expect(screen.getByText("No skill matches “zzz”.")).toBeTruthy();
    await user.clear(filter);
    await user.type(filter, " SPREAD ");
    expect(screen.queryByText("pdf")).toBeNull();
    expect(screen.getByText("xlsx")).toBeTruthy();
    await user.clear(filter);

    // while one installs, the others wait
    await user.click(screen.getByLabelText("Install pdf"));
    expect((screen.getByLabelText("Install xlsx") as HTMLButtonElement).disabled).toBe(true);
    release();
    expect(await screen.findByText("pdf: 12 files in ~/.claude/skills/pdf")).toBeTruthy();
    expect(screen.queryByLabelText("Install pdf")).toBeNull();
    expect((screen.getByLabelText("Install xlsx") as HTMLButtonElement).disabled).toBe(false);
    expect(st.calls).toContainEqual({ method: "POST", path: "/api/skill-repos/install", body: { repo: "acme/skills", id: "pdf" } });
  });

  it("says why an install was refused and leaves the button", async () => {
    installFakeApi({ fail: { "POST /api/skill-repos/install": { status: 409, body: '{"error":"pdf is already in your skills folder."}' } } });
    const { user } = renderWithToasts(<FindSkills />);
    await user.click(await screen.findByLabelText("Install pdf"));
    expect(await screen.findByText("Couldn't install")).toBeTruthy();
    expect(screen.getByText("pdf is already in your skills folder.")).toBeTruthy();
    expect((screen.getByLabelText("Install pdf") as HTMLButtonElement).disabled).toBe(false);
  });

  it("reads a repo when its tab is first opened, and only then", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<FindSkills />);
    await screen.findByText("Work with PDF files");
    await user.type(screen.getByLabelText("Filter skills"), "pdf");
    await user.click(screen.getByRole("tab", { name: "Other" }));
    expect(await screen.findByText("This repo has no skills")).toBeTruthy();
    expect(screen.getByText("other/skills on GitHub")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Acme" }));
    expect(screen.getByText("xlsx")).toBeTruthy(); // the filter was cleared with the tab change
    expect(skillCalls(st)).toEqual(["?repo=acme%2Fskills", "?repo=other%2Fskills"]);
  });

  it("shows why a repo couldn't be read and tries again", async () => {
    const st = installFakeApi({ fail: { "GET /api/skill-repos/skills": { status: 429, body: '{"error":"GitHub\'s hourly limit for anonymous requests is used up."}' } } });
    const { user } = renderWithToasts(<FindSkills />);
    expect(await screen.findByText("Couldn't read this repo")).toBeTruthy();
    expect(screen.getByText("GitHub's hourly limit for anonymous requests is used up.")).toBeTruthy();
    st.fail = {};
    await user.click(screen.getByText("Try again"));
    expect(await screen.findByText("Work with PDF files")).toBeTruthy();
    expect(skillCalls(st)).toHaveLength(2);
  });

  it("shows a big repo 60 skills at a time, and the filter starts again at the first page", async () => {
    vi.stubGlobal("scrollTo", vi.fn());
    const many = Array.from({ length: 130 }, (_, i) => ({
      id: `app-${String(i).padStart(3, "0")}`, repo: "acme/skills", dir: `a/${i}`, name: `app ${i}`,
      description: i % 2 ? "odd one" : "even one", files: 1, bytes: 10, installed: false,
    }));
    installFakeApi({ repoSkills: { "acme/skills": many, "other/skills": [] } });
    const { user } = renderWithToasts(<FindSkills />);
    expect(await screen.findByText("app-000")).toBeTruthy();
    expect(screen.getByText("1–60 of 130")).toBeTruthy();
    expect(screen.queryByText("app-060")).toBeNull();
    await user.click(screen.getByText("Next"));
    expect(screen.getByText("61–120 of 130")).toBeTruthy();
    expect(screen.getByText("app-060")).toBeTruthy();
    await user.click(screen.getByText("Next"));
    expect(screen.getByText("121–130 of 130")).toBeTruthy();
    expect((screen.getByText("Next") as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByText("Previous"));
    expect(screen.getByText("61–120 of 130")).toBeTruthy();
    // 65 odd ones: two pages, starting from the first
    await user.type(screen.getByLabelText("Filter skills"), "odd");
    expect(screen.getByText("1–60 of 65")).toBeTruthy();
    expect(screen.getByText("app-001")).toBeTruthy();
    await user.type(screen.getByLabelText("Filter skills"), " zzz");
    expect(screen.queryByText("Previous")).toBeNull();
  });

  it("says so when there are no repos to read", async () => {
    const st = installFakeApi({ skillRepos: [] });
    renderWithToasts(<FindSkills />);
    expect(await screen.findByText("No skill repos are set up")).toBeTruthy();
    await waitFor(() => expect(skillCalls(st)).toEqual([]));
  });

  it("adds a repo from a URL, opens it, and can take it off the list again", async () => {
    const st = installFakeApi();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { user } = renderWithToasts(<FindSkills />);
    await screen.findByText("Work with PDF files");
    expect(screen.queryByText("Remove from list")).toBeNull(); // built-in repos stay

    await user.type(screen.getByLabelText("GitHub address of a repo or a skill"), "https://github.com/me/my-skills");
    await user.click(screen.getByRole("button", { name: "Add repo" }));
    expect(await screen.findByText("me/my-skills is now on the list")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "my-skills" }).getAttribute("aria-selected")).toBe("true");
    expect((screen.getByLabelText("GitHub address of a repo or a skill") as HTMLInputElement).value).toBe("");
    expect(st.calls).toContainEqual({ method: "POST", path: "/api/skill-repos", body: { url: "https://github.com/me/my-skills" } });

    await user.click(screen.getByRole("button", { name: "Remove from list" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "my-skills" })).toBeNull());
    expect(screen.getByRole("tab", { name: "Acme" }).getAttribute("aria-selected")).toBe("true");
  });

  it("imports one skill from its GitHub link and shows it installed in its repo's tab", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<FindSkills />);
    await screen.findByText("Work with PDF files");
    const box = screen.getByLabelText("GitHub address of a repo or a skill") as HTMLInputElement;
    expect((screen.getByRole("button", { name: "Import skill" }) as HTMLButtonElement).disabled).toBe(true);

    await user.type(box, "https://github.com/acme/skills/tree/main/skills/pdf");
    await user.click(screen.getByRole("button", { name: "Import skill" }));
    expect(await screen.findByText("Skill imported")).toBeTruthy();
    expect(screen.getByText("pdf: 12 files in ~/.claude/skills/pdf")).toBeTruthy();
    expect(st.calls).toContainEqual({ method: "POST", path: "/api/skill-repos/import", body: { url: "https://github.com/acme/skills/tree/main/skills/pdf" } });
    expect(box.value).toBe("");
    // Only the imported skill is listed, and it's marked installed
    await waitFor(() => expect((screen.getByLabelText("Filter skills") as HTMLInputElement).value).toBe("pdf"));
    await waitFor(() => expect(within(screen.getByText("pdf", { selector: "h3" }).closest("article")!).getByText("Installed")).toBeTruthy());

    // A skill from a repo that wasn't on the list: its repo becomes a tab
    st.repoSkills["me/mine"] = [{ id: "notes", repo: "me/mine", dir: "notes", name: "notes", description: "Take notes", files: 2, bytes: 100, installed: false }];
    await user.type(box, "https://github.com/me/mine/tree/main/notes");
    await user.click(screen.getByRole("button", { name: "Import skill" }));
    expect(await screen.findByRole("tab", { name: "mine" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("tab", { name: "mine" }).getAttribute("aria-selected")).toBe("true"));
    expect(await screen.findByText("Take notes")).toBeTruthy();
  });

  it("says why a skill couldn't be imported, keeps what was typed, and shows the repo that joined the list", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<FindSkills />);
    await screen.findByText("Work with PDF files");
    const box = screen.getByLabelText("GitHub address of a repo or a skill") as HTMLInputElement;
    await user.type(box, "https://github.com/me/other/tree/main/nope");
    await user.click(screen.getByRole("button", { name: "Import skill" }));
    expect(await screen.findByText("Couldn't import the skill")).toBeTruthy();
    expect(box.value).toBe("https://github.com/me/other/tree/main/nope");
    expect(await screen.findByRole("tab", { name: "other" })).toBeTruthy();
    expect(st.skillRepos.at(-1)!.repo).toBe("me/other");
  });

  it("says why a repo couldn't be added and keeps what was typed", async () => {
    installFakeApi({ fail: { "POST /api/skill-repos": { status: 404, body: '{"error":"GitHub has no public repo called me/nope"}' } } });
    const { user } = renderWithToasts(<FindSkills />);
    await screen.findByText("Work with PDF files");
    await user.type(screen.getByLabelText("GitHub address of a repo or a skill"), "https://github.com/me/nope");
    await user.click(screen.getByRole("button", { name: "Add repo" }));
    expect(await screen.findByText("GitHub has no public repo called me/nope")).toBeTruthy();
    expect((screen.getByLabelText("GitHub address of a repo or a skill") as HTMLInputElement).value).toBe("https://github.com/me/nope");
  });
});
