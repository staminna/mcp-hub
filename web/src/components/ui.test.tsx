import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmButton, Empty, Lamp, Loading, PageHeader, Pager, Spinner, Tag, syncSummary } from "./ui.tsx";
import "../test/render.tsx";

const base = { added: [], updated: [], unmanaged: [], skipped: [] };

describe("ui", () => {
  it("renders the simple pieces", () => {
    render(
      <>
        <Spinner />
        <Loading label="Wait" />
        <Lamp status="healthy" />
        <Lamp status="unhealthy" title="custom" />
        <Lamp status="unknown" />
        <Lamp status="checking" />
        <Tag>t1</Tag>
        <Empty title="Nothing" />
        <Empty title="Full" action={<button>act</button>}>why</Empty>
        <PageHeader title="Head" />
        <PageHeader title="Head2" subtitle="sub" actions={<button>go</button>} />
      </>,
    );
    expect(screen.getByText("Wait")).toBeTruthy();
    expect(screen.getByTitle("Healthy")).toBeTruthy();
    expect(screen.getByTitle("custom").textContent).toBe("Unhealthy");
    expect(screen.getByText("Not checked")).toBeTruthy();
    expect(screen.getByText("Checking…")).toBeTruthy();
    expect(screen.getByText("why")).toBeTruthy();
    expect(screen.getByText("sub")).toBeTruthy();
    expect(screen.getByText("go")).toBeTruthy();
  });

  it("ConfirmButton needs a second click, and Keep backs out", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<ConfirmButton onConfirm={onConfirm} confirmLabel="Really">Delete</ConfirmButton>);
    await user.click(screen.getByText("Delete"));
    await user.click(screen.getByText("Keep"));
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByText("Delete"));
    await user.click(screen.getByText("Really"));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.getByText("Delete").className).toBe("btn btn-danger");
  });

  it("Pager turns pages, and a side with no page is switched off", async () => {
    const user = userEvent.setup();
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const { rerender } = render(<Pager summary="21–40 of 90" onPrev={onPrev} onNext={onNext} />);
    expect(screen.getByText("21–40 of 90")).toBeTruthy();
    await user.click(screen.getByText("Previous"));
    await user.click(screen.getByText("Next"));
    expect([onPrev.mock.calls.length, onNext.mock.calls.length]).toEqual([1, 1]);

    const off = (label: string) => (screen.getByText(label) as HTMLButtonElement).disabled;
    rerender(<Pager summary="Page 1" onNext={onNext} />);
    expect([off("Previous"), off("Next")]).toEqual([true, false]);
    rerender(<Pager summary="Page 9" onPrev={onPrev} />);
    expect([off("Previous"), off("Next")]).toEqual([false, true]);
    rerender(<Pager summary="Page 2" onPrev={onPrev} onNext={onNext} disabled />);
    expect([off("Previous"), off("Next")]).toEqual([true, true]);
  });

  it("syncSummary covers each outcome", () => {
    expect(syncSummary({ ...base, error: "bad" })).toBe("bad");
    expect(syncSummary(base)).toBe("Already in sync");
    expect(syncSummary({ added: ["a"], updated: ["b", "c"], unmanaged: ["d"], skipped: [{ id: "e" }, { id: "f" }] })).toBe(
      "1 added, 2 updated, 1 unmanaged kept, 2 skipped (missing .env vars: e, f)",
    );
  });
});
