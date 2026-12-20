import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import BalancesPage from "@/app/admin/balances/page";
import { BalancesHomeCard, BalancesStrip } from "@/components/admin/balances";
import { WARNINGS_PATH, type AdminWarnings } from "@/lib/api/adminWarnings";
import { BALANCES_PATH, type Balances, type ServiceBalance } from "@/lib/api/balances";

import { renderAdminRoute } from "./adminRoute";

/**
 * Balances (D-1169). What matters: "not known" is never read as fine, the worst is said first, a
 * failed read is not silence, and an admin who may not see the figures can still set how they are
 * warned.
 */

const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-8888-7000-8000-0000000000a2",
  role: "superadmin",
  permissions: ["ops:manage", "admin:tenants", "org:read"],
};
const OPERATOR: AdminMe = { ...ME, role: "operator", permissions: ["admin:tenants", "org:read"] };
const LEVELS = { low_days: 7, very_low_days: 2, low_inr: "500.00", very_low_inr: "150.00" };

function service(over: Partial<ServiceBalance>): ServiceBalance {
  return {
    key: "gemini",
    name: "Google Gemini",
    kind: "money",
    in_use: true,
    needed_for_calls: true,
    stops: "Every call stops.",
    state: "fine",
    state_since: "2026-12-20T05:00:00Z",
    why: null,
    known_by: "estimate",
    known_how: "Our estimate: the last top-up you typed, less what we spent since.",
    as_of: "2026-12-20T10:00:00Z",
    left_inr: "2140.00",
    left_text: "About ₹2,140",
    allowance: null,
    date: null,
    pace_inr_per_day: "44.10",
    days_left: "48.5",
    levels: { ...LEVELS, own: false },
    pay_url: "https://billing.example.com",
    pay_label: "Open their billing",
    can_type: ["balance", "top_up"],
    type_what: null,
    setup: null,
    read_failed_at: null,
    typed: null,
    warning: null,
    ...over,
  };
}

const UNKNOWN: Partial<ServiceBalance> = {
  key: "server",
  name: "Our server",
  kind: "date",
  state: "not_known",
  known_by: "nothing",
  as_of: null,
  left_inr: null,
  left_text: null,
  days_left: null,
  pace_inr_per_day: null,
  can_type: ["date"],
  type_what: "The day it must be paid again.",
};

function balances(services: ServiceBalance[], over: Partial<Balances> = {}): Balances {
  const count = (state: ServiceBalance["state"]) => services.filter((s) => s.in_use && s.state === state).length;
  return {
    calls_stopped: null,
    counts: {
      fine: count("fine"),
      low: count("low"),
      very_low: count("very_low"),
      out: count("out"),
      not_known: count("not_known"),
    },
    levels: LEVELS,
    services,
    ...over,
  };
}

const MESSAGES: AdminWarnings["whatsapp"]["messages"] = (["service_low", "service_fine", "admin_code"] as const).map(
  (key) => ({
    key,
    name: `whyb_${key}_v1`,
    header: key === "admin_code" ? null : "A service needs attention",
    body: key === "admin_code" ? null : "*Service:* {{1}}",
    footer: null,
    button: null,
    status: "approved" as const,
  }),
);

function warnings(over: Partial<AdminWarnings> = {}, whatsapp: Partial<AdminWarnings["whatsapp"]> = {}): AdminWarnings {
  return {
    email: "asha@example.com",
    email_on: true,
    whatsapp_on: false,
    number_masked: null,
    number_confirmed: false,
    code_waiting: false,
    told_by_email: 2,
    told_by_whatsapp: 0,
    last_email: null,
    last_whatsapp: null,
    whatsapp: {
      state: "ready",
      missing: [],
      number_connected: true,
      unread: false,
      checked_at: null,
      messages: MESSAGES,
      ...whatsapp,
    },
    ...over,
  };
}

const routes = (data: unknown, more: Record<string, unknown> = {}, me: AdminMe = ME) => ({
  [ADMIN_ME_PATH]: me,
  [BALANCES_PATH]: data,
  [WARNINGS_PATH]: warnings(),
  ...more,
});
const FAILS = () => new Response("{}", { status: 500 });
const details = (name = "Google Gemini") => screen.findByRole("button", { name: `Details of ${name}` });

describe("the balances page", () => {
  it("leads with the worst service a call needs, and says where the figure comes from", async () => {
    const low = service({ state: "very_low", left_text: "About ₹88", days_left: "1.9" });
    await renderAdminRoute(<BalancesPage />, routes(balances([low, service(UNKNOWN)])));
    expect(await screen.findByText("Calls may stop soon.")).toBeTruthy();
    const table = screen.getByRole("table", { name: "Outside services" });
    expect(within(table).getAllByText("Very low").length).toBeGreaterThan(0);
    expect(within(table).getByText("About ₹88")).toBeTruthy();
    expect(within(table).getByText(/^Our estimate, /)).toBeTruthy();
    const pay = within(table).getAllByRole("link", { name: /^Pay\. Open their billing/ })[0]!;
    expect(pay.getAttribute("target")).toBe("_blank");
  });

  it("never calls what it does not know fine", async () => {
    await renderAdminRoute(<BalancesPage />, routes(balances([service(UNKNOWN)])));
    expect(await screen.findByText("We cannot say.")).toBeTruthy();
    expect(screen.queryByText("Fine")).toBeNull();
    expect(screen.queryByText("Nothing is running out.")).toBeNull();
  });

  it("says that calls have stopped, since when, and what they wait for", async () => {
    const out = service({ state: "out", why: "credit", left_text: "Nothing left", days_left: "0" });
    await renderAdminRoute(
      <BalancesPage />,
      routes(balances([out], { calls_stopped: { since: "2026-12-20T10:41:00Z", services: ["gemini"] } })),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("once Google Gemini is put right");
    expect(screen.getByText("Calls have stopped.")).toBeTruthy();
  });

  it("says a refused key is a key, not money", async () => {
    await renderAdminRoute(<BalancesPage />, routes(balances([service({ state: "out", why: "key_refused" })])));
    expect((await screen.findAllByText("Key refused")).length).toBeGreaterThan(0);
  });

  it("says a failed page does not mean they are fine", async () => {
    await renderAdminRoute(<BalancesPage />, routes(FAILS));
    expect(await screen.findByText(/Balances could not be read/)).toBeTruthy();
    expect(screen.getByText(/does not mean they are fine/)).toBeTruthy();
  });

  it("keeps the last good figure, and its age, when a service cannot be read", async () => {
    const stale = service({ known_by: "read", left_text: "₹8,420", read_failed_at: "2026-12-20T11:00:00Z" });
    await renderAdminRoute(<BalancesPage />, routes(balances([stale])));
    expect(await screen.findByText("₹8,420")).toBeTruthy();
    expect(screen.getByText("Could not be read.").parentElement!.textContent).toMatch(/From 20 Dec/);
  });

  it("offers one button for a service not set up, with its steps, its one key field and its address", async () => {
    const unset = service({
      ...UNKNOWN,
      key: "sarvam",
      name: "Sarvam",
      setup: {
        steps: ["Open Sarvam, then API keys."],
        credential: "sarvam_voice_api_key",
        setting: null,
        webhook_url: "https://api.example.com/hooks/v1/x",
      },
    });
    await renderAdminRoute(<BalancesPage />, routes(balances([unset])));
    fireEvent.click(await screen.findByRole("button", { name: "Set up Sarvam" }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("Open Sarvam, then API keys.")).toBeTruthy();
    expect(within(drawer).getByText("https://api.example.com/hooks/v1/x")).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: /Copy webhook address/ })).toBeTruthy();
    const field = within(drawer).getByRole("link", { name: "Open the field for its key" });
    expect(field.getAttribute("href")).toContain("credential=sarvam_voice_api_key");
    expect(screen.queryByRole("button", { name: "Details of Sarvam" })).toBeNull();
  });

  it("records a top-up with its day from the drawer", async () => {
    const path = `${BALANCES_PATH}/gemini/entries`;
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([service({})]), { [`POST ${path}`]: service({}) }),
    );
    fireEvent.click(await details());
    const drawer = await screen.findByRole("dialog");
    fireEvent.click(within(drawer).getByRole("radio", { name: "Top-up" }));
    fireEvent.change(within(drawer).getByLabelText("Credit that landed, without tax"), { target: { value: "1000" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === path)).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.method === "POST" && c.path === path)!.body!) as Record<string, string>;
    expect(sent.kind).toBe("top_up");
    expect(sent.amount_inr).toMatch(/^1000(\.00)?$/);
    expect(sent.on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("offers to stop the daily reminder while one is running", async () => {
    const warned = service({ state: "very_low", warning: { id: "w1", acknowledged_at: null, acknowledged_by: null } });
    const path = `${BALANCES_PATH}/warnings/w1/acknowledge`;
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([warned]), { [`POST ${path}`]: warned }),
    );
    fireEvent.click(await details());
    fireEvent.click(await screen.findByRole("button", { name: "Stop daily reminders" }));
    await waitFor(() => expect(calls.some((c) => c.path === path)).toBe(true));
  });

  it("lets an admin who may not see the figures set their own warnings", async () => {
    const { calls } = await renderAdminRoute(<BalancesPage />, routes(balances([]), {}, OPERATOR));
    expect(await screen.findByRole("switch", { name: "Warn me by email" })).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(calls.some((c) => c.path === BALANCES_PATH)).toBe(false);
  });
});

describe("how I am warned", () => {
  it("adds a number and confirms it with the code", async () => {
    const number_masked = "+91 ••••• ••345";
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), {
        [`POST ${WARNINGS_PATH}/number`]: warnings({ number_masked, code_waiting: true }),
        [`POST ${WARNINGS_PATH}/number/confirm`]: warnings({ number_masked, number_confirmed: true, whatsapp_on: true }),
      }),
    );
    fireEvent.change(await screen.findByLabelText("Your WhatsApp number"), { target: { value: "9000012345" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code from WhatsApp"), { target: { value: "123456" } });
    const on = await screen.findByRole("switch", { name: "Warn me by WhatsApp" });
    expect((on as HTMLInputElement).checked).toBe(true);
    expect(JSON.parse(calls.find((c) => c.path.endsWith("/number/confirm"))!.body!)).toEqual({ code: "123456" });
  });

  it("says WhatsApp is waiting for Meta, and asks for no number until then", async () => {
    const messages = MESSAGES.map((m) => ({ ...m, status: "waiting" as const }));
    await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), { [WARNINGS_PATH]: warnings({}, { state: "waiting", messages }) }),
    );
    expect((await screen.findAllByText("Waiting for Meta")).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Your WhatsApp number")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send to Meta" })).toBeNull();
  });

  it("sends the messages to Meta", async () => {
    const messages = MESSAGES.map((m) => ({ ...m, status: "not_sent" as const }));
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), {
        [WARNINGS_PATH]: warnings({}, { state: "not_sent", messages }),
        [`POST ${WARNINGS_PATH}/templates`]: warnings().whatsapp,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Send to Meta" }));
    await waitFor(() => expect(calls.some((c) => c.path === `${WARNINGS_PATH}/templates`)).toBe(true));
  });

  it("links each missing setting to its one place", async () => {
    await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), {
        [WARNINGS_PATH]: warnings({}, { state: "not_set_up", missing: ["whatsapp_cloud_account_id"] }),
      }),
    );
    const link = await screen.findByRole("link", { name: "Fill in WhatsApp business account ID" });
    expect(link.getAttribute("href")).toContain("setting=whatsapp_cloud_account_id");
  });

  it("says when the last warning did not arrive", async () => {
    const last_email = { at: "2026-12-20T10:00:00Z", state: "failed" as const };
    await renderAdminRoute(<BalancesPage />, routes(balances([]), { [WARNINGS_PATH]: warnings({ last_email }) }));
    expect(await screen.findByText(/^Last warning did not arrive, 20 Dec/)).toBeTruthy();
  });

  it("says what became of a test", async () => {
    await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), { [`POST ${WARNINGS_PATH}/test`]: { email: "sent", whatsapp: "waiting_for_meta" } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Send me a test" }));
    expect(await screen.findByText("Email sent. WhatsApp is waiting for Meta.")).toBeTruthy();
  });
});

describe("outside the page", () => {
  it("is one quiet line on the home while nothing runs out", async () => {
    await renderAdminRoute(<BalancesHomeCard />, routes(balances([service({}), service(UNKNOWN)])));
    expect(await screen.findByText(/No service is running out\. 1 not known\./)).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("names the worst three on the home and counts the rest", async () => {
    const low = ["a", "b", "c", "d"].map((key) => service({ key, name: `Service ${key}`, state: "low" }));
    await renderAdminRoute(<BalancesHomeCard />, routes(balances(low)));
    expect(await screen.findByText("And 1 more.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Running low" })).toBeTruthy();
  });

  it("does not fall silent on the home when the read fails", async () => {
    await renderAdminRoute(<BalancesHomeCard />, routes(FAILS));
    expect(await screen.findByText("Balances could not be read.")).toBeTruthy();
  });

  it("puts a strip over the console only when calls are at risk", async () => {
    await renderAdminRoute(<BalancesStrip />, routes(balances([service({ state: "out", why: "credit" })])));
    expect((await screen.findByRole("status")).textContent).toContain("Google Gemini has run out.");
    cleanup();
    const { calls } = await renderAdminRoute(
      <BalancesStrip />,
      routes(balances([service({ state: "out", needed_for_calls: false })])),
    );
    await waitFor(() => expect(calls.some((c) => c.path === BALANCES_PATH)).toBe(true));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
