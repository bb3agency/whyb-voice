import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FoldGroup, FoldSection, openFold, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { RowCards } from "@/components/callSentence";
import { PLACES } from "@/lib/places";

vi.mock("next/navigation", () => ({ usePathname: () => "/c/acme/campaigns/one" }));

/** A campaign's sections in the console's look (D-1199): what the change of look had to keep. */
const head = (name: string) => screen.getByRole("button", { name }).closest("[data-place]")!;
const body = (name: string) => document.getElementById(screen.getByRole("button", { name }).getAttribute("aria-controls")!)!;

describe("a campaign's section", () => {
  beforeEach(() => window.localStorage.clear());

  it("wears its colour on its head, and no stripe down its side", () => {
    const { container } = render(<FoldSection title="Script" tone="script">x</FoldSection>);
    expect(PLACES).toContain(head("Script").getAttribute("data-place"));
    expect(container.querySelector("section")!.className).not.toMatch(/border-l-/);
  });

  it("gives the sections that stand together on one tab different colours", () => {
    const tabs: FoldTone[][] = [
      ["task", "materials", "script", "agent", "details", "test"],
      ["add", "people"],
      ["settings", "generate"],
      ["compliance", "materials"],
      ["progress", "results", "details"],
    ];
    for (const tab of tabs) {
      const { unmount } = render(<>{tab.map((tone) => <FoldSection key={tone} title={tone} tone={tone}>x</FoldSection>)}</>);
      const colours = tab.map((tone) => head(tone).getAttribute("data-place"));
      expect(new Set(colours).size, tab.join(", ")).toBe(tab.length);
      unmount();
    }
  });

  it("folds, keeps what was typed, and remembers being folded", () => {
    const section = <FoldSection title="Script" tone="script"><input aria-label="Opening" /></FoldSection>;
    const { unmount } = render(section);
    fireEvent.change(screen.getByLabelText("Opening"), { target: { value: "Namaste" } });
    fireEvent.click(screen.getByRole("button", { name: "Script" }));
    expect(body("Script").hidden).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Script" }));
    expect((screen.getByLabelText("Opening") as HTMLInputElement).value).toBe("Namaste");
    fireEvent.click(screen.getByRole("button", { name: "Script" }));
    unmount();
    render(section);
    expect(body("Script").hidden).toBe(true);
  });

  it("answers Collapse all and Expand all, pressed twice over a section changed by hand", () => {
    render(
      <FoldGroup>
        <FoldSection title="Script" tone="script">a</FoldSection>
        <FoldSection title="Agent" tone="agent">b</FoldSection>
      </FoldGroup>,
    );
    const shut = () => ["Script", "Agent"].map((name) => body(name).hidden);
    act(() => screen.getByRole("button", { name: "Collapse all" }).click());
    expect(shut()).toEqual([true, true]);
    fireEvent.click(screen.getByRole("button", { name: "Script" }));
    act(() => screen.getByRole("button", { name: "Collapse all" }).click());
    expect(shut()).toEqual([true, true]);
    act(() => screen.getByRole("button", { name: "Expand all" }).click());
    expect(shut()).toEqual([false, false]);
  });
});

describe("a campaign's sections as rows (D-1202)", () => {
  beforeEach(() => window.localStorage.clear());
  const rows = (
    <FoldGroup rows>
      <FoldSection id="script" title="Script" tone="script" value="Telugu, 3 steps" hint="What it says." done><input aria-label="Opening" /></FoldSection>
      <FoldSection id="agent" title="Agent" tone="agent" value="Ravi">b</FoldSection>
    </FoldGroup>
  );

  it("start folded, say what they hold, and keep their colour", () => {
    render(rows);
    expect([body("Script").hidden, body("Agent").hidden]).toEqual([true, true]);
    expect(head("Script").textContent).toContain("Telugu, 3 steps");
    expect(head("Script").getAttribute("data-place")).toBe("evening");
    expect(screen.getByRole("img", { name: "Done" })).toBeTruthy();
    // What it is for waits until the row is open.
    expect(screen.queryByRole("button", { name: "About script" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Script" }));
    expect(screen.getByRole("button", { name: "About script" })).toBeTruthy();
  });

  it("open and close together with one button, which says what it will do", () => {
    render(rows);
    act(() => screen.getByRole("button", { name: "Open all" }).click());
    expect([body("Script").hidden, body("Agent").hidden]).toEqual([false, false]);
    act(() => screen.getByRole("button", { name: "Close all" }).click());
    expect([body("Script").hidden, body("Agent").hidden]).toEqual([true, true]);
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    expect(screen.getByRole("button", { name: "Open all" })).toBeTruthy();
  });

  it("open for whatever is about to be shown inside them", () => {
    render(rows);
    act(() => openFold("agent"));
    expect([body("Script").hidden, body("Agent").hidden]).toEqual([true, false]);
  });

  it("hand their round corners on to cards that fill them to the edge", () => {
    const { container } = render(
      <FoldGroup rows>
        <FoldSection title="Script" tone="script">
          <RowCards>x</RowCards>
        </FoldSection>
      </FoldGroup>,
    );
    // Every box between the card's edge and the page's colour in it passes the radius on.
    let at = screen.getByText("x").closest<HTMLElement>(".bg-app")!;
    for (; !at.matches("[data-fold-row]"); at = at.parentElement!) expect(at.className).toContain("rounded-b-[inherit]");
    expect(container.contains(at)).toBe(true);
  });

  it("let a state drop under the name on a phone, never cut inside a word", () => {
    render(
      <FoldGroup rows>
        <FoldSection title="Script" tone="script" aside="15 questions">x</FoldSection>
        <FoldSection title="Agent" tone="agent" value="Anjali">x</FoldSection>
      </FoldGroup>,
    );
    const state = screen.getByText("15 questions");
    // jsdom draws nothing, so this pins what makes it so: the name and its state share a line that
    // wraps, apart from the arrow, and the state gives up no width of its own to stay on it.
    expect(state.parentElement?.className).toContain("max-sm:flex-wrap");
    expect(state.parentElement?.contains(screen.getByRole("button", { name: "Script" }))).toBe(true);
    expect(state.parentElement?.querySelector(".lucide-chevron-down")).toBeNull();
    expect(state.className).not.toContain("max-sm:min-w-0");
    expect(state.className).not.toContain("overflow-wrap:anywhere");
    expect(screen.getByText("Anjali").parentElement?.className).not.toContain("flex-wrap");
  });

  it("offer no Open all over a single row", () => {
    render(<FoldGroup rows><FoldSection title="Calls" tone="people" defaultOpen>x</FoldSection></FoldGroup>);
    expect(body("Calls").hidden).toBe(false);
    expect(screen.queryByRole("button", { name: /all$/ })).toBeNull();
  });
});
