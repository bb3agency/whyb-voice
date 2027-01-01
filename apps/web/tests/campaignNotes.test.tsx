import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CampaignNotes, JobNotes, lineNotesTakeEffect, notesTakeEffect } from "@/app/c/[slug]/campaigns/CampaignNotes";

import { FIXTURE_CAMPAIGN_ID, notesFixture } from "./campaignFixtures";
import { problem, renderClientPage } from "./harness";
import { OWNER_ME } from "./fixtures/sharedReads";

/**
 * What it notes (D-1028): the list belongs to the campaign or the line, edited in place;
 * another job's list can be loaded into the editor and is kept only by Save.
 */

const notesPath = `/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/notes`;
const FIELD = {
  key: "visit_day",
  label: "Visit day",
  type: "text" as const,
  reason: "when",
  required: false,
};
const BUDGET = { key: "budget", label: "Budget", type: "text" as const, reason: "to quote", required: false };

function campaignRow(id: string, name: string, status = "draft", archived_at: string | null = null) {
  return { id, name, status, archived_at, classification: "service", contacts: 0, connected: 0, created_at: "2026-11-01T05:00:00Z" };
}

describe("a campaign's What it notes", () => {
  it("says when a saved list reaches its calls, by the campaign's state", () => {
    expect(notesTakeEffect(true, "running")).toBe("From its next call.");
    // Running without its own calling agent yet: its next dial makes one.
    expect(notesTakeEffect(false, "running")).toBe("From its next call.");
    expect(notesTakeEffect(false, "paused")).toBe("From its next call.");
    expect(notesTakeEffect(false, "completed")).toBe("From its next Start.");
    expect(notesTakeEffect(false, "cancelled")).toBe("From its next Start.");
    expect(notesTakeEffect(false, "draft")).toBe("From its first call.");
    expect(notesTakeEffect(false, "scheduled")).toBe("From its first call.");
    expect(lineNotesTakeEffect(true)).toBe("Starts from its next call.");
    expect(lineNotesTakeEffect(false)).toBe("Starts when you put the line live.");
  });

  it("keeps how its own calls can end beside them, and saves that on this campaign (D-1226)", async () => {
    const outcome = { key: "will_pay", label: "Will pay today", meaning: "", counts_when: "", not_when: "", lead_status: "hot" as const };
    const job = {
      kind: "campaign" as const,
      id: FIXTURE_CAMPAIGN_ID,
      name: "Payment reminders",
      agent_id: "a1",
      agent_name: "Asha",
      starting: false,
      draft: "done" as const,
      digest: "o1",
      outcomes: [outcome],
    };
    const path = `/v1/call-outcomes/campaign/${FIXTURE_CAMPAIGN_ID}`;
    const { calls } = await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, {
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [],
      [notesPath]: notesFixture({ fields: [FIELD], digest: "own" }),
      "/v1/call-outcomes": { max_outcomes: 8, jobs: [{ ...job, id: "other", name: "Diwali offer", outcomes: [] }, job] },
      [`PUT ${path}`]: { ...job, digest: "o2", outcomes: [{ ...outcome, label: "Pays today" }] },
    });
    const row = await screen.findByRole("button", { name: "Endings" });
    expect((await screen.findAllByText("Will pay today")).length).toBeGreaterThan(0);
    if (row.getAttribute("aria-expanded") === "false") fireEvent.click(row);
    fireEvent.click(screen.getByRole("button", { name: "Change Will pay today" }));
    fireEvent.change(await screen.findByDisplayValue("Will pay today"), { target: { value: "Pays today" } });
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.path === path)).toBe(true), { timeout: 4000 });
    expect(JSON.parse(calls.find((call) => call.method === "PUT")?.body ?? "{}")).toMatchObject({
      outcomes: [{ key: "will_pay", label: "Pays today" }],
      expected_digest: "o1",
    });
  });

  it("says why a save was refused", async () => {
    await renderClientPage(
      <CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} status="running" canWrite />,
      {
        "/v1/me": OWNER_ME,
        "/v1/campaigns": [],
        [notesPath]: notesFixture({ fields: [FIELD], digest: "own" }),
        [`PUT ${notesPath}`]: problem(422, {
          type: "https://whybvoice.com/problems/engine_unavailable",
          title: "Saved, but not on its calls yet",
          status: 422,
          detail: "The calling platform did not answer.",
        }),
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add a detail" }));
    fireEvent.change(screen.getAllByLabelText(/^Name/).at(-1)!, { target: { value: "Budget" } });
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    expect(await screen.findByText("The calling platform did not answer.")).toBeTruthy();
    // Beside the Save that was pressed, below the list, not above it out of view.
    expect(save.parentElement?.textContent).toContain("The calling platform did not answer.");
  });

  it("saves a new detail whose name meets a key already in use, and stops a name twice", async () => {
    // Renamed since: the stored key is still `budget`, which the owner never sees.
    const renamed = { ...BUDGET, label: "Price range" };
    const { calls } = await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, {
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [],
      [notesPath]: notesFixture({ fields: [renamed], digest: "own" }),
      [`PUT ${notesPath}`]: notesFixture({ fields: [renamed, BUDGET], digest: "saved" }),
    });
    const add = async (name: string) => {
      fireEvent.click(await screen.findByRole("button", { name: "Add a detail" }));
      fireEvent.change(screen.getAllByLabelText(/^Name/).at(-1)!, { target: { value: name } });
    };
    await add("Budget");
    // `language` is a detail every lead carries; a field sent under that key is dropped.
    await add("Language");
    await add("price range");
    // Said once Save is pressed, not while the row is being filled in.
    expect(screen.queryByText("“price range” is on the list twice.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("“price range” is on the list twice.")).toBeTruthy();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete price range" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = JSON.parse(calls.find((c) => c.method === "PUT")!.body ?? "{}");
    expect(put.fields.map((f: { key: string }) => f.key)).toEqual(["budget", "budget_2", "language_2"]);
  });

  it("keeps a choice that holds a comma whole", async () => {
    const choices = (key: string, label: string, enum_values: string[]) => ({ ...BUDGET, key, label, type: "enum" as const, enum_values });
    const fields = [
      choices("range", "Range", ["Under ₹50,000", "₹50,000 to 1 lakh"]),
      choices("only", "Only", ["₹5,000"]),
    ];
    const { calls } = await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, {
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [],
      [notesPath]: notesFixture({ fields, digest: "own" }),
      [`PUT ${notesPath}`]: notesFixture({ fields, digest: "saved" }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add a detail" }));
    fireEvent.change(screen.getAllByLabelText(/^Name/).at(-1)!, { target: { value: "Colour" } });
    fireEvent.change(screen.getAllByLabelText(/^Type/).at(-1)!, { target: { value: "enum" } });
    fireEvent.change(screen.getByLabelText(/^Options/), { target: { value: "Red, Blue" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = JSON.parse(calls.find((c) => c.method === "PUT")!.body ?? "{}");
    expect(put.fields.map((f: { enum_values: string[] }) => f.enum_values)).toEqual([
      ["Under ₹50,000", "₹50,000 to 1 lakh"],
      ["₹5,000"],
      ["Red", "Blue"],
    ]);
  });

  it("links to the job's own alerts where its page is not the one on screen", async () => {
    await renderClientPage(<JobNotes bare kind="campaign" jobId={FIXTURE_CAMPAIGN_ID} canWrite takeEffect={(now) => notesTakeEffect(now, "draft")} />, {
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [],
      [notesPath]: notesFixture({ fields: [FIELD] }),
    });
    const link = await screen.findByRole("link", { name: "Set alerts" });
    expect(link.getAttribute("href")).toBe(`/c/acme/campaigns/${FIXTURE_CAMPAIGN_ID}#campaign-alerts`);
    // A thumb can hit it: a text action grows to 44 px on touch.
    expect(link.className).toContain("touch:min-h-11");
  });

  it("shows a detail as a card with its answers, and Save only once something changed", async () => {
    const days = { ...FIELD, label: "Preferred day", type: "enum" as const, enum_values: ["Monday", "Tuesday"], required: true };
    await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, {
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [],
      [notesPath]: notesFixture({ fields: [days] }),
    });
    const change = await screen.findByRole("button", { name: "Change Preferred day" });
    const answers = within(screen.getByRole("list", { name: "Answers for Preferred day" })).getAllByRole("listitem");
    expect(answers.map((answer) => answer.textContent)).toEqual(["Monday", "Tuesday"]);
    expect(change.closest("li")?.textContent).toContain("Always asks");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(change);
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Best day" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("button", { name: "Change Preferred day" })).toBeTruthy();
  });

  it("says in words what an answer is where there is no list, and asks only what must be asked", async () => {
    const fields = [
      { ...FIELD, key: "n", label: "Acres", type: "number" as const },
      { ...FIELD, key: "b", label: "Has a car", type: "bool" as const },
      { ...FIELD, key: "t", label: "Village" },
    ];
    await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, {
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [],
      [notesPath]: notesFixture({ fields }),
    });
    const text = async (name: string) => (await screen.findByRole("region", { name })).textContent;
    expect(await text("Acres")).toContain("A number");
    expect(await text("Has a car")).toContain("Yes or no");
    expect(await text("Village")).toContain("In their words");
    expect(screen.queryByText("Always asks")).toBeNull();
  });

  it("stands suggestions over the list while there are some, and one line under it when there are none", async () => {
    const suggestion = {
      id: "s1", callers: 6, field_key: "visit_day", field_label: "Visit day", field_type: "enum", kind: "add_choices",
      reason: "Callers asked.", source: "calls", values: ["Sunday"],
    };
    const given = (suggestions: unknown[]) => ({
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [],
      [notesPath]: notesFixture({ fields: [FIELD] }),
      [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/lead-suggestions`]: { state: "done", suggestions, checked_at: "2026-12-02T07:46:00Z" },
    });
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const some = await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, given([suggestion]));
    const accept = await screen.findByRole("button", { name: "Accept: Add to Visit day" });
    expect(after(accept, screen.getByRole("list", { name: "Details its calls note" }))).toBe(true);
    some.unmount();
    await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, given([]));
    const line = await screen.findByText(/^Nothing to change, checked/);
    expect(after(screen.getByRole("list", { name: "Details its calls note" }), line)).toBe(true);
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    expect(screen.queryByText("Suggestions")).toBeNull();
  });

  it("imports another active campaign's list as an unsaved change, saved only by Save", async () => {
    const { calls } = await renderClientPage(
      <CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} status="draft" canWrite />,
      {
        "/v1/me": OWNER_ME,
        "/v1/campaigns": [
          campaignRow(FIXTURE_CAMPAIGN_ID, "This one"),
          campaignRow("camp-2", "Diwali offer", "running"),
          campaignRow("camp-3", "Old list", "completed", "2026-10-01T05:00:00Z"),
        ],
        [notesPath]: notesFixture({ fields: [FIELD], digest: "own" }),
        "/v1/campaigns/camp-2/notes": notesFixture({ fields: [BUDGET], digest: "other" }),
        [`PUT ${notesPath}`]: notesFixture({ fields: [BUDGET], digest: "saved" }),
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Import from another campaign/ }));
    await screen.findByRole("menuitem", { name: /Diwali offer/ });
    const items = screen.getAllByRole("menuitem");
    // Only the account's other campaigns that are not archived.
    expect(items.map((item) => item.textContent)).toEqual([expect.stringContaining("Diwali offer")]);
    fireEvent.click(items[0]);
    expect(await screen.findByText("Loaded from Diwali offer. Save to keep it.")).toBeTruthy();
    expect(screen.getByText("Budget")).toBeTruthy();
    expect(screen.queryByText("Visit day")).toBeNull();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.path === notesPath)).toBe(true));
    const put = calls.find((c) => c.method === "PUT" && c.path === notesPath)!;
    expect(JSON.parse(put.body ?? "{}")).toMatchObject({ expected_digest: "own", fields: [{ key: "budget" }] });
  });

  it("says so when there is no other active campaign to import from", async () => {
    await renderClientPage(<CampaignNotes slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, {
      "/v1/me": OWNER_ME,
      "/v1/campaigns": [campaignRow(FIXTURE_CAMPAIGN_ID, "This one")],
      [notesPath]: notesFixture({ fields: [FIELD] }),
    });
    fireEvent.click(await screen.findByRole("button", { name: /Import from another campaign/ }));
    const item = await screen.findByRole("menuitem", { name: "No other active campaigns" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("an inbound line's What it notes", () => {
  const linePath = "/v1/inbound-lines/line-1/notes";
  const lines = {
    lines: [
      { id: "line-1", name: "Front desk", live: true },
      { id: "line-2", name: "After hours", live: false },
    ],
  };

  it("renders the line's list and saves it whole, with the digest it read", async () => {
    const { calls } = await renderClientPage(
      <JobNotes kind="line" jobId="line-1" canWrite takeEffect={lineNotesTakeEffect} />,
      {
        "/v1/me": OWNER_ME,
        "/v1/inbound-lines": lines,
        [linePath]: notesFixture({ fields: [FIELD], digest: "line-own", applied_now: true }),
        [`PUT ${linePath}`]: notesFixture({ fields: [FIELD, BUDGET], digest: "line-saved", applied_now: true }),
      },
    );
    expect(await screen.findByText("Visit day")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a detail" }));
    // Said beside Save, which shows once there is something to save.
    expect(screen.getByText("Starts from its next call. What is already written down stays.")).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText(/^Name/).at(-1)!, { target: { value: "Budget" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.path === linePath)).toBe(true));
    const put = calls.find((c) => c.method === "PUT" && c.path === linePath)!;
    const body = JSON.parse(put.body ?? "{}");
    expect(body.expected_digest).toBe("line-own");
    expect(body.fields.map((f: { label: string }) => f.label)).toEqual(["Visit day", "Budget"]);
  });

  it("imports another line's list, never its own", async () => {
    await renderClientPage(
      <JobNotes kind="line" jobId="line-1" canWrite takeEffect={lineNotesTakeEffect} />,
      {
        "/v1/me": OWNER_ME,
        "/v1/inbound-lines": lines,
        [linePath]: notesFixture({ fields: [FIELD], digest: "line-own" }),
        "/v1/inbound-lines/line-2/notes": notesFixture({ fields: [BUDGET], digest: "line-2" }),
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Import from another line/ }));
    await screen.findByRole("menuitem", { name: /After hours/ });
    const items = screen.getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([expect.stringContaining("After hours")]);
    fireEvent.click(items[0]);
    expect(await screen.findByText("Loaded from After hours. Save to keep it.")).toBeTruthy();
  });

  it("says so when the other line notes the same, where the press seemed to do nothing", async () => {
    await renderClientPage(<JobNotes kind="line" jobId="line-1" canWrite takeEffect={lineNotesTakeEffect} />, {
      "/v1/me": OWNER_ME,
      "/v1/inbound-lines": lines,
      [linePath]: notesFixture({ fields: [], digest: "line-own" }),
      "/v1/inbound-lines/line-2/notes": notesFixture({ fields: [], digest: "line-2" }),
    });
    fireEvent.click(await screen.findByRole("button", { name: /Import from another line/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /After hours/ }));
    expect(await screen.findByText("After hours notes the same details.")).toBeTruthy();
    expect(screen.queryByText(/^Loaded from/)).toBeNull();
  });
});
