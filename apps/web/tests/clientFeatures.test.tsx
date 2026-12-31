import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import { ADMIN_NAV } from "@/app/admin/adminNav";
import { FeaturesScreen } from "@/app/admin/ops/features/FeaturesScreen";
import { featureHref, featuresFound, fieldsIn, foundHref, servedSections } from "@/app/admin/ops/config/configSections";
import { ToastProvider } from "@/components/arc/toast";
import type { ClientFeatures } from "@/lib/api/clientFeatures";
import { OPS_CONFIG_PATH, type ConfigField, type ConfigList, type ConfigValue } from "@/lib/api/opsConfig";

import { expectNoA11yViolations } from "./a11y";
import SERVED from "./fixtures/clientFeatures.json";
import { OPS_CONFIG_SECTIONS } from "./fixtures/opsConfig";
import { problem, renderAdminPage, type ApiCall, type Routes } from "./harness";

/**
 * CLIENT FEATURES (D-1403). `fixtures/clientFeatures.json` is what the server answered: the page's own
 * read, and the fields of `GET /v1/ops/config` it names.
 */

const FEATURES: ClientFeatures = SERVED.features;
const FIELDS: ConfigField[] = SERVED.fields;
const FEATURES_PATH = "/v1/ops/client-features";
const BOSS = { user_id: "admin_1", realm: "admin", role: "superadmin", permissions: ["platform:config"], email: null };

type Over = Record<string, Partial<ConfigField>>;

function config(over: Over = {}): ConfigList {
  return {
    bootstrap: [],
    config_changed_at: null,
    config_version: 1,
    fields: FIELDS.map((field) => ({ ...field, ...over[field.key] })),
    never_loaded: false,
    sections: OPS_CONFIG_SECTIONS,
    stale: false,
  };
}

const used = (id: string, by: number | null): ClientFeatures => ({
  ...FEATURES,
  groups: FEATURES.groups.map((group) => ({
    ...group,
    features: group.features.map((feature) => (feature.id === id ? { ...feature, used_by: by } : feature)),
  })),
});

async function show(over: Over = {}, routes: Routes = {}, features: ClientFeatures = FEATURES) {
  const result = renderAdminPage(
    <ToastProvider>
      <FeaturesScreen />
    </ToastProvider>,
    { [ADMIN_ME_PATH]: BOSS, [FEATURES_PATH]: features, [OPS_CONFIG_PATH]: config(over), ...routes },
  );
  await screen.findByRole("heading", { name: "Bookings" });
  return result;
}

const row = (name: string) => within(screen.getByRole("heading", { name }).closest("li")!);
const toggle = (name: string) => screen.getByRole("switch", { name }) as HTMLInputElement;
const press = async (button: HTMLElement) => {
  await act(async () => {
    fireEvent.click(button);
  });
};
const writes = (calls: ApiCall[]) =>
  calls.filter((call) => call.method === "PUT").map((call) => [call.path.replace(`${OPS_CONFIG_PATH}/`, ""), JSON.parse(call.body!)]);
const written = (key: string, value: ConfigValue) => ({
  key,
  previous: null,
  field: { ...config().fields.find((field) => field.key === key)!, value, source: "db" },
  config_version: 2,
  recorded: true,
  etag: '"1"',
  live_apply_run_id: null,
});

describe("the page", () => {
  it("has every feature under its group, with its switch and who uses it", async () => {
    const { container } = await show({}, {}, used("bookings", 1));
    expect(screen.getAllByRole("heading", { level: 2 }).map((each) => each.textContent)).toEqual(["Bookings", "Calls", "Campaigns", "WhatsApp"]);
    expect(screen.getAllByRole("switch")).toHaveLength(12);
    expect(toggle("Bookings page").checked).toBe(true);
    expect(row("Bookings page").getByText("Used by 1 client")).toBeTruthy();
    expect(row("Reminder before the time").getByText("Used by 0 clients")).toBeTruthy();
    expect(toggle("Keep the WhatsApp Business app").checked).toBe(false);
    expect(row("Keep the WhatsApp Business app").getByText("Off for everyone")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Starting values: / })).toHaveLength(7);
    await expectNoA11yViolations(container, "client features");
  });

  it("never shows a count that was not made", async () => {
    await show({}, {}, used("bookings", null));
    expect(row("Bookings page").getByText("Not counted yet")).toBeTruthy();
  });

  it("says what is missing before lookups can be on, and does not take the press", async () => {
    await show();
    const web = row("Facts from the web during a call");
    expect(web.getByText(/^Before it can be on: Save the key/)).toBeTruthy();
    expect(toggle("Facts from the web during a call").disabled).toBe(true);
    expect(web.getByRole("link", { name: "Set it up" }).getAttribute("href")).toBe("/admin/ops/config?section=public-lookups&setting=public_lookup_enabled");
  });

  it.each([
    [null, false, "Off for everyone"],
    ["all", true, "Used by 0 clients"],
    ["0192f0aa-0000-7000-8000-000000000001", true, "Only chosen clients"],
  ])("reads the clients of urgent callers: %s", async (value, on, words) => {
    await show({ urgent_hand_over_for: { value } });
    expect(toggle("Urgent callers").checked).toBe(on);
    expect(row("Urgent callers").getByText(words)).toBeTruthy();
  });

  it("asks a refused admin for nothing", async () => {
    const { calls } = renderAdminPage(<FeaturesScreen />, { [ADMIN_ME_PATH]: { ...BOSS, role: "operator", permissions: ["admin:tenants"] } });
    expect(await screen.findByText(/platform:config|super admin|Your admin/i)).toBeTruthy();
    expect(calls.map((call) => call.path)).not.toContain(FEATURES_PATH);
  });

  it("says so when it did not load, with a way to ask again", async () => {
    renderAdminPage(<FeaturesScreen />, { [ADMIN_ME_PATH]: BOSS, [FEATURES_PATH]: problem(500), [OPS_CONFIG_PATH]: config() });
    expect(await screen.findByText("What clients can use did not load.")).toBeTruthy();
  });
});

describe("a switch", () => {
  it("moves nothing until it is confirmed with a reason, then is an ordinary setting's write", async () => {
    const { calls } = await show({}, { [`PUT ${OPS_CONFIG_PATH}/client_bookings_on`]: written("client_bookings_on", false) }, used("bookings", 3));
    fireEvent.click(toggle("Bookings page"));
    const drawer = within(await screen.findByRole("dialog", { name: "Switch off: Bookings page" }));
    expect(drawer.getByText(/^3 clients used it in the last 30 days\. Off stops it for every client at once/)).toBeTruthy();
    expect(toggle("Bookings page").checked).toBe(true);
    const save = drawer.getByRole("button", { name: "Save change" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(drawer.getByRole("button", { name: "Planned change" }));
    await press(save);
    expect(writes(calls)).toEqual([["client_bookings_on", { value: false, reason: "Planned change" }]]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The list still says On until the platform has it: the row shows what was saved.
    expect(toggle("Bookings page").checked).toBe(false);
  });

  it("gives urgent callers to every client, and takes them from all", async () => {
    const path = `PUT ${OPS_CONFIG_PATH}/urgent_hand_over_for`;
    const clients = { "/v1/admin/tenants?sort=name": { rows: [], total: 0 } };
    const { calls, unmount } = await show({ urgent_hand_over_for: { value: null } }, { [path]: written("urgent_hand_over_for", "all"), ...clients });
    fireEvent.click(toggle("Urgent callers"));
    const on = within(await screen.findByRole("dialog"));
    fireEvent.click(on.getByRole("button", { name: "Planned change" }));
    await press(on.getByRole("button", { name: "Save change" }));
    expect(writes(calls)).toEqual([["urgent_hand_over_for", { value: "all", reason: "Planned change" }]]);
    unmount();

    const again = await show({ urgent_hand_over_for: { value: "0192f0aa-0000-7000-8000-000000000001", source: "db" } }, { [path]: written("urgent_hand_over_for", null), ...clients });
    fireEvent.click(toggle("Urgent callers"));
    const off = within(await screen.findByRole("dialog"));
    expect(off.getByText(/The clients chosen now are taken off\.$/)).toBeTruthy();
    fireEvent.click(off.getByRole("button", { name: "Planned change" }));
    await press(off.getByRole("button", { name: "Save change" }));
    expect(writes(again.calls)).toEqual([["urgent_hand_over_for", { value: null, reason: "Planned change" }]]);
  });

  it("is shut where the server's environment holds it", async () => {
    await show({ client_bookings_on: { editable: false, source: "env" } });
    expect(toggle("Bookings page").disabled).toBe(true);
    expect(row("Bookings page").getByText(/server's environment/)).toBeTruthy();
  });
});

describe("the starting values", () => {
  const open = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: `Starting values: ${name}` }));
    return within(await screen.findByRole("dialog", { name }));
  };
  const labels = (inside: ReturnType<typeof within>) =>
    inside.getAllByRole("combobox").map((box: HTMLElement) => (box as HTMLSelectElement).labels![0]!.textContent);
  const choose = (inside: ReturnType<typeof within>, name: string, value: string) => fireEvent.change(inside.getByLabelText(name), { target: { value } });

  it("asks only for what the choices above it use", async () => {
    await show();
    const drawer = await open("Reminder before the time");
    expect(labels(drawer)).toEqual(["Starts as", "Remind them by", "Before the time", "If that is too early", "No answer? Call again", "After"]);
    expect((drawer.getByLabelText("If that is too early") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Evening before, 7 pm");
    choose(drawer, "No answer? Call again", "0");
    expect(labels(drawer)).not.toContain("After");
    choose(drawer, "Remind them by", "both");
    expect(labels(drawer)).toContain("No reply? Call after");
    choose(drawer, "Remind them by", "whatsapp");
    expect(labels(drawer)).toEqual(["Starts as", "Remind them by", "Before the time", "If that is too early"]);
  });

  it("saves each change over the value it was picked against, with one reason", async () => {
    const { calls } = await show(
      {},
      {
        [`PUT ${OPS_CONFIG_PATH}/appointment_reminder_minutes`]: written("appointment_reminder_minutes", 60),
        [`PUT ${OPS_CONFIG_PATH}/appointment_reminder_by`]: written("appointment_reminder_by", "whatsapp"),
      },
    );
    const drawer = await open("Reminder before the time");
    choose(drawer, "Before the time", "60");
    // Under a choice that then took it off the page: not a change any more.
    choose(drawer, "No answer? Call again", "3");
    choose(drawer, "Remind them by", "whatsapp");
    const save = drawer.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(drawer.getByRole("button", { name: "Planned change" }));
    await press(save);
    expect(writes(calls)).toEqual([
      ["appointment_reminder_by", { value: "whatsapp", reason: "Planned change" }],
      ["appointment_reminder_minutes", { value: 60, reason: "Planned change" }],
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps what is not saved, and says why, when one is refused", async () => {
    const { calls } = await show(
      {},
      {
        [`PUT ${OPS_CONFIG_PATH}/appointment_late_on`]: written("appointment_late_on", true),
        [`PUT ${OPS_CONFIG_PATH}/appointment_late_minutes`]: problem(422, { title: "That value was refused" }),
      },
    );
    const drawer = await open("If they do not come");
    choose(drawer, "Starts as", "true");
    choose(drawer, "After the time", "30");
    fireEvent.click(drawer.getByRole("button", { name: "Planned change" }));
    await press(drawer.getByRole("button", { name: "Save" }));
    expect(await drawer.findByText(/That value was refused/)).toBeTruthy();
    expect((drawer.getByLabelText("After the time") as HTMLSelectElement).value).toBe("30");
    await press(drawer.getByRole("button", { name: /Save|Try again/ }));
    expect(writes(calls).map(([key]) => key)).toEqual(["appointment_late_on", "appointment_late_minutes", "appointment_late_minutes"]);
  });

  it("writes over nobody: a value somebody else changed is looked at first", async () => {
    const { client, calls } = await show();
    const drawer = await open("If they do not come");
    choose(drawer, "After the time", "30");
    act(() => {
      client.setQueryData(["admin", "ops", "config"], config({ appointment_late_minutes: { value: 60, etag: '"9"', source: "db", updated_by: "Super Admin" } }));
    });
    expect(await drawer.findByText("Someone changed these first")).toBeTruthy();
    expect((drawer.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(drawer.getByRole("button", { name: "Show theirs" }));
    expect((drawer.getByLabelText("After the time") as HTMLSelectElement).value).toBe("60");
    expect(drawer.getByText(/^Changed by Super Admin/)).toBeTruthy();
    expect(writes(calls)).toEqual([]);
  });
});

describe("the way there", () => {
  it("is the first tab of Settings, hidden from whom Configuration is", () => {
    const settings = ADMIN_NAV.find((group) => group.heading === "Settings")!;
    const [first, second] = settings.items;
    expect([first!.href, first!.label]).toEqual(["/admin/ops/features", "Client features"]);
    expect([first!.permission, first!.hideUnlessAllowed]).toEqual([second!.permission, second!.hideUnlessAllowed]);
  });

  it("is found from Configuration, which does not show these settings any more", () => {
    const list = config();
    const shown = servedSections(list).flatMap((section) => fieldsIn(section, list)).map((field) => field.key);
    // What more there is to these two is set there: which clients, and what lookups need and cost.
    expect(shown).toEqual(["urgent_hand_over_for", "public_lookup_enabled"]);
    const search = (query: string) => featuresFound(list, { query, changedOnly: false }).map((field) => field.key);
    expect(search("whatsapp when they book")).toContain("appointment_booked_message_on");
    expect(search("client_bookings_on")).toEqual(["client_bookings_on"]);
    expect(foundHref("appointment_tries", list)).toBe("/admin/ops/features?setting=appointment_tries");
  });

  it("opens the drawer that holds the setting a link asked for", async () => {
    window.history.replaceState({}, "", featureHref("appointment_after_days"));
    await show();
    expect(await screen.findByRole("dialog", { name: "After the visit" })).toBeTruthy();
  });
});
