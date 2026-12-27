import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StyleEntries, textToTurns, turnsToText } from "@/app/admin/ops/how-agents-speak/StyleEntries";
import { ToastProvider } from "@/components/arc/toast";
import { speakingPath } from "@/lib/api/speaking";
import { SPOKEN_STYLE_PATH, reviewStamp } from "@/lib/api/spokenStyle";

import { TELUGU_STYLE } from "./fixtures/spokenStyle";
import { problem, renderAdminPage } from "./harness";

/**
 * How agents speak, the words (D-744). What the screen must get right, worst failure first:
 *
 * 1. Keep, edit, remove and add send exactly the entry they name, with no confirmation.
 * 2. Every kind of entry is here, and one can be found in a long list.
 */

const EVERY = ["register", "swap", "filler", "number_rule", "punctuation", "example", "opening"] as const;
const LANGUAGE_PATH = `${SPOKEN_STYLE_PATH}/te-IN`;
/** Where a correction goes: the review's own door, which refuses one made over a newer word. */
const REVIEW_PATH = `${speakingPath("te-IN")}/review`;

function routes(extra: Record<string, unknown> = {}) {
  return {
    [LANGUAGE_PATH]: TELUGU_STYLE,
    [`POST ${LANGUAGE_PATH}/entries`]: TELUGU_STYLE,
    [REVIEW_PATH]: { items: [] },
    [`POST ${REVIEW_PATH}`]: { items: [] },
    ...extra,
  };
}

describe("How agents speak, the words", () => {
  it("shows every kind of entry it is given, and only what is left when asked", () => {
    renderAdminPage(<StyleEntries view={TELUGU_STYLE} kinds={EVERY} />, routes());
    expect(screen.getByText("ధన్యవాదాలు → thanks అండి", { exact: false })).toBeTruthy();
    expect(screen.getByText("Formal word, and what people say")).toBeTruthy();
    expect(screen.getByText("Example exchanges")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Keep/ }).length).toBe(4);
    expect(screen.getByText("Removed")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /^Not checked/ }));
    expect(screen.queryByText("Removed")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("adds a word, and finds one in a long list", async () => {
    const swaps = Array.from({ length: 30 }, (_, n) => ({
      ...TELUGU_STYLE.entries[1],
      key: `formal ${n}`,
      value: { formal: `formal ${n}`, spoken: `said ${n}`, in_prompt: false },
    }));
    const page = renderAdminPage(
      <StyleEntries view={{ ...TELUGU_STYLE, entries: swaps }} kinds={["swap"]} />,
      routes(),
    );
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "said 17" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing" } });
    expect(screen.getByText("Nothing matches.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add/ }));
    fireEvent.change(screen.getByLabelText("Formal word"), { target: { value: "purchase" } });
    fireEvent.change(screen.getByLabelText(/^What people say/), { target: { value: "buy" } });
    fireEvent.click(screen.getByLabelText(/^Swap it as the agent speaks/));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(page.calls.some((c) => c.method === "POST")).toBe(true));
    expect(JSON.parse(page.calls.find((c) => c.method === "POST")?.body ?? "{}")).toEqual({
      kind: "swap",
      action: "add",
      key: null,
      value: { formal: "purchase", spoken: "buy", in_prompt: false, in_speech: true },
    });
  });

  it("approves and retires exactly the entry named", async () => {
    const page = renderAdminPage(<StyleEntries view={TELUGU_STYLE} kinds={EVERY} />, routes());
    fireEvent.click(await screen.findByRole("button", { name: /^Keep: సరే అండి/ }));
    await waitFor(() =>
      expect(page.calls.some((c) => c.method === "POST" && c.path.endsWith("/review"))).toBe(true),
    );
    const approve = page.calls.find((c) => c.method === "POST" && c.path.endsWith("/review"));
    expect(JSON.parse(approve?.body ?? "{}")).toEqual({
      kind: "filler",
      action: "keep",
      key: "sare-andi",
      value: null,
      // Nobody has changed it: that is a revision too.
      revision: 0,
    });
    expect(Object.keys(approve?.headers ?? {}).map((h) => h.toLowerCase())).not.toContain("x-confirm-action");
  });

  it("edits a swap's spoken word and keeps its formal word as the key", async () => {
    const page = renderAdminPage(<StyleEntries view={TELUGU_STYLE} kinds={EVERY} />, routes());
    fireEvent.click(await screen.findByRole("button", { name: /^Edit: ధన్యవాదాలు/ }));
    fireEvent.change(screen.getByLabelText(/^What people say/), { target: { value: "thank you అండి" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(page.calls.some((c) => c.method === "POST" && c.path.endsWith("/review"))).toBe(true),
    );
    const edit = page.calls.find((c) => c.method === "POST" && c.path.endsWith("/review"));
    expect(JSON.parse(edit?.body ?? "{}")).toEqual({
      kind: "swap",
      action: "change",
      key: "ధన్యవాదాలు",
      value: { formal: "ధన్యవాదాలు", spoken: "thank you అండి", in_prompt: true, in_speech: false },
      revision: 4,
    });
  });

  it("edits a filler with its slow-reply tick", async () => {
    const page = renderAdminPage(<StyleEntries view={TELUGU_STYLE} kinds={EVERY} />, routes());
    fireEvent.click(await screen.findByRole("button", { name: /^Edit: సరే అండి/ }));
    fireEvent.click(screen.getByLabelText("Say this while a reply is slow"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(page.calls.some((c) => c.method === "POST" && c.path.endsWith("/review"))).toBe(true),
    );
    const edit = page.calls.find((c) => c.method === "POST" && c.path.endsWith("/review"));
    expect(JSON.parse(edit?.body ?? "{}").value).toMatchObject({ text: "సరే అండి", thinking: true });
  });

  it("keeps a refused form open with its words, and says the refusal in that form", async () => {
    renderAdminPage(
      <StyleEntries view={TELUGU_STYLE} kinds={EVERY} />,
      routes({ [`POST ${REVIEW_PATH}`]: problem(422, { detail: "Another word already uses it." }) }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Edit: సరే అండి/ }));
    // A second form open beside it keeps its own words.
    fireEvent.click(screen.getByRole("button", { name: /^Edit: ధన్యవాదాలు/ }));
    fireEvent.change(screen.getByLabelText(/^What people say/), { target: { value: "kept words" } });
    const use = screen.getByLabelText(/^When it is used/);
    fireEvent.change(use, { target: { value: "after a pause" } });
    const form = use.closest("form") as HTMLElement;
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/Another word already uses it/)).toBeTruthy();
    expect(use).toHaveProperty("value", "after a pause");
    expect(screen.getByLabelText(/^What people say/)).toHaveProperty("value", "kept words");
  });

  it("brings a removed entry back through the review's undo", async () => {
    const reviewPath = speakingPath("te-IN") + "/review";
    const page = renderAdminPage(
      <StyleEntries view={TELUGU_STYLE} kinds={EVERY} />,
      routes({ [reviewPath]: { items: [] }, [`POST ${reviewPath}`]: { items: [] } }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Bring back/ }));
    await waitFor(() => expect(page.calls.some((c) => c.method === "POST")).toBe(true));
    expect(JSON.parse(page.calls.find((c) => c.method === "POST")?.body ?? "{}")).toMatchObject({ action: "undo" });
  });

  it("offers Undo when an entry is removed", async () => {
    renderAdminPage(
      <ToastProvider>
        <StyleEntries view={TELUGU_STYLE} kinds={EVERY} />
      </ToastProvider>,
      routes(),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Remove: సరే అండి/ }));
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("round-trips an example's lines", () => {
    const turns = [
      { speaker: "caller" as const, text: "హలో?" },
      { speaker: "agent" as const, text: "హా, చెప్పండి." },
    ];
    expect(textToTurns(turnsToText(turns))).toEqual(turns);
    expect(reviewStamp({ reviewed_by: null, reviewed_on: null })).toBeNull();
  });
});
