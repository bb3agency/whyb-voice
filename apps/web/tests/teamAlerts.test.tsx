import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SentenceList } from "@/components/callSentence";
import { TeamAlertsPanel } from "@/app/c/[slug]/agents/panels/teamAlerts";
import { FoldGroup } from "@/app/c/[slug]/campaigns/FoldSection";
import { JobAlerts } from "@/app/c/[slug]/campaigns/JobAlerts";
import { TeamList } from "@/app/c/[slug]/settings/alerts/TeamList";

import { problem, renderClientPage, stillLoading, type ApiCall } from "./harness";
import { OWNER_ME, jobTeamAlert, teamAlertReads } from "./fixtures/sharedReads";

/**
 * WHO HEARS ABOUT A CALL (D-904, D-967, D-1040): the team half of the one list on Settings →
 * Alerts (each address confirmed by a code); on an agent only its in-call switch and a link per
 * campaign and line; on each campaign and line exactly the ticked outcomes and its own answers,
 * positive outcomes ticked until the owner saves. WhatsApp is offered only when the account has
 * its own WhatsApp connected; otherwise one line says why it is not there.
 */

const AGENT = { id: "agent-1", name: "Varsha" };

function routes(overrides: Record<string, unknown> = {}) {
  return { "/v1/me": OWNER_ME, ...teamAlertReads(), ...overrides };
}

function list() {
  return (
    <ul>
      <TeamList canWrite reason={null} />
    </ul>
  );
}

describe("the team on the hot-lead list", () => {
  it("adds an email address and hides WhatsApp without the account's own connection", async () => {
    const reads = teamAlertReads();
    let added = false;
    const { calls } = await renderClientPage(list(), {
      ...routes(),
      "/v1/team-alerts/contacts": (call: ApiCall) => {
        if (call.method === "POST") added = true;
        return added
          ? {
              ...reads["/v1/team-alerts/contacts"],
              contacts: [
                {
                  id: "c1",
                  channel: "email",
                  address: "team@rytu.in",
                  verified: false,
                  whatsapp_account_id: null,
                },
              ],
            }
          : reads["/v1/team-alerts/contacts"];
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add someone from your team" }));
    expect(screen.getByText("WhatsApp needs your own account.")).toBeTruthy();
    expect(screen.queryByText("WhatsApp, from your own account")).toBeNull();

    fireEvent.change(screen.getByLabelText("Their email"), { target: { value: "team@rytu.in" } });
    fireEvent.click(screen.getByRole("button", { name: "Add and send code" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const post = calls.find((c) => c.method === "POST");
    expect(JSON.parse(post?.body ?? "{}")).toEqual({ channel: "email", address: "team@rytu.in" });
    expect(await screen.findByText(/Waiting for the code/)).toBeTruthy();
    // The code is the next thing to type.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Code we sent there")));
  });

  const WAITING = {
    contacts: [{ id: "c1", channel: "email", address: "team@rytu.in", verified: false, whatsapp_account_id: null }],
    max_contacts: 10,
    whatsapp_accounts: [],
  };

  it("asks before it removes someone, and takes no second press", async () => {
    const { calls } = await renderClientPage(
      list(),
      routes({ "/v1/team-alerts/contacts": WAITING, "DELETE /v1/team-alerts/contacts/c1": stillLoading() }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Remove team@rytu.in" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    const remove = within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" });
    fireEvent.click(remove);
    await waitFor(() => expect(remove.getAttribute("aria-busy")).toBe("true"));
    fireEvent.click(remove);
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  it("drops a wrong code's refusal once a new code is sent", async () => {
    await renderClientPage(
      list(),
      routes({
        "/v1/team-alerts/contacts": WAITING,
        "POST /v1/team-alerts/contacts/c1/verify": problem(422, { title: "That code is not right", detail: "Check the code and try again." }),
        "POST /v1/team-alerts/contacts/c1/code": WAITING,
      }),
    );
    fireEvent.change(await screen.findByLabelText("Code we sent there"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/Check the code and try again\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    await waitFor(() => expect(screen.queryByText(/Check the code and try again\./)).toBeNull());
  });

  const APPROVED = {
    id: "t1",
    account_id: "w1",
    name: "new_enquiry",
    language: "en",
    status: "approved",
    body: "{{1}} on {{2}}. Why: {{3}}",
  };

  it("offers WhatsApp when the account has its own connection", async () => {
    const { calls } = await renderClientPage(
      list(),
      routes({
        "/v1/team-alerts/contacts": {
          contacts: [],
          max_contacts: 10,
          whatsapp_accounts: [{ id: "w1", label: "Rytu WhatsApp" }],
        },
        "/v1/whatsapp/templates": [
          APPROVED,
          { ...APPROVED, id: "t2", name: "two_blanks", body: "{{1}} called about {{2}}" },
          { ...APPROVED, id: "t3", name: "not_yet", status: "pending" },
        ],
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add someone from your team" }));
    fireEvent.click(screen.getByRole("radio", { name: "WhatsApp" }));
    fireEvent.change(screen.getByLabelText("Their WhatsApp number"), { target: { value: "+919000000011" } });
    // Only a message Meta approved whose blanks we can fill; one that fits is already chosen.
    const message = (await screen.findByLabelText("Message to send")) as HTMLSelectElement;
    expect([...message.options].map((o) => o.text)).toEqual(["Choose a message", "new_enquiry (English)"]);
    fireEvent.click(screen.getByRole("button", { name: "Add and send code" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "POST")?.body ?? "{}")).toEqual({
      channel: "whatsapp",
      address: "+919000000011",
      whatsapp: { account_id: "w1", template: "new_enquiry", language: "en", body_values: ["name", "phone", "why"] },
    });
  });

  it("says what is missing instead of doing nothing", async () => {
    const { calls } = await renderClientPage(list(), routes({ "/v1/team-alerts/contacts": WAITING }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Enter the code.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add someone from your team" }));
    fireEvent.click(screen.getByRole("button", { name: "Add and send code" }));
    expect(screen.getByText("Enter their email.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});


describe("an agent's alerts", () => {
  it("keeps only the in-call switch and links each campaign and line to its own alerts", async () => {
    const reads = teamAlertReads();
    const { calls } = await renderClientPage(
      <SentenceList>
        <TeamAlertsPanel agent={AGENT} />
      </SentenceList>,
      routes({
        "/v1/agents/agent-1/team-alert": (call: ApiCall) =>
          call.method === "PUT"
            ? { ...reads["/v1/agents/agent-1/team-alert"], in_call: true }
            : reads["/v1/agents/agent-1/team-alert"],
      }),
    );
    const inCall = (await screen.findByLabelText(/Message my team while the caller is on the line/)) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Open: Who hears" }));
    expect(await screen.findByText("Only you hear these. No one from your team yet.")).toBeTruthy();
    // No outcome or answer is ticked here: those are each job's own.
    expect(screen.queryByText(/after a call that ends with/)).toBeNull();
    expect(screen.queryByText(/after a call where/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open: Alerts after a call" }));
    const campaign = await screen.findByRole("link", { name: "Existing customers Campaign" });
    expect(campaign.getAttribute("href")).toBe("/c/acme/campaigns/camp-1#campaign-alerts");
    expect(screen.getByRole("link", { name: "Front desk Inbound line" }).getAttribute("href")).toBe(
      "/c/acme/inbound/line-1#line-alerts",
    );
    fireEvent.click(screen.getByRole("button", { name: "About alerts from Varsha" }));
    expect(await screen.findByText(/If Varsha cannot help, your team gets the caller.s details/)).toBeTruthy();
    // It saves at once, like every other switch on the page.
    await waitFor(() => expect(inCall.disabled).toBe(false));
    fireEvent.click(inCall);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}")).toEqual({ in_call: true });
  });
});

/** Come back to the window, which reads everything on the page again. */
const lookAgain = () =>
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });

/** The card of one question, once the rule has come. */
const card = (name: string) => screen.findByRole("region", { name });
const ENDINGS = "How it ended";
const DETAIL = "Setup progress";

describe("a campaign's and a line's own alerts", () => {
  afterEach(() => focusManager.setFocused(undefined));

  it("ticks the positive outcome, offers its own answers once, and saves exactly what is ticked", async () => {
    const path = "/v1/campaigns/camp-1/team-alert";
    const { calls } = await renderClientPage(
      <FoldGroup>
        <JobAlerts kind="campaign" jobId="camp-1" />
      </FoldGroup>,
      routes({
        [path]: (call: ApiCall) =>
          call.method === "PUT"
            ? { ...jobTeamAlert("campaign", "camp-1"), saved: true, on_outcomes: ["booked"] }
            : jobTeamAlert("campaign", "camp-1"),
      }),
    );
    // Every answer is on its card, and its count, before anything is pressed.
    expect(within(await card(ENDINGS)).getByText("1 on")).toBeTruthy();
    expect(within(await card(DETAIL)).getByText("None on")).toBeTruthy();
    expect(screen.getByText("Only you are told")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add your team" }).getAttribute("href")).toBe("/c/acme/settings/alerts");
    expect(screen.queryByRole("button", { name: "Save alerts" })).toBeNull();
    const goal = screen.getByLabelText(/Ready to buy/) as HTMLInputElement;
    expect(goal.checked).toBe(true);
    expect(screen.queryByLabelText(/Message my team while the caller is on the line/)).toBeNull();
    fireEvent.click(goal);
    fireEvent.click(screen.getByLabelText("Booked"));
    expect(within(await card(ENDINGS)).getByText("1 on")).toBeTruthy();
    expect(screen.getAllByLabelText("Stuck")).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Stuck"));
    // One Save for all of them.
    fireEvent.click(screen.getByRole("button", { name: "Save alerts" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.path).toBe(path);
    expect(JSON.parse(put?.body ?? "{}")).toEqual({
      on_outcomes: ["booked"],
      on_fields: [{ key: "setup", values: ["Stuck"] }],
      expected_digest: "alerts-1",
    });
  });

  it("says when somebody else changed them, and puts these ticks onto the latest", async () => {
    const path = "/v1/campaigns/camp-1/team-alert";
    const theirs = { ...jobTeamAlert("campaign", "camp-1"), saved: true, digest: "alerts-2", on_outcomes: ["ready", "booked"] };
    const clash = {
      title: "Changed since you opened it",
      detail: "Someone else changed these alerts while you were editing.",
      type: "https://whybvoice.com/problems/team_alert_changed_elsewhere",
    };
    let changed = false;
    const { calls } = await renderClientPage(
      <FoldGroup>
        <JobAlerts kind="campaign" jobId="camp-1" />
      </FoldGroup>,
      routes({
        [path]: (call: ApiCall) => {
          if (call.method !== "PUT") return changed ? theirs : jobTeamAlert("campaign", "camp-1");
          const sent = JSON.parse(call.body ?? "{}");
          if (sent.expected_digest !== "alerts-2") {
            changed = true;
            return problem(409, clash);
          }
          return { ...theirs, digest: "alerts-3", on_outcomes: sent.on_outcomes, on_fields: sent.on_fields };
        },
      }),
    );
    await card(ENDINGS);
    fireEvent.click(screen.getByLabelText(/Ready to buy/));
    await card(DETAIL);
    fireEvent.click(screen.getByLabelText("Stuck"));
    fireEvent.click(screen.getByRole("button", { name: "Save alerts" }));
    expect(await screen.findByText(/Someone else changed these alerts/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    // Theirs arrives, and both ticks made here stand on it.
    await waitFor(() => expect((screen.getByLabelText("Booked") as HTMLInputElement).checked).toBe(true));
    expect((screen.getByLabelText(/Ready to buy/) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("Stuck") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: "Load the latest" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save alerts" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    expect(JSON.parse(calls.filter((c) => c.method === "PUT")[1]?.body ?? "{}")).toEqual({
      on_outcomes: ["booked"],
      on_fields: [{ key: "setup", values: ["Stuck"] }],
      expected_digest: "alerts-2",
    });
    // Saved: nothing is left to save.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save alerts" })).toBeNull(), { timeout: 5000 });
  });

  it("keeps unsaved ticks when a newer list arrives by itself, and takes it when nothing is unsaved", async () => {
    const path = "/v1/campaigns/camp-1/team-alert";
    let now = jobTeamAlert("campaign", "camp-1");
    const { calls } = await renderClientPage(
      <FoldGroup>
        <JobAlerts kind="campaign" jobId="camp-1" />
      </FoldGroup>,
      routes({ [path]: () => now }),
    );
    await card(ENDINGS);
    const booked = screen.getByLabelText("Booked") as HTMLInputElement;
    now = { ...now, digest: "alerts-2", on_outcomes: ["booked"] };
    lookAgain();
    await waitFor(() => expect(booked.checked).toBe(true));

    await card(DETAIL);
    fireEvent.click(screen.getByLabelText("Done"));
    now = { ...now, digest: "alerts-3", on_outcomes: [] };
    const reads = () => calls.filter((c) => c.path === path).length;
    const before = reads();
    lookAgain();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(booked.checked).toBe(true);
    expect((screen.getByLabelText("Done") as HTMLInputElement).checked).toBe(true);
  });

  it("saves a line's alerts to the line", async () => {
    const path = "/v1/inbound-lines/line-1/team-alert";
    const { calls } = await renderClientPage(
      <FoldGroup>
        <JobAlerts kind="line" jobId="line-1" />
      </FoldGroup>,
      routes({ [path]: () => jobTeamAlert("line", "line-1") }),
    );
    await card(DETAIL);
    fireEvent.click(screen.getByLabelText("Done"));
    fireEvent.click(screen.getByRole("button", { name: "Save alerts" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.path).toBe(path);
  });
});
