import { describe, it, expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Knowledge } from "./Knowledge.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";
import type { KnowledgeDoc } from "../api.ts";

const doc = (o: Partial<KnowledgeDoc> & { id: string; name: string }): KnowledgeDoc => ({ size: 2048, at: "2026-12-01T10:00:00.000Z", usedBy: [], ...o });
const row = (name: string) => within(screen.getByText(name).closest("tr")!);

describe("Knowledge", () => {
  it("starts empty and adds the documents you pick", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<Knowledge />);
    expect(await screen.findByText("No documents yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add documents" })); // opens the browser's file picker

    await user.upload(screen.getByLabelText("Add documents", { selector: "input" }), [new File(["%PDF-1.7"], "Handbook.pdf"), new File(["PK"], "Tone of voice.docx")]);
    expect(await screen.findByText("Tone of voice.docx", { selector: "a" })).toBeTruthy();
    expect(screen.getAllByText("Document added")).toHaveLength(2);
    expect(st.calls.filter((c) => c.method === "POST").map((c) => c.query)).toEqual(["?name=Handbook.pdf", "?name=Tone%20of%20voice.docx"]);
    const link = screen.getByRole("link", { name: "Handbook.pdf" });
    expect([link.getAttribute("href"), link.getAttribute("download")]).toEqual(["/api/knowledge/k1/file", "Handbook.pdf"]);
    expect(within(link.closest("tr")!).getByText("No agent yet")).toBeTruthy();
    expect(screen.queryByText("No documents yet")).toBeNull();
  });

  it("says why a document wasn't taken, and goes on with the next", async () => {
    const st = installFakeApi({ fail: { "POST /api/knowledge": { status: 415, body: '{"error":".png files can\'t be added here. These can: pdf, docx, md, txt."}' } } });
    renderWithToasts(<Knowledge />);
    await screen.findByText("No documents yet");
    // (the browser's picker only offers documents; the server checks again)
    fireEvent.change(screen.getByLabelText("Add documents", { selector: "input" }), { target: { files: [new File(["x"], "shot.png")] } });
    expect(await screen.findByText("Couldn't add shot.png")).toBeTruthy();
    expect(screen.getByText(".png files can't be added here. These can: pdf, docx, md, txt.")).toBeTruthy();
    expect(st.knowledge).toEqual([]);
    expect((screen.getByRole("button", { name: "Add documents" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows who reads each document and removes one after you confirm", async () => {
    const st = installFakeApi({
      knowledge: [doc({ id: "k1", name: "Handbook.pdf", size: 3 * 1024 * 1024, usedBy: ["ana", "bo"] }), doc({ id: "k2", name: "Notes.md" })],
    });
    const { user } = renderWithToasts(<Knowledge />);
    expect(await screen.findByText("Handbook.pdf")).toBeTruthy();
    expect(row("Handbook.pdf").getByText("3.0 MB")).toBeTruthy();
    expect(row("Handbook.pdf").getByText("@ana")).toBeTruthy();
    expect(row("Handbook.pdf").getByText("@bo")).toBeTruthy();

    st.fail["DELETE /api/knowledge/k2"] = { status: 500, body: "nope" };
    await user.click(screen.getByRole("button", { name: "Remove Notes.md" }));
    await user.click(screen.getByText("Remove", { selector: ".confirm .btn-danger" }));
    expect(await screen.findByText("Couldn't remove the document")).toBeTruthy();
    expect(screen.getByText("Notes.md")).toBeTruthy();

    // a document agents read says what removing it does to them
    await user.click(screen.getByRole("button", { name: "Remove Handbook.pdf" }));
    await user.click(screen.getByText("Remove, and untick it on its agents"));
    expect(await screen.findByText("Document removed")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Handbook.pdf", { selector: "a" })).toBeNull());
    expect(st.knowledge.map((d) => d.id)).toEqual(["k2"]);
  });
});
