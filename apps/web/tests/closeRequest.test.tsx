import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ConfirmDialog } from "@/components/confirmDialog";
import { Drawer } from "@/components/console/drawer";

/** As the browser keeps them: Back ends the newest one, and with none left it leaves the page. */
const watchers: FakeWatcher[] = [];
class FakeWatcher {
  onclose: (() => void) | null = null;
  constructor() {
    watchers.push(this);
  }
  destroy() {
    const at = watchers.indexOf(this);
    if (at >= 0) watchers.splice(at, 1);
  }
}
const left = vi.fn();
const back = () =>
  act(() => {
    const top = watchers.pop();
    if (top) top.onclose?.();
    else left();
  });

beforeEach(() => {
  left.mockClear();
  vi.stubGlobal("CloseWatcher", FakeWatcher);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  watchers.length = 0;
});

function Screen() {
  const [open, setOpen] = useState(true);
  const [sure, setSure] = useState(false);
  return (
    <>
      <Drawer open={open} onClose={() => setOpen(false)} title="Add a number">
        <input aria-label="Name" defaultValue="" />
        <button type="button" onClick={() => setSure(true)}>
          Remove
        </button>
      </Drawer>
      {sure ? (
        <ConfirmDialog title="Remove it?" confirmLabel="Yes" pendingLabel="…" error={null} onCancel={() => setSure(false)} onConfirm={() => {}}>
          Sure?
        </ConfirmDialog>
      ) : null}
    </>
  );
}

it("closes the sheet on the phone's Back, and only then leaves the page", () => {
  render(<Screen />);
  expect(screen.getByRole("dialog", { name: "Add a number" })).toBeTruthy();
  back();
  expect(screen.queryByRole("dialog")).toBeNull();
  back();
  expect(left).toHaveBeenCalledTimes(1);
});

it("asks before it throws typing away, and closes one panel at a time", () => {
  render(<Screen />);
  const name = screen.getByLabelText("Name");
  fireEvent.focusIn(name);
  fireEvent.change(name, { target: { value: "Ravi" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  back();
  expect(screen.queryByRole("dialog", { name: "Remove it?" })).toBeNull();
  back();
  expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Ravi");
  expect(screen.getByRole("button", { name: /Keep/ })).toBeTruthy();
  // They touch the page to answer, so Back is heard again.
  fireEvent.pointerUp(screen.getByRole("button", { name: /Keep/ }));
  expect(watchers).toHaveLength(1);
});

it("leaves Escape to the panel, which has answered it already", () => {
  render(<Screen />);
  const name = screen.getByLabelText("Name");
  fireEvent.focusIn(name);
  fireEvent.change(name, { target: { value: "Ravi" } });
  fireEvent.keyDown(document.body, { key: "Escape" });
  back();
  // Asked once: a second answer would have taken the question away again.
  expect(screen.getByRole("button", { name: /Keep/ })).toBeTruthy();
  expect(watchers).toHaveLength(1);
});
