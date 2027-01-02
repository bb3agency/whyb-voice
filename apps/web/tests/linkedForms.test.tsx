import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { JobForms, formNotes } from "@/app/c/[slug]/campaigns/JobForms";
import { campaignRun, runSentence } from "@/app/c/[slug]/campaigns/campaignProgress";
import { CampaignStatusPill } from "@/app/c/[slug]/campaigns/campaignStatus";
import { FORM_TOOLS } from "@/app/c/[slug]/campaigns/formTools";
import { AddSourceDrawer } from "@/app/c/[slug]/lead-sources/AddSourceDrawer";
import { ToastProvider } from "@/components/arc/toast";
import { useCreateLeadSource } from "@/lib/api/leadSources";
import type { LinkedForm } from "@/lib/api/linkedForms";
import { useClientRealm } from "@/lib/api/session";

import { FIXTURE_CAMPAIGN_ID, progressFixture } from "./campaignFixtures";
import { LEAD_CALLING_DEFAULT } from "./fixtures/leadCalling";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

vi.mock("@/lib/googlePicker", () => ({
  pickSpreadsheet: vi.fn(async () => ({ id: "1AbcdefGhijklmnopQrstuvwxyz", name: "Farm visit sign-up" })),
}));

/** The forms linked to a campaign (D-1416). Every name and number is made up. */

const ME = { ...OWNER_ME, permissions: [...new Set([...OWNER_ME.permissions, "org:manage", "leads:read"])] };
const FORMS = `/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/forms`;

const form = (over: Partial<LinkedForm> = {}): LinkedForm => ({
  id: "f1",
  name: "Farm visit sign-up",
  source: "google_form",
  kind: "google_form",
  active: true,
  entries: 46,
  entries_today: 5,
  last_entry_at: new Date(Date.now() - 12 * 60_000).toISOString(),
  waiting: 0,
  waiting_for_a_day: 0,
  daily_limit: 200,
  late: 0,
  problem: null,
  fields: ["Mobile", "Your name", "Village"],
  mapping: { phone: "Mobile", name: "Your name" },
  ...over,
});

const bodyOf = (call: { body?: string | null } | undefined) => (call?.body ? JSON.parse(call.body) : undefined);

function show(routes: Record<string, unknown> = {}, { status = "running", me = ME }: { status?: string; me?: typeof ME } = {}) {
  return renderClientPage(
    <ToastProvider>
      <JobForms campaignId={FIXTURE_CAMPAIGN_ID} status={status} />
    </ToastProvider>,
    { "/v1/me": me, [FORMS]: { forms: [form()], refusal: null }, ...routes },
  );
}

beforeEach(() => window.localStorage.clear());

describe("the forms of a campaign", () => {
  it("says how many each brought, today too, and when the last one came", async () => {
    await show();
    const row = (await screen.findByText("Farm visit sign-up")).closest("li")!;
    expect(row.textContent).toContain("46");
    expect(row.textContent).toContain("5 today");
    expect(row.textContent).toContain("12 min ago");
  });

  it("says what is out of the ordinary only while it is so", () => {
    expect(formNotes(form({ waiting: 4 }), "running")).toEqual([]);
    expect(formNotes(form({ waiting: 1 }), "paused")).toEqual(["1 person waits until it calls."]);
    expect(formNotes(form({ waiting: 212, waiting_for_a_day: 212 }), "running")).toEqual([
      "212 people wait for the next days: it has had its 200 new people for today.",
    ]);
  });

  it("says in plain words why a form is not read, and leads to whoever was too late", async () => {
    await show({
      [FORMS]: { forms: [form({ problem: "Google is not answering. We keep trying.", late: 2, last_entry_at: null })], refusal: null },
    });
    expect((await screen.findByText("Google is not answering. We keep trying.")).getAttribute("role")).toBe("alert");
    expect(screen.getByText("Not reading")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See who" }).getAttribute("href")).toContain("/attention");
  });

  it("is not there on a campaign that can have none", async () => {
    const { container } = await show({ [FORMS]: { forms: [], refusal: "This campaign plays a message." } });
    await waitFor(() => expect(container.textContent).not.toContain("Loading"));
    expect(screen.queryByText("Linked forms")).toBeNull();
  });

  it("says when the forms did not load, and tries again", async () => {
    await show({ [FORMS]: problem(500, { title: "Broken" }) });
    expect(await screen.findByText("Your linked forms did not load.")).toBeTruthy();
  });

  it("is given back to the account's own calls, which are named", async () => {
    const { calls } = await show({ [`DELETE ${FORMS}/f1`]: null });
    fireEvent.pointerDown(await screen.findByRole("button", { name: /More actions for Farm visit/ }), { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unlink" }));
    const dialog = await screen.findByRole("dialog", { name: /^Unlink/ });
    expect(dialog.textContent).toMatch(/“Call new .+” calls whoever fills it in from now on\./);
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.path === `${FORMS}/f1`)).toBe(true));
  });
});

describe("what a form says after a change", () => {
  it("shows what was saved when its fields are opened again", async () => {
    let saved = form().mapping;
    await show({
      [FORMS]: () => ({ forms: [form({ mapping: saved })], refusal: null }),
      "PUT /v1/lead-sources/f1/mapping": (call: { body: string | null }) => {
        saved = JSON.parse(call.body!).mapping;
        return { id: "f1", mapping: saved };
      },
    });
    const fields = async () => {
      fireEvent.pointerDown(await screen.findByRole("button", { name: /More actions for Farm visit/ }), { button: 0 });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Change what it reads" }));
      return (await screen.findByLabelText("Name")) as HTMLSelectElement;
    };
    fireEvent.change(await fields(), { target: { value: "Village" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
    await waitFor(async () => expect((await fields()).value).toBe("Village"));
  });

  it("says that nobody calls them once it is unlinked, while the account's own calls are off", async () => {
    await show({ "/v1/lead-calling": { ...LEAD_CALLING_DEFAULT, new_leads_follow_up: { id: "u1", name: "Call new leads", status: "paused" } } });
    fireEvent.pointerDown(await screen.findByRole("button", { name: /More actions for Farm visit/ }), { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unlink" }));
    expect(await screen.findByText(/is paused, so whoever fills it in from now on is saved and not called\./)).toBeTruthy();
  });

  it("says why its campaign takes nobody from it, where it does not", async () => {
    await show({ [FORMS]: { forms: [form()], refusal: "This campaign plays a message, so it cannot talk to somebody who asks for a call." } });
    expect(await screen.findByText(/^This campaign plays a message/)).toBeTruthy();
    expect(screen.queryByText("Fill one in, get a call.")).toBeNull();
  });
});

describe("linking one", () => {
  it("links a Google Form by its sheet, with the columns as they were matched and changed", async () => {
    const { calls } = await show({
      "/v1/integrations/credentials": [
        { id: "c1", kind: "google_sheets", label: "Google", last_four: "", non_secret: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", version: 1, in_use: 0 },
      ],
      "POST /v1/integrations/google-sheets/c1/picker": { access_token: "t", developer_key: "k", app_id: "1" },
      [`POST ${FORMS}/google-sheet/read`]: {
        tabs: [
          {
            name: "Form responses 1",
            columns: ["Your name", "Mobile number", "Office number", "Can we call you?", "Village", "Crop"],
            suggestion: { phone: "Mobile number", name: "Your name", consent_field: "Can we call you?" },
          },
        ],
      },
      [`POST ${FORMS}/google-sheet/link`]: { id: "f2" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Link a form" }));
    const drawer = await screen.findByRole("dialog", { name: "Link a form" });
    expect((within(drawer).getByRole("button", { name: "Link it" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await within(drawer).findByRole("button", { name: /Choose a spreadsheet/ }));
    const phone = (await within(drawer).findByLabelText("Phone")) as HTMLSelectElement;
    expect(phone.value).toBe("Mobile number");
    expect(within(drawer).getByText("The agent also knows their Office number, Village and Crop.")).toBeTruthy();
    fireEvent.change(phone, { target: { value: "Office number" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Link it" }));
    await waitFor(() =>
      expect(bodyOf(calls.find((call) => call.path === `${FORMS}/google-sheet/link`))).toEqual({
        credential_id: "c1",
        spreadsheet_id: "1AbcdefGhijklmnopQrstuvwxyz",
        worksheet: "Form responses 1",
        name: "Farm visit sign-up",
        phone: "Office number",
        person: "Your name",
        consent: "Can we call you?",
      }),
    );
  });

  it("gives a website form one address, shown once, and waits for the first entry", async () => {
    await show({
      [FORMS]: { forms: [], refusal: null },
      [`POST ${FORMS}/website`]: { id: "f3", push_path: "/hooks/v1/form/f3?token=abc" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Link a form" }));
    const drawer = await screen.findByRole("dialog", { name: "Link a form" });
    fireEvent.click(within(drawer).getByRole("radio", { name: "Website" }));
    fireEvent.click(await screen.findByRole("button", { name: "Get its address" }));
    expect(await screen.findByText(/\/hooks\/v1\/form\/f3\?token=abc$/)).toBeTruthy();
    expect(screen.getByText("Nothing yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText(/You have not copied the address/)).toBeTruthy();
  });

  it("moves in a source the account has, saying who calls its people now", async () => {
    const { calls } = await show({
      "/v1/lead-sources": {
        secret_header: "X",
        items: [
          {
            id: "s1", source: "indiamart", name: null, campaign_id: null, campaign_name: null, ingest_path: "/x", active: true, mapping: {},
            caller: { agent_id: null, agent_name: null, chosen_by: null, called: true, follow_up_id: "u1", follow_up_name: "Call new farmers" },
            secret_fingerprint: "a", previous_secret_expires_at: null, consent_basis: "inquiry", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
          },
        ],
      },
      [`PUT ${FORMS}/s1`]: null,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Link a form" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Link a form" })).getByRole("radio", { name: "Connected" }));
    expect(await screen.findByText("Now: Call new farmers")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /IndiaMART/ }));
    fireEvent.click(screen.getByRole("button", { name: "Link it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.path === `${FORMS}/s1`)).toBe(true));
  });

  it("is closed to somebody who may not change the account", async () => {
    await show({}, { me: { ...ME, permissions: ["leads:read"] } });
    expect(((await screen.findByRole("button", { name: "Link a form" })) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a campaign that waits for people", () => {
  const waiting = progressFixture({ status: "running", waiting_for_people: true, total: 3, contacts: { connected: 3 } });
  it("says so in its mark, its steps and its one line", () => {
    render(<CampaignStatusPill status="running" waitingForPeople />);
    expect(screen.getByText("Waiting for new people")).toBeTruthy();
    const run = campaignRun(waiting);
    expect(run.steps.at(-1)?.label).toBe("Waiting for new people");
    expect(runSentence(waiting, run)).toBe("Waiting for new people.");
  });
});

function AddSource() {
  const create = useCreateLeadSource(useClientRealm().session);
  return <AddSourceDrawer open onClose={() => {}} create={create} createStatus="idle" canWrite onFinishMeta={() => {}} />;
}

it("asks who calls a new source's people, and sends the campaign that was chosen", async () => {
  const { calls } = await renderClientPage(<AddSource />, {
    "/v1/me": ME,
    "/v1/campaigns": [
      { id: "c9", name: "January camp", status: "running", classification: "service", contacts: 1, connected: 0, launched_at: null, created_at: "2026-12-01T00:00:00Z", unconfirmed: false, waiting_for_people: false },
      { id: "c8", name: "Finished one", status: "completed", classification: "service", contacts: 1, connected: 0, launched_at: null, created_at: "2026-12-01T00:00:00Z", unconfirmed: false, waiting_for_people: false },
    ],
    "POST /v1/lead-sources": { id: "s9", source: "website_form", ingest_path: "/x", secret: "s", secret_header: "X", push_path: null },
  });
  fireEvent.click(await screen.findByRole("radio", { name: "One campaign" }));
  const save = screen.getByRole("button", { name: "Save source" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  const chooser = screen.getByLabelText(/^Campaign/) as HTMLSelectElement;
  await waitFor(() => expect([...chooser.options].map((option) => option.textContent)).toEqual(["Choose one", "January camp"]));
  fireEvent.change(chooser, { target: { value: "c9" } });
  fireEvent.click(save);
  await waitFor(() => expect(bodyOf(calls.find((call) => call.method === "POST" && call.path === "/v1/lead-sources"))).toMatchObject({ campaign_id: "c9" }));
});

it("names every step of every form tool, and no header or code", () => {
  for (const tool of FORM_TOOLS) for (const way of tool.ways) expect(way.steps.length).toBeGreaterThan(1);
  expect(JSON.stringify(FORM_TOOLS)).not.toMatch(/header|payload|JSON|token|endpoint/i);
});
