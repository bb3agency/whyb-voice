import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DraftPeople } from "@/app/c/[slug]/campaigns/DraftPeople";
import { asLists, listLine } from "@/app/c/[slug]/campaigns/PeopleLists";
import { ToastProvider } from "@/components/arc/toast";
import { apiUpload } from "@/lib/api/client";
import type { ContactList, ListPage, ListPerson } from "@/lib/api/contactLists";

import { FIXTURE_CAMPAIGN_ID, contactsFixture, detailRoutes } from "./campaignFixtures";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

// A file goes as a multipart upload (an XMLHttpRequest, not the fetch route table).
vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof import("@/lib/api/client")>()),
  apiUpload: vi.fn(),
}));

/** A campaign's raw lists of people (D-1313): added, checked, put right, added to the campaign, and
 *  the people on it looked after. Every number is made up. */

const ME = { ...OWNER_ME, permissions: [...OWNER_ME.permissions, "leads:write", "leads:dispatch", "calls:read_raw"] };
const LISTS = `/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/lists`;
const PEOPLE = `/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/contacts`;

const list = (over: Partial<ContactList> = {}): ContactList => ({
  id: "l1",
  name: "Expo visitors.xlsx",
  source: "file",
  state: "ready",
  detail: null,
  parts: 1,
  files: 0,
  rows_read: 5,
  pages: null,
  pages_read: null,
  created_at: "2026-12-28T06:00:00Z",
  added_at: null,
  added: 0,
  ready: 2,
  fix: 1,
  left_out: 2,
  ...over,
});

const person = (over: Partial<ListPerson> = {}): ListPerson => ({
  id: "r1",
  phone_e164: "+919900000001",
  written: "9900000001",
  name: "Ravi",
  details: {},
  skipped: {},
  problem: null,
  may_be: [],
  reason: null,
  ...over,
});

const page = (items: ListPerson[], over: Partial<ListPage> = {}): ListPage => ({
  about: list(),
  columns: [
    { name: "Mobile", role: "phone" },
    { name: "Name", role: "name" },
  ],
  items,
  total: items.length,
  reasons: {},
  ...over,
});

/** What a request carried; the harness keeps it as the text that was sent. */
const bodyOf = (call: { body?: string | null } | undefined) => (call?.body ? JSON.parse(call.body) : undefined);

const at = (place: string, extra = "") => `${LISTS}/l1?place=${place}&limit=50&offset=0${extra}`;

function show(routes: Record<string, unknown>, { total = 0 }: { total?: number } = {}) {
  return renderClientPage(
    <ToastProvider>
      <DraftPeople slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} maxAttempts={3} nextTry={(when) => when} canWrite refusal={undefined} total={total} status="draft" />
    </ToastProvider>,
    { ...detailRoutes(), "/v1/me": ME, [LISTS]: { lists: [list()] }, ...routes },
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(apiUpload).mockReset();
});

describe("what a list is made of", () => {
  it("takes photos picked together as one register and every other file as its own list", () => {
    const files = ["a.jpg", "list.xlsx", "b.heic", "old.pdf"].map((name) => new File(["x"], name));
    expect(asLists(files).map((one) => (one.from === "files" ? one.files.map((file) => file.name) : []))).toEqual([
      ["list.xlsx"],
      ["old.pdf"],
      ["a.jpg", "b.heic"],
    ]);
  });

  it("says where a list has got to in one line", () => {
    expect(listLine(list())).toBe("5 rows, 2 ready, 1 to fix");
    expect(listLine(list({ state: "reading", pages: 3, pages_read: 1 }))).toBe("Reading page 2 of 3");
    expect(listLine(list({ state: "failed", detail: "It is empty." }))).toBe("It is empty.");
    expect(listLine(list({ added: 1, added_at: "2026-12-26T06:00:00Z", ready: 0, fix: 0 }))).toBe("1 person added on 26 Dec");
  });
});

describe("adding lists", () => {
  it("sends each file on its own, and says why one was refused without losing the other", async () => {
    vi.mocked(apiUpload).mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce(list());
    await show({ [LISTS]: { lists: [] } });
    const input = await screen.findByLabelText(/lists here|your lists/i, { selector: "input" });
    fireEvent.change(input, { target: { files: [new File(["x"], "one.csv"), new File(["x"], "two.csv")] } });
    await waitFor(() => expect(apiUpload).toHaveBeenCalledTimes(2));
    expect(vi.mocked(apiUpload).mock.calls.map(([, path, form]) => [path, (form as FormData).getAll("files").map((file) => (file as File).name)])).toEqual([
      [`${LISTS}/files`, ["one.csv"]],
      [`${LISTS}/files`, ["two.csv"]],
    ]);
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
  });

  it("takes a paste, and one person straight onto the campaign", async () => {
    const { calls } = await show({
      [`POST ${LISTS}/paste`]: list({ source: "paste" }),
      [`POST ${PEOPLE}`]: { added: 1, malformed: 0, duplicate: 0, foreign: 0 },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Paste" }));
    fireEvent.change(screen.getByLabelText("Names and numbers"), { target: { value: "Ravi 9900000001" } });
    fireEvent.click(screen.getByRole("button", { name: "Add this list" }));
    await waitFor(() => expect(bodyOf(calls.find((call) => call.path === `${LISTS}/paste`))).toEqual({ text: "Ravi 9900000001" }));
    fireEvent.click(await screen.findByRole("button", { name: "One person" }));
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "99000 00002" } });
    fireEvent.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText("Added.")).toBeTruthy();
    expect(bodyOf(calls.find((call) => call.method === "POST" && call.path === PEOPLE))).toEqual({ contacts: [{ phone: "99000 00002" }] });
  });
});

describe("checking a list", () => {
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: "Check list Expo visitors.xlsx" }));

  it("shows only the columns the file has, and the number as it was written", async () => {
    await show({ [at("ready")]: page([person({ written: "ph: 099000 00001" })]) });
    await open();
    const table = await screen.findByRole("table", { name: "People on this list" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toHaveLength(3);
    expect(within(table).getByText("was ph: 099000 00001")).toBeTruthy();
    expect(screen.queryByText(/interested/i)).toBeNull();
  });

  it("says what a column holds, one phone at a time", async () => {
    const { calls } = await show({
      [at("ready")]: page([person()], {
        columns: [
          { name: "Mobile", role: "phone" },
          { name: "Office", role: "detail" },
        ],
      }),
      [`PATCH ${LISTS}/l1`]: list(),
    });
    await open();
    const table = await screen.findByRole("table", { name: "People on this list" });
    fireEvent.change(within(table).getByLabelText("What Office holds"), { target: { value: "phone" } });
    await waitFor(() => expect(bodyOf(calls.find((call) => call.method === "PATCH"))).toEqual({ roles: ["detail", "phone"] }));
  });

  it("lets the phone column be chosen again when the one chosen left nobody ready", async () => {
    const { calls } = await show({
      [at("ready")]: page([], {
        about: list({ ready: 0, fix: 0, left_out: 5 }),
        columns: [
          { name: "Mobile", role: "detail" },
          { name: "Bill no", role: "phone" },
        ],
      }),
      [LISTS]: { lists: [list({ ready: 0, fix: 0, left_out: 5 }), list({ id: "l2", name: "Other.xlsx" })] },
      [`PATCH ${LISTS}/l1`]: list(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "More for Expo visitors.xlsx" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open list" }));
    expect(await screen.findByText("Nobody is ready yet.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("What Mobile holds"), { target: { value: "phone" } });
    await waitFor(() => expect(bodyOf(calls.find((call) => call.method === "PATCH"))).toEqual({ roles: ["phone", "detail"] }));
  });

  it("puts each problem right with its own answer", async () => {
    const { calls } = await show({
      [at("ready")]: page([person()]),
      [at("fix")]: page([
        person({ id: "short", name: "Padma", phone_e164: null, written: "99000 0002", problem: "short" }),
        person({ id: "two", name: "Suresh", phone_e164: null, written: "a / b", problem: "two", may_be: ["+919900000003", "+919900000004"] }),
        person({ id: "land", name: "Kavitha", phone_e164: null, written: "040 2345 6782", problem: "landline", may_be: ["+914023456782"] }),
      ]),
      [`PATCH ${LISTS}/l1/rows/short`]: list(),
      [`PATCH ${LISTS}/l1/rows/two`]: list(),
      [`PATCH ${LISTS}/l1/rows/land`]: list(),
    });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^To fix/ }));
    const phone = await screen.findByLabelText("Phone of Padma");
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.change(phone, { target: { value: "99000 00002" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const sent = (row: string) => bodyOf(calls.find((call) => call.path === `${LISTS}/l1/rows/${row}`));
    await waitFor(() => expect(sent("short")).toEqual({ phone: "99000 00002" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Both" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    await waitFor(() => expect(sent("two")).toEqual({ both: true }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Call it" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Call it" }));
    await waitFor(() => expect(sent("land")).toEqual({ call_landline: true }));
  });

  it("says why people are left out, and adds the ones who are ready", async () => {
    const { calls } = await show({
      [at("ready")]: page([person()]),
      [at("left_out")]: page([], { total: 2, reasons: { twice: 1, do_not_call: 1 } }),
      [`POST ${LISTS}/l1/add`]: { added: 2, about: list({ ready: 0, fix: 0, added: 2 }) },
    });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Left out/ }));
    const why = await screen.findByRole("list", { name: "Why people are left out" });
    expect(within(why).getAllByRole("button").map((button) => button.textContent)).toEqual(["Twice in this list1", "Asked not to be called1"]);
    fireEvent.click(screen.getByRole("button", { name: "Add 2 people" }));
    await waitFor(() => expect(calls.some((call) => call.path === `${LISTS}/l1/add`)).toBe(true));
    expect(await screen.findByRole("list", { name: "Your lists" })).toBeTruthy();
  });
});

describe("the people on the campaign", () => {
  const OTHER = "0192f0aa-2222-7000-8000-000000000009";
  const row = (id: string, name: string, attempts = 0) => ({
    id,
    name,
    phone_e164: "+919900000001",
    outcome: attempts ? ("connected" as const) : ("not_called" as const),
    included: true,
    attempts,
    last_attempt_at: null,
    will_retry: false,
    next_attempt_at: null,
    call_id: null,
    details: { Area: "Uppal" },
    list_id: "l1",
    list_name: "Expo visitors.xlsx",
  });
  const everyone = async (routes: Record<string, unknown> = {}) => {
    const shown = await show(
      {
        [LISTS]: { lists: [list({ added: 2, ready: 0, fix: 0, added_at: "2026-12-26T06:00:00Z" })] },
        [`${PEOPLE}?limit=50&offset=0`]: contactsFixture({ items: [row("p1", "Ravi"), row("p2", "Padma", 1)] as never, total: 2, everyone: 2 }),
        ...routes,
      },
      { total: 2 },
    );
    await screen.findByRole("checkbox", { name: "Pick Ravi" });
    return shown;
  };

  it("moves the people picked, and says who stayed because they were called", async () => {
    const { calls } = await everyone({
      "/v1/campaigns": [{ id: OTHER, name: "Sankranti", status: "draft" }, { id: "ended", name: "Old", status: "completed" }],
      [`POST ${PEOPLE}/move`]: { moved: 1, stayed: 1 },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Pick everyone on this page" }));
    fireEvent.click(screen.getByRole("button", { name: "Other campaign" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Sankranti" });
    expect(within(dialog).queryByRole("option", { name: "Old" })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("To campaign"), { target: { value: OTHER } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() =>
      expect(bodyOf(calls.find((call) => call.path === `${PEOPLE}/move`))).toEqual({ contact_ids: ["p1", "p2"], to_campaign_id: OTHER }),
    );
    // On the message, and in the region a screen reader hears.
    expect((await screen.findAllByText(/1 person moved. 1 already called/)).length).toBeGreaterThan(0);
  });

  it("says that the campaigns did not load, and never offers an empty choice", async () => {
    const { unmount } = await everyone({ "/v1/campaigns": problem(500, { title: "Down", detail: "We could not load this.", code: "internal" }) });
    fireEvent.click(screen.getByRole("checkbox", { name: "Pick Ravi" }));
    fireEvent.click(screen.getByRole("button", { name: "Other campaign" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Your campaigns did not load.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    unmount();

    await everyone({ "/v1/campaigns": [{ id: "ended", name: "Old", status: "completed" }] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Pick Ravi" }));
    fireEvent.click(screen.getByRole("button", { name: "Other campaign" }));
    expect(await screen.findByText("You have no other open campaign to move them to.")).toBeTruthy();
  });

  it("says how many were put back, and not those left out by number", async () => {
    await everyone({
      [`${PEOPLE}?limit=50&offset=0`]: contactsFixture({
        items: [{ ...row("p1", "Ravi"), included: false }, { ...row("p2", "Padma"), included: false }] as never,
        total: 2,
        everyone: 2,
      }),
      [`POST ${PEOPLE}/include`]: { changed: 1 },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Pick everyone on this page" }));
    fireEvent.click(screen.getByRole("button", { name: "Put back" }));
    expect(await screen.findByText(/^1 person put back/)).toBeTruthy();
    expect(screen.queryByText(/2 people put back/)).toBeNull();
  });

  it("corrects a person, and never the number of somebody already called", async () => {
    const { calls } = await everyone({ [`PATCH ${PEOPLE}/p2`]: null });
    fireEvent.click(screen.getByRole("button", { name: "Edit Padma" }));
    expect(screen.getByLabelText("Phone")).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Area"), { target: { value: "Miyapur" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodyOf(calls.find((call) => call.method === "PATCH"))).toEqual({ details: { Area: "Miyapur" } }));
  });
});
