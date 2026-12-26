import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Actions } from "@/app/c/[slug]/agents/actions/Actions";
import { SharedSetups } from "@/app/c/[slug]/integrations/SharedSetups";
import { toolProblem } from "@/app/c/[slug]/agents/actions/jobs";
import { AnswersBeforeStart } from "@/app/c/[slug]/campaigns/AnswersBeforeStart";
import { JobNotes } from "@/app/c/[slug]/campaigns/CampaignNotes";
import { AddToProfile } from "@/app/c/[slug]/knowledge/ProfileKnowledge";
import { BusinessProfileScreen } from "@/app/c/[slug]/settings/business/BusinessProfileScreen";
import { TeamList } from "@/app/c/[slug]/settings/alerts/TeamList";
import { LeadDetailsScreen } from "@/app/c/[slug]/settings/lead-details/LeadDetailsScreen";
import { QuestionsToAnswer } from "@/components/improvement/QuestionsToAnswer";
import type { ActionSetup, ActionTool, ActionsSettings } from "@/lib/api/actions";
import { useClientSession } from "@/lib/api/session";
import type { TeachQuestion } from "@/lib/api/teachQuestions";
import { TOPIC_FAMILIES } from "@/lib/live/topics";

import { NEUTRAL_WORDING, profileDigests } from "./businessProfileFixture";
import { noneReady, notShared, unusedSetup } from "./fixtures/actions";
import { OWNER_ME } from "./fixtures/sharedReads";
import { noReply, problem, renderClientPage, type Routes } from "./harness";
import { openRows } from "./listTools";

/**
 * Client screens audit, 20 Dec 2026. TanStack keeps `data` when a background read fails, so a
 * screen that tests the error first unmounts the form beside it and loses what was typed.
 */

const OWNER = { ...OWNER_ME, permissions: [...OWNER_ME.permissions, "kb:write", "calls:read"] };

const DOWN = problem(503, { title: "Service unavailable" });

function oneClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

/** Read everything again, and wait for the page to be redrawn from it. */
async function reread(client: QueryClient) {
  await act(async () => {
    await client.refetchQueries();
    await new Promise((drawn) => setTimeout(drawn, 20));
  });
}

/** Load, type, then make every read of `path` fail and read it again. */
async function failLater(client: QueryClient, table: Record<string, unknown>, path: string) {
  table[path] = DOWN;
  await reread(client);
}

function question(key: string, callers: number): TeachQuestion {
  return {
    key,
    question: `Question ${key}?`,
    topic: key,
    why: "callers",
    callers,
    times: callers,
    agent_ids: ["agent-1"],
    latest_call_id: null,
    latest_at: null,
    example: null,
    draft: null,
    draft_source_kind: null,
    draft_source_label: null,
    drafting: false,
  };
}

const listOf = (...items: TeachQuestion[]) => ({ items, open_count: items.length });

const LOOK_UP: ActionTool = {
  ...notShared,
  id: "tool-1",
  agent_id: "agent-1",
  name: "look_up_the_caller",
  kind: "caller_lookup",
  provider: "api",
  trigger: "during_call",
  description: "Use this first, before greeting, to find out who is calling.",
  enabled: true,
  params: [],
  config: { url: "https://api.example.in/lookup" },
  credential_id: null,
  pre_call_message: null,
};

const settings = (over: Partial<ActionsSettings> = {}): ActionsSettings => ({
  ...noneReady,
  api_actions_enabled: true,
  calendar_available: true,
  tools: [],
  ...over,
});

const ACTIONS = "/v1/agents/agent-1/actions";

function actionRoutes(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "/v1/me": OWNER,
    [ACTIONS]: settings(),
    "/v1/integrations/credentials": [],
    "/v1/integrations/connections/status": {
      google_calendar: true,
      google_sheets: false,
      zoho_crm: true,
      hubspot: false,
      sheets_share_with: null,
    },
    "/v1/agents/agent-1": noReply(),
    ...over,
  };
}

function Panel() {
  return <Actions agentId="agent-1" agentName="Varsha" session={useClientSession()} />;
}

const SETUPS = "/v1/action-setups";

function Shared() {
  return <SharedSetups session={useClientSession()} canWrite />;
}

describe("a background read that fails keeps what is being typed", () => {
  it("in an answer, and through a permission that could not be re-read", async () => {
    const table: Record<string, unknown> = { "/v1/me": OWNER, "/v1/teach/questions": listOf(question("a", 2)) };
    const client = oneClient();
    await renderClientPage(<QuestionsToAnswer />, table as Routes, "acme", client);
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Yes, all of Hyderabad." } });

    await failLater(client, table, "/v1/teach/questions");
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Yes, all of Hyderabad.");

    // A re-read that got no answer shuts nothing; one that was refused does.
    await failLater(client, table, "/v1/me");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Yes, all of Hyderabad.");
    expect((screen.getByRole("button", { name: "Save answer" }) as HTMLButtonElement).disabled).toBe(false);

    table["/v1/me"] = problem(403, { title: "Not allowed" });
    await reread(client);
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save answer" }) as HTMLButtonElement).disabled).toBe(true),
    );
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Yes, all of Hyderabad.");
  });

  it("in an integration's form", async () => {
    const table = actionRoutes({ [SETUPS]: [] });
    const client = oneClient();
    await renderClientPage(<Shared />, table as Routes, "acme", client);
    fireEvent.click(await screen.findByRole("button", { name: "Add an integration" }));
    fireEvent.click(await screen.findByRole("button", { name: /Use your own API/ }));
    const url = await screen.findByLabelText("Secure address (https)");
    fireEvent.change(url, { target: { value: "https://api.example.in/orders" } });

    await failLater(client, table, SETUPS);
    expect((screen.getByLabelText("Secure address (https)") as HTMLInputElement).value).toBe("https://api.example.in/orders");
  });

  it("in the business profile and in an entry added to it", async () => {
    const PROFILE = {
      business_name: "Sunrise Stores",
      legal_name: null,
      wording: NEUTRAL_WORDING,
      hours: [],
      branches: [],
      services: [],
      faqs: [],
      staff: [],
      booking_rules: null,
      facts: [],
      fact_slots: [],
      contacts: [],
      languages: ["te-IN"],
      digests: profileDigests(),
      setup: { steps: [], started: true, dismissed: false, complete: false, on_dashboard: true, nudges: [] },
      blockers: [],
      required_steps: [],
      updated_at: null,
      agents_updated: null,
    };
    const table: Record<string, unknown> = { "/v1/me": OWNER, "/v1/business-profile": PROFILE };
    const client = oneClient();
    const { unmount } = await renderClientPage(<AddToProfile kind="question" allowed />, table as Routes, "acme", client);
    const box = (await screen.findAllByRole("textbox"))[0]!;
    fireEvent.change(box, { target: { value: "Do you deliver?" } });
    await failLater(client, table, "/v1/business-profile");
    expect(screen.getByDisplayValue("Do you deliver?")).toBeTruthy();
    unmount();

    table["/v1/business-profile"] = PROFILE;
    const other = oneClient();
    await renderClientPage(<BusinessProfileScreen />, table as Routes, "acme", other);
    await waitFor(() => expect(other.getQueryCache().findAll({ queryKey: ["business-profile"] })[0]?.state.data).toBeTruthy());
    const heading = (await screen.findAllByRole("heading"))[0]!.textContent;
    await failLater(other, table, "/v1/business-profile");
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("heading")[0]!.textContent).toBe(heading);
  });
});

describe("settings that keep their forms through a failed read", () => {
  it("keeps an address being added to the team's alerts", async () => {
    const PATH = "/v1/team-alerts/contacts";
    const table: Record<string, unknown> = {
      "/v1/me": OWNER,
      [PATH]: { contacts: [], max_contacts: 10, whatsapp_accounts: [] },
    };
    const client = oneClient();
    await renderClientPage(
      <ul>
        <TeamList canWrite reason={null} />
      </ul>,
      table as Routes,
      "acme",
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Add/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "desk@example.in" } });
    await failLater(client, table, PATH);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("desk@example.in");
  });

  it("keeps a stage name being typed on Lead details", async () => {
    const table: Record<string, unknown> = {
      "/v1/me": OWNER,
      "/v1/lead-fields": {
        business_type: "custom",
        business_type_label: "Something else",
        core_fields: [],
        core_default_labels: {},
        need_key: "need",
        standard_fields: [],
        has_standard_set: false,
        starting_fields: [],
        draft: null,
        can_draft: false,
        jobs: [],
      },
    };
    const client = oneClient();
    await renderClientPage(<LeadDetailsScreen />, table as Routes, "acme", client);
    await screen.findByRole("heading", { name: "Always captured" });
    await openRows();
    fireEvent.click(await screen.findByRole("button", { name: "Rename stages" }));
    const box = (await screen.findAllByRole("textbox"))[0]!;
    fireEvent.change(box, { target: { value: "Came to the shop" } });
    table["/v1/lead-stages"] = DOWN;
    await failLater(client, table, "/v1/lead-fields");
    expect(screen.getByDisplayValue("Came to the shop")).toBeTruthy();
  });
});

describe("what a campaign or line notes", () => {
  const PATH = "/v1/inbound-lines/l1/notes";
  const notes = (digest: string, ...labels: string[]) => ({
    agent_id: "a1",
    agent_name: "Anjali",
    core_fields: [],
    digest,
    applied_now: true,
    fields: labels.map((label) => ({ key: label.toLowerCase(), label, type: "text", reason: "", required: false, enum_values: null })),
  });

  it("keeps a detail being typed when the list changes elsewhere, and offers the new list at the save", async () => {
    const table: Record<string, unknown> = {
      "/v1/me": { ...OWNER, permissions: [...OWNER.permissions, "agents:write"] },
      [PATH]: notes("d1", "Area"),
      [`PUT ${PATH}`]: problem(409, {
        type: "https://whybvoice.com/problems/line_notes_changed_elsewhere",
        title: "This list changed",
        detail: "Someone changed it after you opened it.",
      }),
    };
    const client = oneClient();
    const { calls } = await renderClientPage(
      <JobNotes kind="line" jobId="l1" canWrite takeEffect={() => "From its next call."} />,
      table as Routes,
      "acme",
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Change Area/ }));
    fireEvent.change(screen.getByDisplayValue("Area"), { target: { value: "Area of town" } });

    table[PATH] = notes("d2", "Area", "Budget");
    await reread(client);
    expect(screen.getByDisplayValue("Area of town")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const load = await screen.findByRole("button", { name: "Load the current list" });
    const sent = calls.find((c) => c.method === "PUT" && c.path === PATH);
    expect(JSON.parse(sent!.body!).expected_digest).toBe("d1");
    fireEvent.click(load);
    expect(await screen.findByRole("button", { name: /^Change Budget/ })).toBeTruthy();
    expect(screen.queryByDisplayValue("Area of town")).toBeNull();
  });

  it("takes a list changed elsewhere at once when nothing is being typed", async () => {
    const table: Record<string, unknown> = { "/v1/me": OWNER, [PATH]: notes("d1", "Area") };
    const client = oneClient();
    await renderClientPage(
      <JobNotes kind="line" jobId="l1" canWrite takeEffect={() => "From its next call."} />,
      table as Routes,
      "acme",
      client,
    );
    expect(await screen.findByRole("button", { name: /^Change Area/ })).toBeTruthy();
    table[PATH] = notes("d2", "Area", "Budget");
    await reread(client);
    expect(await screen.findByRole("button", { name: /^Change Budget/ })).toBeTruthy();
  });
});

describe("what callers will ask", () => {
  it("keeps the question being answered when a call moves another one up", async () => {
    const table: Record<string, unknown> = {
      "/v1/me": OWNER,
      "/v1/teach/questions": listOf(question("a", 5), question("b", 4), question("c", 3)),
    };
    const client = oneClient();
    await renderClientPage(<AnswersBeforeStart slug="acme" />, table as Routes, "acme", client);
    fireEvent.click((await screen.findAllByRole("button", { name: /^Answer: / }))[2]!);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "It is free." } });

    table["/v1/teach/questions"] = listOf(question("new", 9), question("a", 5), question("b", 4), question("c", 3));
    await reread(client);
    expect(await screen.findByRole("link", { name: "See all 4 questions" })).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("It is free.");

    // One answered elsewhere makes room for the next.
    table["/v1/teach/questions"] = listOf(question("new", 9), question("b", 4), question("c", 3));
    await reread(client);
    expect(await screen.findByText("Question new?")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("It is free.");
  });
});

describe("a look-up through the business's own address, with no key", () => {
  it("is whole, on its row and on its page", async () => {
    expect(toolProblem(LOOK_UP, [])).toBeNull();
    expect(toolProblem({ ...LOOK_UP, provider: "zoho" }, [])).toBe("Not connected");
    await renderClientPage(
      <Panel />,
      actionRoutes({ [ACTIONS]: settings({ tools: [LOOK_UP] }), [`${ACTIONS}/tool-1/log`]: [] }) as Routes,
    );
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Know who is calling" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Details Know who is calling" }));
    expect(await screen.findByRole("dialog", { name: "Know who is calling" })).toBeTruthy();
    expect(screen.queryByText(/Not connected/)).toBeNull();
    expect(screen.queryByText(/won't work until fixed/)).toBeNull();
  });
});

describe("the note after a booking is saved", () => {
  it("is gone when booking is opened again later", async () => {
    const half = (id: string, operation: string): ActionSetup => ({
      ...unusedSetup,
      id,
      name: operation === "check" ? "find_free_times" : "book_the_time",
      description: "Only offer and book times between 9 am and 6 pm India time on Mon to Sat.",
      kind: "calendar",
      provider: "google",
      credential_id: "cred-g",
      params: [],
      config: { operation, duration_min: 60, calendar_id: "primary" },
    });
    const held = [half("s-check", "check"), half("s-book", "book")];
    const saved = { changed_agents: 1, kept: ["Anjali"], switched_off: [] };
    await renderClientPage(
      <Shared />,
      actionRoutes({
        [SETUPS]: held,
        "/v1/integrations/credentials": [
          {
            id: "cred-g",
            kind: "google_calendar",
            label: "shop@example.in",
            last_four: "e.in",
            non_secret: null,
            version: 1,
            created_at: "2026-09-01T04:00:00Z",
            updated_at: "2026-09-01T04:00:00Z",
          },
        ],
        [`PUT ${SETUPS}/s-check`]: { ...held[0], ...saved },
        [`PUT ${SETUPS}/s-book`]: { ...held[1], ...saved },
      }) as Routes,
    );
    const open = async () => fireEvent.click(await screen.findByRole("button", { name: "Open Take bookings" }));
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Anjali kept the old settings/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /^Close/ })[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await open();
    expect(await screen.findByText("Agents that may use it")).toBeTruthy();
    expect(screen.queryByText(/Anjali kept the old settings/)).toBeNull();
  });
});

describe("a row with a Connect button", () => {
  it("never stretches the hidden status line beside its button, which dragged the whole page sideways", async () => {
    const crm: ActionTool = { ...LOOK_UP, kind: "crm", provider: "zoho", name: "save_to_crm", config: { module: "Leads", fields: [] } };
    await renderClientPage(<Panel />, actionRoutes({ [ACTIONS]: settings({ tools: [crm] }) }) as Routes);
    const button = await screen.findByRole("button", { name: /^Connect the account for/ });
    const stretched = button.parentElement!.className.split(" ").filter((c) => c.endsWith(":w-full"));
    expect(stretched).toEqual([]);
    expect(button.parentElement!.querySelector(":scope > .sr-only")).toBeTruthy();
  });
});

describe("live updates", () => {
  it("re-read the connected accounts and their uses when a connection or a message switch changes", () => {
    expect(TOPIC_FAMILIES.integrations).toContain("actions");
    expect(TOPIC_FAMILIES.account).toContain("actions");
  });
});
