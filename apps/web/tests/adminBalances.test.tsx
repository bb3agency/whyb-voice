import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import BalancesPage from "@/app/admin/balances/page";
import { BalancesHomeCard, BalancesHomeRow, BalancesStrip } from "@/components/admin/balances";
import { WARNINGS_PATH } from "@/lib/api/adminWarnings";
import { BALANCES_PATH } from "@/lib/api/balances";
import { pageMemory } from "@/lib/pageMemory";

import { renderAdminRoute } from "./adminRoute";
import { MESSAGES, UNKNOWN, balances, service, warnings } from "./balancesData";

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

const routes = (data: unknown, more: Record<string, unknown> = {}, me: AdminMe = ME) => ({
  [ADMIN_ME_PATH]: me,
  [BALANCES_PATH]: data,
  [WARNINGS_PATH]: warnings(),
  ...more,
});
const FAILS = () => new Response("{}", { status: 500 });
/** Opens a row by its name and hands back all of it. */
const openRow = async (name = "Google Gemini") => {
  const button = await screen.findByRole("button", { name });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return button.closest("section")!;
};
const WARNED = "Who is warned";
const AT_META = "WhatsApp set-up";

// A row remembers that it was open, per browser.
beforeEach(() => window.localStorage.clear());

describe("the balances page", () => {
  it("leads with the worst service a call needs, and says where the figure comes from", async () => {
    const low = service({ state: "very_low", left_text: "About ₹88", days_left: "1.9" });
    await renderAdminRoute(<BalancesPage />, routes(balances([low, service(UNKNOWN)])));
    expect(await screen.findByText("Calls may stop soon")).toBeTruthy();
    // Folded, the row says how long it lasts and what is left.
    const folded = screen.getByRole("button", { name: "Google Gemini" }).closest("section")!;
    expect(within(folded).getAllByText("About 1 day")[0]!.getAttribute("data-tone")).toBe("stop");
    expect(within(folded).getAllByText("About ₹88").length).toBeGreaterThan(0);
    const row = await openRow();
    expect(within(row).getByText("Very low")).toBeTruthy();
    expect(within(row).getByText("If it runs out: Every call stops.")).toBeTruthy();
    expect(within(row).getByText(/^Our estimate, 20 Dec/)).toBeTruthy();
    expect(within(row).getByRole("link", { name: /^Open their billing/ }).getAttribute("target")).toBe("_blank");
  });

  it("never calls what it does not know fine", async () => {
    await renderAdminRoute(<BalancesPage />, routes(balances([service(UNKNOWN)])));
    expect(await screen.findByText("We cannot say")).toBeTruthy();
    expect(screen.queryByText("Fine")).toBeNull();
    // No tick, and no figure made up.
    const row = screen.getByRole("button", { name: "Our server" }).closest("section")!;
    expect(within(row).queryByRole("img", { name: "Done" })).toBeNull();
    expect(row.textContent).toContain("No figureNot known");
  });

  it("leads with a service calls need that nobody knows about, on the page and on the home card", async () => {
    const unsure = service({ ...UNKNOWN, key: "sarvam", name: "Sarvam", needed_for_calls: true });
    const said = "We do not know what is left at Sarvam. Calls need it.";
    const data = balances([service({}), unsure]);
    await renderAdminRoute(<BalancesPage />, routes(data));
    expect(await screen.findByText(said)).toBeTruthy();
    cleanup();
    await renderAdminRoute(<BalancesHomeCard />, routes(data));
    expect(await screen.findByText(said)).toBeTruthy();
    expect(screen.queryByText(/running out/)).toBeNull();
  });

  it("says nothing over the rows when only a service calls do not need is unknown", async () => {
    const aside = service({ ...UNKNOWN, needed_for_calls: false });
    await renderAdminRoute(<BalancesPage />, routes(balances([service({}), aside])));
    const fine = (await screen.findByRole("button", { name: "Google Gemini" })).closest("section")!;
    expect(within(fine).getByRole("img", { name: "Done" })).toBeTruthy();
    expect(screen.queryByText(/We do not know|We cannot say|may stop/)).toBeNull();
  });

  it("says that calls have stopped, since when, and what they wait for", async () => {
    const out = service({ state: "out", why: "credit", left_text: "Nothing left", days_left: "0" });
    await renderAdminRoute(
      <BalancesPage />,
      routes(balances([out], { calls_stopped: { since: "2026-12-20T10:41:00Z", services: ["gemini"] } })),
    );
    const said = (await screen.findByRole("alert")).textContent;
    expect(said).toContain("Calls have stopped. No calls since 20 Dec");
    expect(said).toContain("Google Gemini has run out.");
    expect(said).toContain("once Google Gemini is put right");
  });

  it("says a refused key is a key, not money", async () => {
    await renderAdminRoute(<BalancesPage />, routes(balances([service({ state: "out", why: "key_refused" })])));
    expect((await screen.findAllByText("Key refused")).length).toBeGreaterThan(0);
  });

  it("says a failed page does not mean they are fine", async () => {
    await renderAdminRoute(<BalancesPage />, routes(FAILS));
    expect(await screen.findByText(/Balances did not load/)).toBeTruthy();
    expect(screen.getByText(/does not mean they are fine/)).toBeTruthy();
  });

  it("keeps the last good figure, and its age, when a service cannot be read", async () => {
    const stale = service({ known_by: "read", left_text: "₹8,420", read_failed_at: "2026-12-20T11:00:00Z" });
    await renderAdminRoute(<BalancesPage />, routes(balances([stale])));
    expect(await screen.findByText(/^₹8,420, last read 20 Dec/)).toBeTruthy();
    expect(screen.getByText("Could not be read", { selector: "[data-pill]" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Done" })).toBeNull();
  });

  it("says a service is not set up, with its steps, its one key field and its address", async () => {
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
    expect((await screen.findAllByText("Set it up", { selector: "[data-pill]" })).length).toBe(1);
    const drawer = await openRow("Sarvam");
    expect(within(drawer).getByText("Open Sarvam, then API keys.")).toBeTruthy();
    expect(drawer.textContent).toContain("https://api.example.com/hooks/v1/x");
    expect(within(drawer).getByRole("button", { name: /Copy webhook address/ })).toBeTruthy();
    const field = within(drawer).getByRole("link", { name: "Open the field for its key" });
    expect(field.getAttribute("href")).toContain("credential=sarvam_voice_api_key");
  });

  it("keeps the services not in use, whole, under one row", async () => {
    const setup = { steps: ["Open Bolna, then API keys."], credential: null, setting: null, webhook_url: null };
    await renderAdminRoute(<BalancesPage />, routes(balances([service({}), service({ ...UNKNOWN, key: "bolna", name: "Bolna", in_use: false, setup })])));
    const row = await openRow("Not in use");
    expect(row.textContent).toContain("1 service");
    fireEvent.click(within(row).getByRole("heading", { name: "Bolna: set it up" }));
    expect(within(row).getByText("Open Bolna, then API keys.")).toBeTruthy();
  });

  it("records a top-up with its day from the drawer", async () => {
    const path = `${BALANCES_PATH}/gemini/entries`;
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([service({})]), { [`POST ${path}`]: service({}) }),
    );
    const drawer = await openRow();
    fireEvent.click(await within(drawer).findByRole("radio", { name: "Top-up" }));
    fireEvent.change(within(drawer).getByLabelText("Credit that landed, without tax"), { target: { value: "1000" } });
    // A typed figure outlives the row being folded.
    fireEvent.click(within(drawer).getByRole("button", { name: "Google Gemini" }));
    await openRow();
    expect((within(drawer).getByLabelText("Credit that landed, without tax") as HTMLInputElement).value).toMatch(/1,?000/);
    fireEvent.click(within(drawer).getByRole("button", { name: "Save the top-up" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === path)).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.method === "POST" && c.path === path)!.body!) as Record<string, string>;
    expect(sent.kind).toBe("top_up");
    expect(sent.amount_inr).toMatch(/^1000(\.00)?$/);
    expect(sent.on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("records an allowance with the day it renews", async () => {
    const path = `${BALANCES_PATH}/cartesia/entries`;
    const plan = service({
      key: "cartesia",
      name: "Cartesia",
      kind: "allowance",
      allowance: { used: "39", limit: "100", unit: "credits", resets_on: "2027-01-05" },
      can_type: ["allowance"],
    });
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([plan]), { [`POST ${path}`]: plan }),
    );
    const drawer = await openRow("Cartesia");
    fireEvent.change(await within(drawer).findByLabelText("A month"), { target: { value: "200" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save the allowance" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === path)).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "POST" && c.path === path)!.body!)).toEqual({
      kind: "allowance",
      limit: "200",
      used: "39",
      on: "2027-01-05",
      note: "",
    });
  });

  it("keeps the renewal day after the first save", async () => {
    const path = `${BALANCES_PATH}/cartesia/entries`;
    const base = { key: "cartesia", name: "Cartesia", kind: "allowance", can_type: ["allowance"] } as const;
    const before = service({ ...base, can_type: ["allowance"], allowance: null });
    const after = service({
      ...base,
      can_type: ["allowance"],
      allowance: { used: "10", limit: "200", unit: "credits", resets_on: "2027-01-05" },
    });
    await renderAdminRoute(<BalancesPage />, routes(balances([before]), { [`POST ${path}`]: after }));
    const drawer = await openRow("Cartesia");
    fireEvent.change(await within(drawer).findByLabelText("A month"), { target: { value: "200" } });
    fireEvent.change(within(drawer).getByLabelText("Used so far"), { target: { value: "10" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save the allowance" }));
    await waitFor(() => expect(within(drawer).getByLabelText(/Renews on/).textContent).toContain("5 Jan 2027"));
  });

  it("offers to stop the daily reminder while one is running", async () => {
    const warned = service({ state: "very_low", warning: { id: "w1", acknowledged_at: null, acknowledged_by: null } });
    const path = `${BALANCES_PATH}/warnings/w1/acknowledge`;
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([warned]), { [`POST ${path}`]: warned }),
    );
    await openRow();
    fireEvent.click(await screen.findByRole("button", { name: "Stop daily reminders" }));
    await waitFor(() => expect(calls.some((c) => c.path === path)).toBe(true));
  });

  it("lets an admin who may not see the figures set their own warnings", async () => {
    const { calls } = await renderAdminRoute(<BalancesPage />, routes(balances([]), {}, OPERATOR));
    await openRow(WARNED);
    expect(await screen.findByRole("switch", { name: "Warn me by email" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Google Gemini" })).toBeNull();
    expect(calls.some((c) => c.path === BALANCES_PATH)).toBe(false);
  });
});

describe("how I am warned", () => {
  it("says on the row who is warned, how and from when", async () => {
    await renderAdminRoute(<BalancesPage />, routes(balances([service({})])));
    expect(await screen.findByText("You, by email, at 7 days")).toBeTruthy();
    cleanup();
    await renderAdminRoute(<BalancesPage />, routes(balances([service({})]), { [WARNINGS_PATH]: warnings({ email_on: false }) }));
    expect(await screen.findByText("You are not warned")).toBeTruthy();
  });

  it("adds a number and confirms it with the code", async () => {
    const number_masked = "+91 ••••• ••345";
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), {
        [`POST ${WARNINGS_PATH}/number`]: warnings({ number_masked, code_waiting: true }),
        [`POST ${WARNINGS_PATH}/number/confirm`]: warnings({ number_masked, number_confirmed: true, whatsapp_on: true }),
      }),
    );
    await openRow(WARNED);
    fireEvent.change(await screen.findByLabelText("Your WhatsApp number"), { target: { value: "9000012345" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code from WhatsApp"), { target: { value: "123456" } });
    const on = await screen.findByRole("switch", { name: "Warn me by WhatsApp" });
    expect((on as HTMLInputElement).checked).toBe(true);
    expect(JSON.parse(calls.find((c) => c.path.endsWith("/number/confirm"))!.body!)).toEqual({ code: "123456" });
  });

  it("asks before it removes a number, which only a new code brings back", async () => {
    const { calls } = await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), {
        [WARNINGS_PATH]: warnings({ number_masked: "+91 ••••• ••345", number_confirmed: true, whatsapp_on: true }),
        [`DELETE ${WARNINGS_PATH}/number`]: warnings(),
      }),
    );
    await openRow(WARNED);
    fireEvent.click(await screen.findByRole("button", { name: "Remove number" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    const dialog = await screen.findByRole("dialog", { name: "Remove your number?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove number" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says once on the page that warnings are not this admin's to change", async () => {
    await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), {}, { ...ME, role: "operator", permissions: ["org:read"] }),
    );
    expect(await screen.findAllByText(/does not have permission/)).toHaveLength(1);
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
    await openRow(AT_META);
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
    const row = await openRow(AT_META);
    expect(row.textContent).toContain("1 setting missing");
    const link = await screen.findByRole("link", { name: "Fill in WhatsApp business account ID" });
    expect(link.getAttribute("href")).toContain("setting=whatsapp_cloud_account_id");
  });

  it("says when the last warning did not arrive", async () => {
    const last_email = { at: "2026-12-20T10:00:00Z", state: "failed" as const };
    await renderAdminRoute(<BalancesPage />, routes(balances([]), { [WARNINGS_PATH]: warnings({ last_email }) }));
    // On the folded row, and with its time inside.
    expect(await screen.findByText("The last one did not arrive")).toBeTruthy();
    expect(await screen.findByText(/^Last warning did not arrive, 20 Dec/)).toBeTruthy();
  });

  it("says what became of a test", async () => {
    await renderAdminRoute(
      <BalancesPage />,
      routes(balances([]), { [`POST ${WARNINGS_PATH}/test`]: { email: "sent", whatsapp: "waiting_for_meta" } }),
    );
    await openRow(WARNED);
    fireEvent.click(await screen.findByRole("button", { name: "Send me a test" }));
    expect(await screen.findByText("Email sent. WhatsApp is waiting for Meta.")).toBeTruthy();
  });
});

describe("outside the page", () => {
  it("is one quiet line on the home while nothing runs out", async () => {
    // Under the clients, and nothing over them.
    const quiet = balances([service({}), service({ ...UNKNOWN, needed_for_calls: false })]);
    await renderAdminRoute(<><BalancesHomeCard /><BalancesHomeRow /></>, routes(quiet));
    const row = await screen.findByRole("link", { name: /No service is running out\. 1 not known\./ });
    expect(row.getAttribute("href")).toBe("/admin/balances");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("names the worst three on the home and counts the rest", async () => {
    const low = ["a", "b", "c", "d"].map((key) => service({ key, name: `Service ${key}`, state: "low" }));
    await renderAdminRoute(<BalancesHomeCard />, routes(balances(low)));
    expect(await screen.findByText("And 1 more.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Running low" })).toBeTruthy();
  });

  it("says on the home which services stopped the calls, and since when", async () => {
    // The service that stopped them may already read as fine: the calls still wait for it.
    await renderAdminRoute(
      <BalancesHomeCard />,
      routes(balances([service({})], { calls_stopped: { since: "2026-12-20T10:41:00Z", services: ["gemini"] } })),
    );
    expect(await screen.findByRole("heading", { name: "Calls have stopped" })).toBeTruthy();
    expect(screen.getByText(/Google Gemini\. No calls since 20 Dec/)).toBeTruthy();
  });

  it("does not fall silent on the home when the read fails", async () => {
    await renderAdminRoute(<BalancesHomeCard />, routes(FAILS));
    expect(await screen.findByText("Balances did not load.")).toBeTruthy();
  });

  it("keeps the place of a warning that stood there last time, and of nothing else", async () => {
    const waits = { [BALANCES_PATH]: () => new Promise<Response>(() => undefined) };
    pageMemory.removeItem("whyb.last.admin.balances.home");
    await renderAdminRoute(<BalancesHomeCard />, routes(null, waits));
    expect(screen.queryByText(/Checking what is left/)).toBeNull();
    cleanup();
    pageMemory.setItem("whyb.last.admin.balances.home", JSON.stringify("stood"));
    await renderAdminRoute(<BalancesHomeCard />, routes(null, waits));
    expect(await screen.findByText(/Checking what is left/)).toBeTruthy();
    pageMemory.removeItem("whyb.last.admin.balances.home");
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

  it("stands at once on the next visit, before the figures are read, and keeps no figure", async () => {
    pageMemory.setItem("whyb.last.admin.balances", JSON.stringify("soon"));
    await renderAdminRoute(<BalancesStrip />, {
      ...routes(null),
      [BALANCES_PATH]: () => new Promise<Response>(() => undefined),
    });
    expect((await screen.findByRole("status")).textContent).toContain("Calls may stop soon.");
    cleanup();
    await renderAdminRoute(<BalancesStrip />, routes(balances([service({})])));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(pageMemory.getItem("whyb.last.admin.balances")).toBeNull();
  });
});
