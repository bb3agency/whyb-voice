/** The ⋯ menu's parts are drawn when somebody reaches for its button, and it answers as it always did. */

import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler, useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Menu, RowMenu } from "@/components/arc/menu";

const chosen = vi.fn();
const items = [
  { id: "off", label: "Archive", disabled: true, hint: "In use" },
  { id: "rename", label: "Rename", onSelect: chosen },
  { id: "copy", label: "Copy", onSelect: chosen },
];
beforeEach(() => chosen.mockReset());
afterEach(() => vi.restoreAllMocks());

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

it("adds nothing to the page for a menu nobody has reached for", () => {
  const listened = vi.spyOn(document, "addEventListener");
  const asked = vi.fn(() => items);
  render(Array.from({ length: 100 }, (_, i) => <RowMenu key={i} label={`Row ${i}`} items={asked} />));
  expect(screen.getAllByRole("button")).toHaveLength(100);
  // Radix's root listens for keys on the document, one listener for each menu it is given.
  expect(listened.mock.calls.filter(([type]) => type === "keydown")).toHaveLength(0);
  expect(asked).not.toHaveBeenCalled();
});

it("opens at a press on the same button, and closes at the next", async () => {
  render(<RowMenu label="Reception" items={() => items} />);
  const button = screen.getByRole("button", { name: "More actions for Reception" });
  expect(button.getAttribute("aria-haspopup")).toBe("menu");
  expect(button.getAttribute("aria-expanded")).toBe("false");
  fireEvent.pointerEnter(button);
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(button);
  const menu = await screen.findByRole("menu", { name: "Actions for Reception" });
  expect(button.isConnected).toBe(true);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(button.getAttribute("aria-controls")).toBe(menu.id);
  expect(button.dataset.state).toBe("open");
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(button);
  await settle();
  expect(screen.queryByRole("menu")).toBeNull();
});

it("opens from the keyboard on the first thing that can be chosen, and gives the focus back", async () => {
  for (const key of ["Enter", " ", "ArrowDown"]) {
    const { unmount } = render(<RowMenu label="Reception" items={items} />);
    const button = screen.getByRole("button");
    act(() => button.focus());
    fireEvent.keyDown(button, { key });
    await screen.findByRole("menu");
    await settle();
    expect(document.activeElement?.textContent).toBe("Rename");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
    unmount();
  }
});

it("puts the keyboard on the first item for a button that had the focus before the page woke up", async () => {
  render(<RowMenu label="Reception" items={items} />);
  const button = screen.getByRole("button");
  fireEvent.keyDown(button, { key: "ArrowDown" });
  await screen.findByRole("menu");
  await settle();
  expect(document.activeElement?.textContent).toBe("Rename");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await settle();
  expect(document.activeElement).toBe(button);
});

it("opens at a click with no press before it, as a screen reader and voice control send", async () => {
  render(<RowMenu label="Reception" items={items} />);
  fireEvent.click(screen.getByRole("button"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Copy" }));
  expect(chosen).toHaveBeenCalledTimes(1);
});

it("keeps the button's own handlers and ref, and a right press opens nothing", () => {
  const own = vi.fn();
  let held: HTMLButtonElement | null = null;
  function Host() {
    const ref = useRef<HTMLButtonElement>(null);
    return (
      <Profiler id="menu" onRender={() => (held = ref.current)}>
        <Menu label="More" items={items} trigger={<button ref={ref} type="button" id="mine" onPointerDown={own}>More</button>} />
      </Profiler>
    );
  }
  render(<Host />);
  const button = screen.getByRole("button");
  fireEvent.pointerDown(button, { button: 2 });
  expect(own).toHaveBeenCalledTimes(1);
  expect(button.id).toBe("mine");
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.pointerDown(button, { button: 0 });
  expect(screen.queryByRole("menu")).not.toBeNull();
  expect(held).toBe(button);
});
