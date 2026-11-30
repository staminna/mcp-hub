import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { UpdateServers } from "./UpdateServers.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";

const row = (name: string) => screen.getByText(name, { selector: ".mono" }).closest("li")!;

describe("UpdateServers", () => {
  it("shows what has an update, then updates with a progress bar and a line per server", async () => {
    let release = () => {};
    const st = installFakeApi({ delay: { "POST /api/update": new Promise<void>((r) => { release = r; }) } });
    const onDone = vi.fn();
    const { user } = renderWithToasts(<UpdateServers onDone={onDone} />);
    await user.click(screen.getByText("Update servers"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((screen.getByText("Update servers", { selector: "button" }) as HTMLButtonElement).disabled).toBe(true);
    expect(await screen.findByText(/3 with a newer version\. Updating stops 2 running copies/)).toBeTruthy();
    expect(row("ssh").textContent).toBe("↑ssh2.18.0 → 2.29.0, pinned in the hub");
    expect(row("fetch").textContent).toBe("↑fetch1.0 → 1.1, from the uvx cache");
    expect(row("cached").textContent).toBe("↑cached1.0.0 → 2.0.0, from the npx cache");
    expect(screen.queryByText("fine")).toBeNull(); // nothing to do for it

    await user.click(screen.getByText("Update 3 servers"));
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByText("0 of 3")).toBeTruthy();
    expect((screen.getByText("Cancel") as HTMLButtonElement).disabled).toBe(true); // can't close mid-way
    release();
    expect(await screen.findByText("2 updated, 1 failed, 2 stopped, editors synced.")).toBeTruthy();
    expect(onDone).toHaveBeenCalledOnce();
    expect(screen.getByText("3 of 3")).toBeTruthy();
    expect((screen.getByRole("progressbar") as HTMLProgressElement).value).toBe(3);
    expect(row("ssh").textContent).toBe("✓ssh2.18.0 → 2.29.0, 2 stopped");
    expect(row("fetch").querySelector(".error-text")!.textContent).toBe("uv not found");
    expect(st.calls.find((c) => c.method === "POST")!.body).toEqual({ ids: ["ssh", "fetch", "cached"] });

    await user.click(screen.getByText("Close"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says when everything is up to date, and the summary without a sync", async () => {
    const st = installFakeApi();
    st.updates = [st.updates[3]];
    const { user } = renderWithToasts(<UpdateServers />);
    await user.click(screen.getByText("Update servers"));
    expect(await screen.findByText("Everything is up to date.")).toBeTruthy();
    await user.click(screen.getByText("Close"));

    st.updates = [{ ...st.updates[0], id: "one", name: "one", action: "clear-npx-cache", current: "1", latest: "2", running: 1 }];
    st.updateEvents = [{ type: "step", index: 1, id: "one", ok: true, message: "done" }, { type: "done", updated: 1, failed: 0, stopped: 1, synced: false }];
    await user.click(screen.getByText("Update servers"));
    expect(await screen.findByText(/Updating stops 1 running copy;/)).toBeTruthy();
    await user.click(screen.getByText("Update 1 server"));
    expect(await screen.findByText("1 updated, 0 failed, 1 stopped.")).toBeTruthy();
  });

  it("says why the check or the update failed", async () => {
    const st = installFakeApi({ fail: { "GET /api/update": { status: 500, body: '{"error":"npm is down"}' } } });
    const { user } = renderWithToasts(<UpdateServers />);
    await user.click(screen.getByText("Update servers"));
    expect(await screen.findByText("npm is down")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();

    st.fail = { "POST /api/update": { status: 502 } };
    await user.click(screen.getByText("Update servers"));
    await user.click(await screen.findByText("Update 3 servers"));
    expect(await screen.findByText("The update stopped")).toBeTruthy();
    expect(screen.getByText("HTTP 502")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Update 3 servers")).toBeTruthy()); // can try again
  });
});
