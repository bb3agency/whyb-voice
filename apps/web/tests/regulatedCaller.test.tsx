import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RegulatedCallerPanel } from "@/app/admin/tenants/[tenantId]/kyc/RegulatedCallerPanel";
import { JobChoices } from "@/app/c/[slug]/agents/first/JobChoice";
import { BLOCKER_COPY } from "@/app/c/[slug]/campaigns/blockerCopy";
import { CallingOutNotice, NEEDS_1600_COPY } from "@/app/c/[slug]/CallingOutNotice";
import MakeCallPage from "@/app/c/[slug]/make-a-call/page";
import type { Me } from "@/lib/api/client";
import type { RegulatedCaller } from "@/lib/api/regulatedCaller";

import {
  FIXTURE_CAMPAIGN_ID as CAMPAIGN_ID,
  campaignPage,
  detailRoutes,
  newCampaignPage,
  openTab,
  progressFixture,
} from "./campaignFixtures";
import { problem, renderAdminPage, renderClientPage } from "./harness";

/**
 * A finance business may call out only from a 1600 number (D-1181): it is told so before it
 * builds a campaign, and an operator records whether a regulator licenses it.
 */

const TENANT = "0192f0aa-7777-7000-8000-0000000000b6";
const PATH = `/v1/admin/tenants/${TENANT}/regulated-caller`;
const MAY = { allowed: true, refused: false, reason: null };

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["leads:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const UNCHECKED: RegulatedCaller = {
  covered: true,
  by_business_type: true,
  decision: null,
  reason: null,
  decided_at: null,
  decided_by: null,
  calls_blocked: true,
  talks_about_money: null,
};

function panel(state: RegulatedCaller) {
  return renderAdminPage(<RegulatedCallerPanel tenantId={TENANT} access={MAY} />, { [PATH]: state });
}

describe("the client's campaign screens", () => {
  it("say a finance business can only answer calls, and offer no number to buy", async () => {
    const { container } = await renderClientPage(<CallingOutNotice />, { "/v1/me": { ...ME, needs_1600_number: true } });
    expect(await screen.findByText(NEEDS_1600_COPY.title)).toBeTruthy();
    expect(container.textContent).not.toMatch(/get a number|add credit/i);
  });

  it("say nothing about it to anybody else", async () => {
    await renderClientPage(<CallingOutNotice />, { "/v1/me": { ...ME, needs_1600_number: false } });
    expect(screen.queryByText(NEEDS_1600_COPY.title)).toBeNull();
  });

  it("name it in the launch list as ours to answer", () => {
    expect(BLOCKER_COPY.regulated_number_required?.owner).toBe("whyb");
  });
});

describe("where such a business would start a call", () => {
  const BOUND: Me = {
    ...ME,
    permissions: ["leads:read", "leads:dispatch", "calls:place", "calls:read"],
    needs_1600_number: true,
  };
  const AGENT = { id: "agent-1", name: "Asha", published: true, status: "live", direction: "outbound" };
  const REFUSED = {
    ready: false,
    dialable: 0,
    blockers: [
      { rule: "regulated_number_required", reason: "Only from a number starting 1600." },
      { rule: "kyc_missing", reason: "Verify the business." },
    ],
  };

  it("makes no draft that could never start, and keeps the notice", async () => {
    const page = await renderClientPage(newCampaignPage(), {
      "/v1/me": BOUND,
      "/v1/agents": [AGENT],
    });
    expect(await screen.findByText(NEEDS_1600_COPY.title)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask us to check" })).toBeTruthy();
    await waitFor(() => expect(page.calls.some((call) => call.path === "/v1/agents")).toBe(true));
    expect(page.calls.filter((call) => call.method === "POST")).toEqual([]);
  });

  it("says so as the first agent is given calls to make, and nothing where it answers", async () => {
    const pick = (chosen: "answer_calls" | "call_leads") => <JobChoices name="job" chosen={chosen} onPick={() => {}} />;
    await renderClientPage(pick("call_leads"), { "/v1/me": BOUND });
    expect(await screen.findByText(NEEDS_1600_COPY.title)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask us to check" })).toBeTruthy();
    cleanup();
    await renderClientPage(pick("answer_calls"), { "/v1/me": BOUND });
    expect(screen.queryByText(NEEDS_1600_COPY.title)).toBeNull();
  });

  it("says on the campaign why it cannot start, and never asks the owner to fix it", async () => {
    await renderClientPage(campaignPage(), {
      ...detailRoutes(),
      "/v1/me": BOUND,
      [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({ total: 3 }),
      [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: REFUSED,
    });
    expect(await screen.findByText(NEEDS_1600_COPY.title)).toBeTruthy();
    fireEvent.click((await screen.findAllByRole("button", { name: "Start campaign" }))[0]!);
    const box = await screen.findByRole("dialog");
    expect(box.textContent).toContain("Your business can only answer calls for now.");
    expect(box.textContent).toContain("ask us and we will check");
    // Verifying the business would not let it call out either, so it is not asked for here.
    expect(box.textContent).not.toMatch(/fix these|outlined in red|verify/i);
    expect((within(box).getByRole("button", { name: "Start campaign" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(box).getByRole("button", { name: "Close" }));
    await openTab("Checks");
    expect(document.body.textContent).not.toContain("It cannot start until each one is answered.");
  });

  it("says it over Make a call too", async () => {
    await renderClientPage(<MakeCallPage />, {
      "/v1/me": BOUND,
      "/v1/agents": [AGENT],
      "/v1/calls?placed_by_person=true&limit=10&test_calls=false": [],
      "/v1/callbacks?limit=200&open_only=true&booked_by_person=true": [],
    });
    expect(await screen.findByText(NEEDS_1600_COPY.title)).toBeTruthy();
  });
});

describe("the operator's panel", () => {
  it("opens itself while an insurance or finance client is unchecked", async () => {
    panel(UNCHECKED);
    expect(await screen.findByText("Not checked. Outgoing calls blocked")).toBeTruthy();
    expect(document.querySelector("details")?.open).toBe(true);
  });

  it("asks for a check when callers ask another kind of business about money", async () => {
    panel({ ...UNCHECKED, covered: false, by_business_type: false, calls_blocked: false, talks_about_money: true });
    expect(await screen.findByText("Not checked. Callers ask it about money")).toBeTruthy();
    expect(document.querySelector("details")?.open).toBe(true);
  });

  it("stays folded for every other business", async () => {
    panel({ ...UNCHECKED, covered: false, by_business_type: false, calls_blocked: false, talks_about_money: false });
    expect(await screen.findByText("Not checked. Nothing says it is a finance business")).toBeTruthy();
    expect(document.querySelector("details")?.open).toBe(false);
  });

  it("saves only with an answer and a reason, and sends both", async () => {
    const page = panel(UNCHECKED);
    const save = await screen.findByRole("button", { name: "Save answer" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /^Yes/ }));
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("What you checked"), { target: { value: " IRDAI licence seen " } });
    fireEvent.click(save);
    await waitFor(() => expect(page.calls.some((c) => c.method === "POST")).toBe(true));
    const sent = page.calls.find((c) => c.method === "POST");
    expect(sent?.path).toBe(PATH);
    expect(JSON.parse(String(sent?.body))).toEqual({ decision: true, reason: "IRDAI licence seen" });
  });

  const CHECKED: RegulatedCaller = { ...UNCHECKED, decision: true, reason: "Seen", decided_at: "2026-12-23T05:30:00Z" };

  it("says the answer was saved, never that it was cleared", async () => {
    renderAdminPage(<RegulatedCallerPanel tenantId={TENANT} access={MAY} />, { [PATH]: UNCHECKED, [`POST ${PATH}`]: CHECKED });
    fireEvent.click(await screen.findByRole("radio", { name: /^Yes/ }));
    fireEvent.change(screen.getByLabelText("What you checked"), { target: { value: "Seen" } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(await screen.findByText("Answer saved.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear this answer" })).toBeTruthy();
    expect(screen.queryByText("Cleared")).toBeNull();
  });

  it("asks before it clears an answer, and leaves the form empty", async () => {
    const page = renderAdminPage(<RegulatedCallerPanel tenantId={TENANT} access={MAY} />, { [PATH]: CHECKED, [`POST ${PATH}`]: UNCHECKED });
    fireEvent.click(await screen.findByRole("button", { name: "Clear this answer" }));
    expect(page.calls.some((call) => call.method === "POST")).toBe(false);
    expect(screen.getByText(/this client/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear it" }));
    expect(await screen.findByText("Answer cleared.")).toBeTruthy();
    expect((screen.getByRole("radio", { name: /^Yes/ }) as HTMLInputElement).getAttribute("aria-checked") ?? "false").not.toBe("true");
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it("says what did not load", async () => {
    renderAdminPage(<RegulatedCallerPanel tenantId={TENANT} access={MAY} />, { [PATH]: problem(500, { title: "Broken" }) });
    expect(await screen.findByText("The licence check did not load.")).toBeTruthy();
  });

  it("shows a recorded answer with what was checked", async () => {
    panel({ ...UNCHECKED, covered: false, decision: false, reason: "Sells for an insurer", calls_blocked: false, decided_at: "2026-12-23T05:30:00Z", decided_by: "Asha Rao" });
    expect(await screen.findByText("Not licensed. Can call out")).toBeTruthy();
    expect(screen.getByText(/Checked by Asha Rao .*2026.*: Sells for an insurer/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save answer" })).toBeNull();
  });
});
