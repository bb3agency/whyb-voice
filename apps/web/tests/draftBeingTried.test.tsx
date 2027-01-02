import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ScriptDraftView } from "@/components/scriptDraft/ScriptDraftView";
import { EMPTY_DRAFT_STREAM, type DraftStreamState } from "@/lib/scriptDraft/stream";

const control = { status: "idle" as const, run: vi.fn() };
const state: DraftStreamState = { ...EMPTY_DRAFT_STREAM, phase: "checking", history: [{ phase: "checking", at: 1_000 }] };
const view = (over: Partial<Parameters<typeof ScriptDraftView>[0]>) => (
  <ScriptDraftView state={state} now={5_000} reduced keep={control} discard={control} cancel={control} outcome={null} {...over} />
);

/** The server said a draft was being tried and the page went on reading "Checking" (2 Jan 2027): while
 *  the draft's stream is open this view stands, and it was never told. */
describe("a draft being tried on callers", () => {
  it("says so in place of its last phase, and how long it may take", () => {
    const { rerender } = render(view({ tryingOn: 5 }));
    expect(screen.getByText("Pip is trying it on five callers.")).toBeTruthy();
    expect(screen.getByText("Up to four minutes more")).toBeTruthy();
    expect(screen.queryByText("Checking it against the call rules")).toBeNull();
    rerender(view({ tryingOn: 1 }));
    expect(screen.getByText("Pip is trying it on one caller.")).toBeTruthy();
  });

  it("says only its phase while nobody tries it", () => {
    render(view({ tryingOn: null }));
    expect(screen.getByText("Checking it against the call rules")).toBeTruthy();
    expect(screen.queryByText(/trying it on/)).toBeNull();
  });
});
