import { FoldGroup } from "@/app/c/[slug]/campaigns/FoldSection";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CampaignWorkspace, scriptAsk } from "@/app/c/[slug]/campaigns/CampaignWorkspace";
import { INSTRUCTION_MAX, type CampaignProposal } from "@/lib/api/campaignWorkspace";
import { formatCount } from "@/components/ui";
import { EMPTY_SCRIPT, type CallScript } from "@/lib/api/script";

import {
  FIXTURE_AGENT_ID,
  FIXTURE_CAMPAIGN_ID,
  scriptVersionsFixture,
  settingsFixture,
  workspaceFixture,
  openRows,
} from "./campaignFixtures";
import { noReply, problem, renderClientPage, type ApiCall, type Routes } from "./harness";

/**
 * Pip's campaign script from Generate to a kept script (D-1004): the owner's tone and note go
 * with Generate, a campaign with no sources says so with a button to pick them, a used-up
 * allowance points to the page that changes it, each part Pip wrote has its reason behind
 * "Why?", and a part of a kept script is rewritten with the owner's own instruction.
 */

const base = `/v1/campaigns/${FIXTURE_CAMPAIGN_ID}`;
const SOURCE_ID = "0192f0aa-5555-7000-8000-000000000001";

const SCRIPT: CallScript = {
  ...EMPTY_SCRIPT,
  schema_version: 2,
  opening_line: "Hello {{lead_name}}, this is Sunrise Homes about your plot enquiry. Can you talk now?",
};

function ready(over: Partial<CampaignProposal> = {}): CampaignProposal {
  return {
    id: "0192f0aa-6666-7000-8000-000000000001",
    status: "ready",
    requested_at: "2026-11-16T04:00:00Z",
    base_script: null,
    script: SCRIPT,
    note: null,
    disclosure: null,
    left_out: [],
    reason: null,
    fixes: null,
    why: { opening_line: "Says who calls and why, then asks to talk, as your main task asks." },
    ...over,
  };
}

const routes = (extra: Routes = {}): Routes => ({
  [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID] }),
  [`${base}/settings`]: settingsFixture(),
  [`${base}/script/versions`]: scriptVersionsFixture(),
  [`${base}/script/checks`]: { findings: [], blocks_live: false },
  "/v1/kb/notes": { notes: [] },
  "/v1/kb/uploads": [],
  // The call flow's voice bar lists the account's agents.
  "/v1/agents": [],
  // Who may hear a line in the agent's voice: not what these tests are about.
  "/v1/me": noReply(),
  ...extra,
});

const render = async (extra: Routes = {}) => {
  const rendered = await renderClientPage(
    <FoldGroup rows>
      <CampaignWorkspace campaignId={FIXTURE_CAMPAIGN_ID} canWrite />
    </FoldGroup>,
    routes(extra),
  );
  await openRows();
  return rendered;
};

const posted = (calls: ApiCall[]) =>
  calls.filter((c) => c.method === "POST" && c.path === `${base}/script/proposal`).map((c) => JSON.parse(c.body ?? "null") as unknown);

describe("Pip writing a campaign's script", () => {
  it("builds the request from the owner's choices, and nothing when they made none", () => {
    expect(scriptAsk({ tone: "", note: "  " })).toBeUndefined();
    expect(scriptAsk({ tone: "warm", note: " Keep it short. " })).toEqual({ tone: "warm", instruction: "Keep it short." });
  });

  it("puts the keyboard on Edit once the purpose is saved", async () => {
    await render({
      [`${base}/workspace`]: workspaceFixture({ main_task: "" }),
      [`PUT ${base}/main-task`]: workspaceFixture({ main_task: "Remind people of their visit." }),
    });
    const box = await screen.findByRole("textbox", { name: "Goal" });
    fireEvent.change(box, { target: { value: "Remind people of their visit." } });
    fireEvent.click(within(box.closest("section")!).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Edit"));
  });

  it("stands a failed try straight under the button that asked, with one Try again", async () => {
    await render({
      [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID], proposal: ready({ status: "failed", script: null, reason: "crashed" }) }),
    });
    const notice = await screen.findByRole("alert");
    expect(notice.previousElementSibling?.textContent).toContain("Let Pip write it");
    expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keeps the script open to editing while a failed try stands, and through Dismiss", async () => {
    const failed = ready({ status: "failed", script: null, reason: "crashed" });
    const kept = { source_ids: [SOURCE_ID], script: SCRIPT };
    let dismissed = false;
    const rendered = await render({
      [`${base}/workspace`]: () => workspaceFixture({ ...kept, proposal: dismissed ? null : failed }),
      [`PUT ${base}/script`]: workspaceFixture(kept),
      [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
      [`DELETE ${base}/script/proposal/${failed.id}`]: () => {
        dismissed = true;
        return new Response(null, { status: 204 });
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit script" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Its role/ }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Its role" }), { target: { value: "A calm helper." } });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("Pip stopped before it finished")).toBeNull());
    // What was being typed is still there, and is saved as an edit, never as the failed draft.
    expect((screen.getByRole("textbox", { name: "Its role" }) as HTMLTextAreaElement).value).toBe("A calm helper.");
    fireEvent.click(screen.getByRole("button", { name: "Save Its role" }));
    await waitFor(() => expect(rendered.calls.some((c) => c.method === "PUT")).toBe(true));
    const sent = JSON.parse(rendered.calls.find((c) => c.method === "PUT")?.body ?? "{}");
    expect(sent.proposal_id ?? null).toBeNull();
  });

  it("offers to write again once there is a script, as an Inbound line does", async () => {
    await render({
      [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID], script: SCRIPT }),
      [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
    });
    expect(await screen.findByRole("button", { name: "Write it again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Let Pip write it" })).toBeNull();
  });

  it("sends the tone and the note with Generate", async () => {
    const rendered = await render({ [`POST ${base}/script/proposal`]: ready({ status: "drafting", script: null }) });
    const tone = await screen.findByLabelText("Tone");
    // One box to a row on a phone: side by side each cut its own words.
    const room = tone.closest("label")?.parentElement;
    expect(room?.className).toContain("min-[28rem]:grid-cols-2");
    expect(room?.className).not.toMatch(/(^| )grid-cols-2/);
    fireEvent.change(tone, { target: { value: "respectful" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a note for Pip" }));
    fireEvent.change(screen.getByLabelText("Note for Pip"), { target: { value: "Say the price only when asked." } });
    fireEvent.click(screen.getByRole("button", { name: "Let Pip write it" }));
    await waitFor(() =>
      expect(posted(rendered.calls)).toEqual([{ tone: "respectful", instruction: "Say the price only when asked." }]),
    );
  });

  it("takes a long note in a box that grows, counts what is left, and sends it whole", async () => {
    const rendered = await render({ [`POST ${base}/script/proposal`]: ready({ status: "drafting", script: null }) });
    fireEvent.click(await screen.findByRole("button", { name: "Add a note for Pip" }));
    const box = screen.getByLabelText("Note for Pip");
    expect(box.tagName).toBe("TEXTAREA");
    expect(box.getAttribute("maxLength")).toBe(String(INSTRUCTION_MAX));
    const note = "The agent is Priya from Sunrise Homes. Keep the words EMI and loan in English. ".repeat(11).trim();
    expect(note.length).toBeGreaterThan(800);
    fireEvent.change(box, { target: { value: note } });
    expect(screen.getByText(`${formatCount(INSTRUCTION_MAX - note.length)} characters left`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Let Pip write it" }));
    await waitFor(() => expect(posted(rendered.calls)).toEqual([{ instruction: note }]));
  });

  it("keeps Generate open when the sources list did not load", async () => {
    const down = problem(503, { title: "This did not load", status: 503, retryable: true });
    const rendered = await render({
      "/v1/kb/notes": down,
      "/v1/kb/uploads": down,
      [`POST ${base}/script/proposal`]: ready({ status: "drafting", script: null }),
    });
    const generate = await screen.findByRole("button", { name: "Let Pip write it" });
    await waitFor(() => expect(rendered.calls.some((c) => c.path === "/v1/kb/notes")).toBe(true));
    expect(generate.hasAttribute("disabled")).toBe(false);
    fireEvent.click(generate);
    await waitFor(() => expect(posted(rendered.calls)).toHaveLength(1));
  });

  it("says when no sources are picked, with a button to pick them", async () => {
    await render({ [`${base}/workspace`]: workspaceFixture() });
    expect(await screen.findByText("None picked. Pip uses everything your agents know.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick files and notes" })).toBeTruthy();
  });

  it("points a used-up allowance to the AI usage page", async () => {
    await render({
      [`POST ${base}/script/proposal`]: problem(402, {
        type: "https://whybvoice.com/problems/ai_quota_exceeded",
        title: "AI allowance used up",
        status: 402,
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Let Pip write it" }));
    expect(await screen.findByText("This month's AI help is used up")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See AI usage" })).toBeTruthy();
  });

  it("shows Pip's reason for a part behind Why?", async () => {
    await render({ [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID], proposal: ready() }) });
    const why = await screen.findByRole("button", { name: "Why Pip wrote First thing it says" });
    expect(screen.queryByText(/as your main task asks/)).toBeNull();
    fireEvent.click(why);
    expect(why.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Says who calls and why, then asks to talk, as your main task asks.")).toBeTruthy();
  });

  it("keeps Pip's draft in the one save, which settles the draft too", async () => {
    const draft = ready();
    const rendered = await render({
      [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID], proposal: draft }),
      [`PUT ${base}/script`]: workspaceFixture({ source_ids: [SOURCE_ID], script: SCRIPT }),
      [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
    });
    fireEvent.click(await screen.findByRole("button", { name: /in my script/ }));
    await waitFor(() => expect(rendered.calls.some((c) => c.method === "PUT")).toBe(true));
    const saved = rendered.calls.filter((c) => c.method === "PUT" && c.path === `${base}/script`);
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0]?.body ?? "null")).toMatchObject({ proposal_id: draft.id });
    expect(rendered.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("reads the workspace again when a save is refused after it was stored", async () => {
    const rendered = await render({
      [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID], proposal: ready() }),
      [`PUT ${base}/script`]: problem(503, {
        type: "https://whybvoice.com/problems/engine_unavailable",
        title: "Saved, but not on its calls yet",
        status: 503,
        detail: "The calling platform did not answer.",
      }),
      [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
    });
    const reads = () => rendered.calls.filter((c) => c.method === "GET" && c.path === `${base}/workspace`).length;
    fireEvent.click(await screen.findByRole("button", { name: /in my script/ }));
    const before = reads();
    expect(await screen.findByText("Saved, but not on its calls yet")).toBeTruthy();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("rewrites one part of a kept script with the owner's own instruction", async () => {
    const rendered = await render({
      [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID], script: SCRIPT }),
      [`POST ${base}/script/proposal`]: ready({ status: "drafting", script: null }),
      // The call flow's step names: not what this test is about.
      [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit script" }));
    fireEvent.click(await screen.findByRole("button", { name: /^The goal/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask Pip to change The goal" }));
    const box = screen.getByLabelText("What should Pip change in The goal?");
    const rewrite = screen.getByRole("button", { name: "Rewrite" });
    expect((rewrite as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: "Make it warmer." } });
    fireEvent.click(rewrite);
    await waitFor(() =>
      expect(posted(rendered.calls)).toEqual([{ part: "The goal", language: "te-IN", instruction: "Make it warmer." }]),
    );
  });

  it("says why a part's rewrite was refused", async () => {
    const rendered = await render({
      [`${base}/workspace`]: workspaceFixture({ source_ids: [SOURCE_ID], script: SCRIPT }),
      [`POST ${base}/script/proposal`]: problem(409, {
        type: "https://whybvoice.com/problems/campaign_script_busy",
        title: "Pip is already writing",
        status: 409,
        detail: "Pip is still writing this campaign's script.",
      }),
      [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit script" }));
    fireEvent.click(await screen.findByRole("button", { name: /^The goal/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask Pip to change The goal" }));
    fireEvent.change(screen.getByLabelText("What should Pip change in The goal?"), {
      target: { value: "Make it warmer." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));
    expect(await screen.findByText("Pip is still writing this campaign's script.")).toBeTruthy();
    expect(posted(rendered.calls)).toEqual([{ part: "The goal", language: "te-IN", instruction: "Make it warmer." }]);
  });
});
