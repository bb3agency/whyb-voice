import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { Accordion } from "@/components/arc/accordion";
import { ExpandableText } from "@/components/arc/expandable-text";
import { JsonViewer } from "@/components/arc/json-viewer";
import { TextShimmer } from "@/components/arc/text-shimmer";
import { ToastProvider } from "@/components/arc/toast";
import { Checklist, type ChecklistItem } from "@/components/console/checklist";
import { EmptyState } from "@/components/console/emptyState";
import { CopyButton } from "@/components/interior/copy-button";
import { ApiProblem } from "@/lib/api/client";

const ITEMS: ChecklistItem[] = [
  { id: "a", label: "Create your agent", state: "done" },
  { id: "b", label: "Add knowledge", state: "todo", link: { href: "/k", label: "Add knowledge" } },
  { id: "c", label: "Go live", state: "todo", link: { href: "/l", label: "Go live" } },
];

describe("Checklist: the borrowed onboarding patterns", () => {
  it("draws one next step and folds what is done", () => {
    const { container } = render(<Checklist label="Setup" items={ITEMS} emphasizeNext foldDone />);
    const next = container.querySelector("[data-next]");
    expect(next?.textContent).toContain("Add knowledge");
    expect(next?.textContent).toContain("Next");
    expect(screen.getByText("1 done").closest("summary")).toBeTruthy();
    expect(screen.getByText("1 of 3 done")).toBeTruthy();
  });

  it("hands focus to the next step when the one being worked on is done", () => {
    const { rerender } = render(<Checklist label="Setup" items={ITEMS} emphasizeNext />);
    (screen.getByRole("link", { name: /Add knowledge/ }) as HTMLElement).focus();
    const after = ITEMS.map((i) => (i.id === "b" ? { ...i, state: "done" as const } : i));
    rerender(<Checklist label="Setup" items={after} emphasizeNext />);
    expect(document.activeElement).toBe(screen.getByRole("link", { name: /Go live/ }));
  });
});

describe("EmptyState variants", () => {
  it("offers to clear filters when the list is only narrowed", () => {
    const onClear = vi.fn();
    render(<EmptyState variant="filtered" message="No leads match." onClear={onClear} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClear).toHaveBeenCalled();
  });

  it("never says 'nothing here' for a read that failed", () => {
    render(
      <EmptyState
        variant="error"
        message="Calls did not load."
        error={new ApiProblem(503, { detail: "WHYB Voice is not answering right now.", retryable: true })}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("not answering");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("offers no action a restricted person would be refused", () => {
    render(<EmptyState variant="restricted" message="Only the owner can see billing." action={<button type="button">Top up</button>} />);
    expect(screen.queryByRole("button", { name: "Top up" })).toBeNull();
  });
});

describe("ExpandableText", () => {
  it("shows a toggle only when the text overflows, and opens it", () => {
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(200);
    const client = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(60);
    onTestFinished(() => {
      scroll.mockRestore();
      client.mockRestore();
    });
    render(<ExpandableText>Long words</ExpandableText>);
    const toggle = screen.getByRole("button", { name: "Show more" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("has no toggle for text that fits", () => {
    render(<ExpandableText>Short</ExpandableText>);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("Accordion", () => {
  it("groups its sections so opening one closes the others", () => {
    const { container } = render(
      <Accordion
        items={[
          { id: "a", title: "One", content: "1" },
          { id: "b", title: "Two", content: "2" },
        ]}
      />,
    );
    const names = [...container.querySelectorAll("details")].map((d) => d.getAttribute("name"));
    expect(names[0]).toBeTruthy();
    expect(new Set(names).size).toBe(1);
  });
});

describe("JsonViewer", () => {
  it("opens the top levels, closes deeper ones, and pages long arrays", () => {
    render(
      <JsonViewer
        label="Response"
        expandDepth={1}
        pageSize={3}
        value={{ status: 502, nested: { deep: { x: 1 } }, list: [1, 2, 3, 4, 5, 6, 7] }}
      />,
    );
    expect(screen.getByText("502")).toBeTruthy();
    const nested = screen.getByRole("button", { name: /^nested/ });
    expect(nested.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(nested);
    expect(nested.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^list/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
    expect(screen.getByRole("button", { name: "Show 1 more" })).toBeTruthy();
  });
});

describe("TextShimmer", () => {
  it("announces a standalone working line", () => {
    render(<TextShimmer>Reading your price list…</TextShimmer>);
    expect(screen.getByRole("status").textContent).toBe("Reading your price list…");
  });
});

describe("CopyButton under the feedback standard", () => {
  it("keeps a failure in the toast stack with the way round it", async () => {
    const write = vi.fn().mockRejectedValue(new Error("denied"));
    const original = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    const exec = vi.fn().mockReturnValue(false);
    const doc = document as unknown as { execCommand: (cmd: string) => boolean };
    const priorExec = doc.execCommand;
    doc.execCommand = exec;
    onTestFinished(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: original });
      doc.execCommand = priorExec;
    });
    render(
      <ToastProvider>
        <CopyButton value="+919876543210" label="Copy phone number" />
      </ToastProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy phone number" }));
    });
    expect(await screen.findByRole("group", { name: "Error: Could not copy" })).toBeTruthy();
  });
});
