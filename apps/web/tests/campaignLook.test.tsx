import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FoldGroup, FoldSection, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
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
