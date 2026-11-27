import { describe, it, expect } from "vitest";
import { screen, waitFor } from "@testing-library/react";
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

  it("says so when there are no repos to read", async () => {
    const st = installFakeApi({ skillRepos: [] });
    renderWithToasts(<FindSkills />);
    expect(await screen.findByText("No skill repos are set up")).toBeTruthy();
    await waitFor(() => expect(skillCalls(st)).toEqual([]));
  });
});
