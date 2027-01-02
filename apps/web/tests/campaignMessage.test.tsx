import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { messageKey, type CampaignMessage } from "@/lib/api/playedMessage";
import { TOPIC_FAMILIES, familyOf } from "@/lib/live/topics";
import type { LaunchCheck } from "@/lib/api/campaigns";
import { fitBars } from "@/components/messagePlayer";

import {
  FIXTURE_CAMPAIGN_ID as ID,
  SLUG,
  campaignPage,
  detailRoutes,
  dltRegistrationRoute,
  openTab,
  progressFixture,
  resultsFixture,
} from "./campaignFixtures";
import { messageView, playedMessage } from "./fixtures/campaignMessage";
import { LEAD_CALLING_ROUTES } from "./fixtures/leadCalling";
import { operatorEngineCatalogue } from "./fixtures/engineCatalogue";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage, type Routes } from "./harness";

/** A campaign that plays a message (D-1335): the choice, the message, and the page while it runs. */

const MESSAGE = `/v1/campaigns/${ID}/message`;
const READY: LaunchCheck = { ready: true, blockers: [] };

function routes(view: CampaignMessage | (() => unknown), over: Routes = {}): Routes {
  return {
    "/v1/me": { ...OWNER_ME, permissions: [...OWNER_ME.permissions, "leads:dispatch", "billing:read"] },
    ...detailRoutes(ID),
    ...dltRegistrationRoute(),
    [`/v1/campaigns/${ID}`]: progressFixture({ total: 240, to_call: 240 }),
    [`/v1/campaigns/${ID}/launch-check`]: READY,
    "/v1/agents/engine-catalogue": operatorEngineCatalogue(),
    [MESSAGE]: view,
    ...over,
  };
}

const row = (name: string) => screen.queryByRole("button", { name });
const choice = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });

beforeEach(() => {
  Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: vi.fn().mockResolvedValue(undefined) });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: vi.fn() });
});

describe("what the call does", () => {
  it("hides the script's rows for a message and gives them back as they were, half-typed words too", async () => {
    const sent: unknown[] = [];
    await renderClientPage(
      campaignPage(),
      routes(messageView(), {
        [`PUT /v1/campaigns/${ID}/plays`]: (call: { body: unknown }) => {
          sent.push(JSON.parse(String(call.body)));
          return messageView({ plays_message: sent.length === 1 });
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Goal" }));
    const edit = screen.queryAllByRole("button", { name: "Edit" })[0];
    if (edit) fireEvent.click(edit);
    const goal = () => document.querySelector<HTMLTextAreaElement>(`[id="${ID}-main-task"]`)!;
    fireEvent.change(goal(), { target: { value: "Half typed" } });

    await waitFor(() => expect(choice("Plays a message").disabled).toBe(false));
    fireEvent.click(choice("Plays a message"));
    expect(await screen.findByRole("button", { name: "Message" })).toBeTruthy();
    for (const name of ["Goal", "Files", "Script", "Notes"]) expect(row(name), name).toBeNull();
    expect(row("Agent")).not.toBeNull();
    expect(row("Test call")).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Message" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("What it says"), { target: { value: "We are closed" } });
    await waitFor(() => expect(sent).toEqual([{ plays_message: true }]));
    fireEvent.click(choice("Agent talks"));
    await waitFor(() => expect(row("Goal")).not.toBeNull());
    expect(row("Message")).toBeNull();
    expect(goal().value).toBe("Half typed");
    expect(row("Goal")?.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(sent).toHaveLength(2));
    fireEvent.click(choice("Plays a message"));
    await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("What it says").value).toBe("We are closed"));
  });

  it("offers no message we have off for everybody, and gives a campaign that plays one back to its agent", async () => {
    const { unmount } = await renderClientPage(campaignPage(), routes(messageView({ offered: false })));
    expect(await screen.findByRole("button", { name: "Goal" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("On the call")).toBeNull());
    unmount();

    const sent: unknown[] = [];
    await renderClientPage(
      campaignPage(),
      routes(messageView({ offered: false, plays_message: true, message: playedMessage() }), {
        [`PUT /v1/campaigns/${ID}/plays`]: (call: { body: unknown }) => {
          sent.push(JSON.parse(String(call.body)));
          return messageView({ offered: false });
        },
      }),
    );
    await waitFor(() => expect(choice("Agent talks").disabled).toBe(false));
    fireEvent.click(choice("Agent talks"));
    await waitFor(() => expect(sent).toEqual([{ plays_message: false }]));
    await waitFor(() => expect(screen.queryByText("On the call")).toBeNull());
    expect(row("Goal")).not.toBeNull();
  });

  it("says what stops before a campaign with a linked form plays a message, and switches only on a yes", async () => {
    const sent: unknown[] = [];
    const form = {
      id: "f1", name: "Farm visit sign-up", source: "google_form", kind: "google_form", active: true, entries: 4, entries_today: 0,
      last_entry_at: null, waiting: 0, waiting_for_a_day: 0, daily_limit: 200, late: 0, problem: null, fields: [], mapping: {},
    };
    await renderClientPage(
      campaignPage(),
      routes(messageView(), {
        [`/v1/campaigns/${ID}/forms`]: { forms: [form, { ...form, id: "f2", name: "Old form", active: false }], refusal: null },
        ...LEAD_CALLING_ROUTES,
        [`PUT /v1/campaigns/${ID}/plays`]: (call: { body: unknown }) => {
          sent.push(JSON.parse(String(call.body)));
          return messageView({ plays_message: true });
        },
      }),
    );
    await waitFor(() => expect(choice("Plays a message").disabled).toBe(false));
    fireEvent.click(choice("Plays a message"));
    const asked = await screen.findByRole("dialog");
    expect(asked.textContent).toContain("Farm visit sign-up stops bringing people here.");
    fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
    expect(choice("Agent talks").checked).toBe(true);

    fireEvent.click(choice("Plays a message"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Play a message" }));
    await waitFor(() => expect(sent).toEqual([{ plays_message: true }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks all the same where the linked forms could not be read", async () => {
    await renderClientPage(
      campaignPage(),
      routes(messageView(), {
        [`/v1/campaigns/${ID}/forms`]: problem(500, { title: "Error", detail: "It broke." }),
        ...LEAD_CALLING_ROUTES,
      }),
    );
    await waitFor(() => expect(choice("Plays a message").disabled).toBe(false));
    fireEvent.click(choice("Plays a message"));
    expect((await screen.findByRole("dialog")).textContent).toContain("Any form linked to this campaign stops bringing people here.");
  });

  it("goes back with the server's words when the choice is refused", async () => {
    await renderClientPage(
      campaignPage(),
      routes(messageView(), {
        [`PUT /v1/campaigns/${ID}/plays`]: problem(409, {
          title: "Conflict",
          detail: "This campaign has finished, so it cannot change.",
          code: "campaign_message_closed",
        }),
      }),
    );
    await waitFor(() => expect(choice("Plays a message").disabled).toBe(false));
    fireEvent.click(choice("Plays a message"));
    expect(await screen.findByText(/This campaign has finished/)).toBeTruthy();
    expect(choice("Agent talks").checked).toBe(true);
    expect(row("Goal")).not.toBeNull();
  });

  it("is held where the campaign can no longer change", async () => {
    await renderClientPage(campaignPage(), routes(messageView({ can_change: false })));
    await screen.findByRole("button", { name: "Goal" });
    expect(choice("Plays a message").disabled).toBe(true);
  });
});

describe("the message", () => {
  const inRow = async () => (await screen.findByRole("button", { name: "Message" })).closest("section")!;

  it("asks for one first, and makes it from the words and a voice", async () => {
    const made: unknown[] = [];
    await renderClientPage(
      campaignPage(),
      routes(messageView({ plays_message: true, begins_with: "This is an AI assistant." }), {
        [`POST ${MESSAGE}`]: (call: { body: unknown }) => {
          made.push(JSON.parse(String(call.body)));
          return messageView({ plays_message: true, making: playedMessage({ status: "making", seconds: null, audio_url: null }) });
        },
      }),
    );
    const section = await inRow();
    expect(within(section).getByText("Not made yet")).toBeTruthy();
    expect(within(section).getByText("This is an AI assistant.")).toBeTruthy();
    const make = within(section).getByRole<HTMLButtonElement>("button", { name: "Make it" });
    expect(make.disabled).toBe(true);
    const box = within(section).getByLabelText("What it says");
    fireEvent.change(box, { target: { value: "x".repeat(601) } });
    expect(make.disabled).toBe(true);
    expect(within(section).getByText(/601 of 600/)).toBeTruthy();
    fireEvent.change(box, { target: { value: " We are closed on 1 January. " } });
    await waitFor(() => expect(make.disabled).toBe(false));
    fireEvent.click(make);
    await waitFor(() => expect(made).toEqual([{ words: "We are closed on 1 January.", voice_id: "engine:anjali" }]));
    expect(await within(section).findByText("Being made")).toBeTruthy();
  });

  it("is said by its length and voice, ticked, with a player", async () => {
    await renderClientPage(campaignPage(), routes(messageView({ plays_message: true, message: playedMessage() })));
    const section = await inRow();
    expect(within(section).getByText("24 seconds, Clear 1")).toBeTruthy();
    expect(within(section).getByRole("img", { name: "Done" })).toBeTruthy();
    expect(within(section).getByRole("button", { name: "Make it again" })).toBeTruthy();
    expect(section.querySelectorAll("[data-bar]")).toHaveLength(6);
    expect(section.querySelector("audio")?.getAttribute("src")).toBeNull();
    fireEvent.click(within(section).getByRole("button", { name: "Play the message" }));
    expect(section.querySelector("audio")?.getAttribute("src")).toBe("https://sound.example/one.wav");
  });

  it("is the owner's when they sent it, by its file's name", async () => {
    await renderClientPage(
      campaignPage(),
      routes(
        messageView({
          plays_message: true,
          message: playedMessage({ source: "recording", words: null, voice_id: null, voice_name: null, file_name: "new-year.mp3" }),
        }),
      ),
    );
    const section = await inRow();
    expect(within(section).getByText("24 seconds, yours")).toBeTruthy();
    expect(within(section).getByText("new-year.mp3")).toBeTruthy();
    expect(within(section).getByLabelText("Change new-year.mp3")).toBeTruthy();
  });

  it("keeps the old one to hear while another is made, and says why one failed", async () => {
    const next = playedMessage({ id: "0192f0aa-7777-7000-8000-000000000002", seconds: null, audio_url: null, bars: [] });
    let view = messageView({ plays_message: true, message: playedMessage(), making: { ...next, status: "making" } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderClientPage(campaignPage(), routes(() => view), SLUG, client);
    const section = await inRow();
    expect(within(section).getByText("Being made")).toBeTruthy();
    expect(within(section).queryByRole("img", { name: "Done" })).toBeNull();
    expect(within(section).getByRole("button", { name: "Play the message" })).toBeTruthy();
    expect(within(section).getByRole<HTMLButtonElement>("button", { name: "Make it again" }).disabled).toBe(true);

    view = { ...view, making: { ...next, status: "failed", problem: "It talks about an offer." } };
    // As the live note for `campaigns` does.
    expect(TOPIC_FAMILIES.campaigns).toContain(familyOf(messageKey(SLUG, ID)));
    await act(() => client.invalidateQueries({ queryKey: messageKey(SLUG, ID) }));
    expect((await within(section).findByRole("alert")).textContent).toContain("It talks about an offer.");
    expect(within(section).getByRole("button", { name: "Play the message" })).toBeTruthy();
  });

  it("keeps the length of a message in fewer bars", () => {
    expect(fitBars([1, 2, 3], 5)).toEqual([1, 2, 3]);
    expect(fitBars([10, 30, 50, 70], 2)).toEqual([20, 60]);
  });
});

describe("before it dials", () => {
  it("says the most it can cost, shows no check on the script, and opens the message from its own", async () => {
    await renderClientPage(
      campaignPage(),
      routes(messageView({ plays_message: true }), {
        [`/v1/campaigns/${ID}/launch-check`]: {
          ready: false,
          blockers: [
            { rule: "script_needs_fix", reason: "A script line." },
            { rule: "message_missing", reason: "No message." },
            { rule: "message_needs_credit", reason: "Pay by credit to play messages." },
          ],
        } satisfies LaunchCheck,
        [`/v1/campaigns/${ID}/cost-estimate`]: {
          people: 240, tries: 3, voice: "clear", dials_sampled: 0, answered_sampled: 0, lookback_days: 30,
          inr_per_min: null, low_inr: "180.00", high_inr: "180.00", unknown: null,
        },
      }),
    );
    expect(await screen.findByText("Up to ₹180")).toBeTruthy();
    await openTab("Checks");
    expect(screen.queryByText(/A line in the script/)).toBeNull();
    expect(screen.getByText("Make the message first.")).toBeTruthy();
    // Said in the server's words, with nothing in the Message row to open for it.
    expect(screen.getByText("Pay by credit to play messages.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open the message" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Message" }).getAttribute("aria-selected")).toBe("true"));
  });
});

describe("while it runs", () => {
  const running = {
    [`/v1/campaigns/${ID}`]: progressFixture({
      status: "running", launched_at: "2026-12-29T04:30:00Z", plays_message: true, total: 240, contacts: { pending: 92, connected: 109, no_answer: 39 },
    }),
  };
  const results = resultsFixture({
    tried: 148,
    pickup_rate: 0.74,
    credits_spent_inr: "82.00",
    interested_leads: 0,
    outcomes: { ...resultsFixture().outcomes, connected: 109, no_answer: 39 },
    played: { answered: 109, heard_all: 88, hung_up_early: 21, average_s: 21 },
  });
  const view = messageView({ plays_message: true, message: playedMessage() });

  it("has a message's tabs and figures, and none of a conversation's", async () => {
    await renderClientPage(campaignPage(), routes(view, { ...running, [`/v1/campaigns/${ID}/results`]: results }));
    const figures = await screen.findByRole("region", { name: "Campaign results" });
    expect([...figures.children].map((tile) => tile.textContent)).toEqual(["Picked up74%", "Heard it all88", "Hung up early21", "Average0:21", "Spent₹82"]);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Progress", "Calls", "Message", "People", "Settings"]);
    expect(await screen.findByText("Answered")).toBeTruthy();
    expect(screen.queryByText("Spoke")).toBeNull();
    expect(screen.queryByText("How it went")).toBeNull();
  });

  it("names whom each call rang by their number, for nobody spoke and no name was kept", async () => {
    const call = {
      id: "0192f0aa-3333-7000-8000-000000000001", agent_id: "agent-1", agent_name: "Asha", campaign: { id: ID, name: "Holiday" },
      inbound_line: null, direction: "outbound", status: "no_answer", caller_e164: "+919848020002", started_at: "2026-12-29T04:31:00Z",
      created_at: "2026-12-29T04:31:00Z", live_state: null, cut_short: false, duration_s: null, outcome_tag: "missed", lead_id: null, lead_name: null,
      played: { seconds: 24, heard_all: null, audio_url: null, bars: [] }, test_call: false, captured_preview: [],
    };
    await renderClientPage(
      campaignPage(),
      routes(view, { ...running, [`/v1/campaigns/${ID}/results`]: results, [`/v1/calls?campaign_id=${ID}&limit=25`]: [call] }),
    );
    await openTab("Calls");
    expect(await screen.findByText("+91 98480 20002")).toBeTruthy();
    expect(screen.queryByText("Unknown caller")).toBeNull();
    expect(screen.getByRole("link", { name: "Open the call with +91 98480 20002" })).toBeTruthy();
  });

  it("keeps Interested where the agent had already won somebody", async () => {
    await renderClientPage(
      campaignPage(),
      routes(view, { ...running, [`/v1/campaigns/${ID}/results`]: { ...results, interested_leads: 3 } }),
    );
    await screen.findByRole("region", { name: "Campaign results" });
    expect(screen.getAllByRole("tab")[1]!.textContent).toMatch(/3$/);
  });
});
