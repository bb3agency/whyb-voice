import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import { ListeningSection, entryName } from "@/app/admin/ops/how-agents-speak/ListeningSection";
import { choicesIn, whatItHolds } from "@/app/admin/ops/how-agents-speak/listenWords";
import { CALL_WORDS_PATH, GROUP_LABELS, textToValue, valueToText } from "@/lib/api/callWords";

import { CALL_WORDS, PRICING_DETAIL } from "./fixtures/callWords";
import { renderAdminPage } from "./harness";

/**
 * How agents speak, Advanced (G-C2). What the screen must get right, worst failure first:
 *
 * 1. A save sends the whole list in its shipped shape with the server's own confirmation.
 * 2. "Use the shipped words" sends null, and only an edited list offers it.
 * 3. The lists waiting for the founder's words are what the screen opens on.
 */

const SUPERADMIN: AdminMe = {
  user_id: "0192f0aa-7777-7000-8000-0000000000e1",
  realm: "admin",
  role: "superadmin",
  permissions: ["ops:manage", "admin:tenants"],
};

const PRICING = `${CALL_WORDS_PATH}/detection.topic.pricing`;
const STALLS = `${CALL_WORDS_PATH}/detection.stalls`;

function routes(extra: Record<string, unknown> = {}) {
  return {
    [ADMIN_ME_PATH]: SUPERADMIN,
    [CALL_WORDS_PATH]: CALL_WORDS,
    [PRICING]: PRICING_DETAIL,
    [STALLS]: { ...CALL_WORDS.entries[0], history: [] },
    [`${CALL_WORDS_PATH}/optout.not_now`]: { ...CALL_WORDS.entries[2], history: [] },
    [`PUT ${PRICING}`]: PRICING_DETAIL,
    [`PUT ${STALLS}`]: { ...CALL_WORDS.entries[0], history: [] },
    ...extra,
  };
}

function confirmHeader(call: { headers?: Record<string, string> } | undefined): string | undefined {
  return Object.entries(call?.headers ?? {}).find(([name]) => name.toLowerCase() === "x-confirm-action")?.[1];
}

const show = (name: string | RegExp) => fireEvent.click(screen.getByRole("radio", { name }));

describe("How agents speak, Advanced", () => {
  it("opens on the lists that need the founder's words, grouped by what reads them", async () => {
    renderAdminPage(<ListeningSection enabled />, routes());
    expect(await screen.findByText("1 list needs your words")).toBeTruthy();
    expect(screen.getByText("Questions to answer")).toBeTruthy();
    expect(screen.getByText("Stalls")).toBeTruthy();
    // Not waiting for words, so hidden until "All lists".
    expect(screen.queryByText("Not now")).toBeNull();
    show(/^All/);
    expect(screen.getByText("Not now")).toBeTruthy();
    expect(screen.getByText("Do not call me again")).toBeTruthy();
  });

  it("keeps a list being written while another is looked for", async () => {
    renderAdminPage(<ListeningSection enabled />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Edit: Stalls" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Words/ }), { target: { value: "half a wo" } });
    fireEvent.change(screen.getByLabelText("Find a list"), { target: { value: "not now" } });
    expect(screen.getByRole("textbox", { name: /^Words/ })).toHaveProperty("value", "half a wo");
  });

  it("stops asking for words on a list the founder has already written", async () => {
    // `asked_for` is the shipped file's request, which a save never changes. The pricing
    // list was edited, so it is not waiting: no pill, not in the count, not in the default
    // view, and its request is still readable as what was asked.
    renderAdminPage(<ListeningSection enabled />, routes());
    await screen.findByText("1 list needs your words");
    expect(screen.queryByText("Topic pricing")).toBeNull();
    show("Edited");
    expect(screen.getByText("Topic pricing")).toBeTruthy();
    // The switch above names the choice in the same words, so only the row is looked in.
    expect(within(screen.getByText("Topic pricing").closest("li") as HTMLElement).queryByText("Needs your words")).toBeNull();
    expect(screen.getByText(/Each topic's trigger words/)).toBeTruthy();
  });

  it("saves a list as one word per line with the server's confirmation string", async () => {
    const page = renderAdminPage(<ListeningSection enabled />, routes());
    await screen.findByText("1 list needs your words");
    show(/^All/);
    fireEvent.click(screen.getByRole("button", { name: "Edit: Topic pricing" }));
    fireEvent.change(screen.getByLabelText(/^Words/), { target: { value: "price\ncost\n\nrate\n\n" } });
    fireEvent.change(screen.getByLabelText(/^Why/), { target: { value: " asked often " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(page.calls.some((c) => c.method === "PUT")).toBe(true));
    const put = page.calls.find((c) => c.method === "PUT");
    expect(put?.path).toBe(PRICING);
    // A blank line inside keeps its place; the ones at the end are dropped.
    expect(JSON.parse(put?.body ?? "{}")).toEqual({ value: ["price", "cost", "", "rate"], note: "asked often" });
    expect(confirmHeader(put)).toBe("change_call_words:detection.topic.pricing");
  });

  it("puts the shipped words back with null, offered only on an edited list", async () => {
    const page = renderAdminPage(<ListeningSection enabled />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Edit: Stalls" }));
    expect(screen.queryByRole("button", { name: "Use the shipped words" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    show(/^All/);
    fireEvent.click(screen.getByRole("button", { name: "Edit: Topic pricing" }));
    expect(await screen.findByText(/rate is asked often/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use the shipped words" }));
    await waitFor(() => expect(page.calls.some((c) => c.method === "PUT")).toBe(true));
    const put = page.calls.find((c) => c.method === "PUT");
    expect(JSON.parse(put?.body ?? "{}")).toEqual({ value: null, note: null });
  });

  it("refuses to send a table that is not JSON, and says why", async () => {
    const page = renderAdminPage(<ListeningSection enabled />, routes());
    await screen.findByText("1 list needs your words");
    show(/^All/);
    fireEvent.click(screen.getByRole("button", { name: "Edit: Not now" }));
    fireEvent.click(screen.getByRole("button", { name: /^Edit it as one text/ }));
    fireEvent.change(screen.getByLabelText(/^Words/), { target: { value: "{ te: " } });
    expect(screen.getByText(/not valid JSON/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(page.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("edits a table one box at a time and sends it back in its shipped shape", async () => {
    const page = renderAdminPage(
      <ListeningSection enabled />,
      routes({ [`PUT ${CALL_WORDS_PATH}/optout.not_now`]: { ...CALL_WORDS.entries[2], history: [] } }),
    );
    await screen.findByText("1 list needs your words");
    show(/^All/);
    fireEvent.click(screen.getByRole("button", { name: "Edit: Not now" }));
    fireEvent.change(screen.getByLabelText("Telugu, native"), { target: { value: "right now" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(page.calls.some((c) => c.method === "PUT")).toBe(true));
    expect(JSON.parse(page.calls.find((c) => c.method === "PUT")?.body ?? "{}").value).toEqual({
      te: { latin: "ippudu", native: "right now" },
    });
  });

  it("says what a list holds without showing the code of a pattern", () => {
    expect(choicesIn("a|b(c|d)|[|]")).toBe(3);
    expect(choicesIn(String.raw`a\|b`)).toBe(1);
    expect(whatItHolds({ shape: "pattern", value: "(?:a|b)|c" })).toBe("A pattern with 2 choices");
    expect(whatItHolds({ shape: "list", value: ["price", "cost"] })).toBe("price, cost");
    expect(whatItHolds({ shape: "table", value: { te: ["x"], hi: ["y"] } })).toBe("A table: Telugu, Hindi");
  });

  it("names every group of the shipped lists", () => {
    const shipped = JSON.parse(
      readFileSync(resolve(process.cwd(), "../../packages/shared/src/whyb_shared/call_words.json"), "utf8"),
    ) as { entries: Record<string, unknown> };
    const groups = new Set(Object.keys(shipped.entries).map((key) => key.split(".")[0]));
    expect([...groups].filter((group) => !Object.hasOwn(GROUP_LABELS, group))).toEqual([]);
  });

  it("round-trips each shape through the editor's text box", () => {
    expect(entryName("turn_checks._TE_WH_STEMS")).toBe("Te wh stems");
    expect(textToValue("pattern", " a|b ")).toEqual({ ok: true, value: "a|b" });
    const table = { te: { latin: "x", native: "y" } };
    expect(textToValue("table", valueToText("table", table))).toEqual({ ok: true, value: table });
    expect(textToValue("table", "[]").ok).toBe(false);
  });
});
