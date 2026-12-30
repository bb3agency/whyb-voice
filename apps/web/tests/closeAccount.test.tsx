import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import CloseAccountPage from "@/app/c/[slug]/settings/close-account/page";
import type { AccountClosurePreview, OwnAccountClosed } from "@/lib/api/accountClosure";

import { problem, renderClientPage, type Routes } from "./harness";

/**
 * An owner closing their own account. The page says what will happen, with this account's own
 * figures, before it asks for anything; the name is typed; the server asks for the emailed code.
 */

const PATH = "/v1/account-closure";
const ME = {
  realm: "client",
  user_id: "0192f0aa-1111-7000-8000-000000000001",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: null,
};
const PREVIEW: AccountClosurePreview = {
  business_name: "Sri Traders",
  live_agents: 2,
  rented_numbers: 1,
  forfeited_credit_inr: "1240.50",
  grace_days: 30,
  erase_on: "2027-01-25",
};
const CLOSED: OwnAccountClosed = { closed_at: "2026-12-26T05:00:00Z", erase_on: "2027-01-25" };

const show = (routes: Partial<Routes> = {}) =>
  renderClientPage(<CloseAccountPage />, {
    "/v1/me": ME,
    [`GET ${PATH}`]: PREVIEW,
    [`POST ${PATH}`]: CLOSED,
    "GET /v1/forwarding": { lines: [], whyb_numbers: [], max_lines: 5, testing_available: true },
    ...routes,
  } as Routes);

describe("closing your own account", () => {
  it("says what will happen, with the credit that is lost, before the button works", async () => {
    const { container } = await show();
    const button = (await screen.findByRole("button", { name: "Close this account" })) as HTMLButtonElement;
    const text = container.textContent ?? "";
    expect(text).toContain("Your agents stop answering and calling at once. 2 are working now.");
    expect(text).toContain("Nobody on your team can sign in");
    expect(text).toContain("₹1,240.50");
    expect(text).toContain("You lose it");
    expect(text).toContain("given up before its next rent");
    expect(text).toContain("25 Jan 2027");
    expect(screen.getAllByRole("link", { name: "contact us" }).length).toBeGreaterThan(0);
    expect(button.disabled).toBe(true);
  });

  it("closes only once the business's name is typed, and then says it is done", async () => {
    const { calls } = await show();
    const box = await screen.findByRole("textbox");
    const button = screen.getByRole("button", { name: "Close this account" }) as HTMLButtonElement;
    fireEvent.change(box, { target: { value: "Another shop" } });
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    fireEvent.change(box, { target: { value: "sri traders" } });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText("We have emailed every owner.")).toBeTruthy();
    const sent = calls.filter((call) => call.method === "POST" && call.path === PATH);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers["X-Confirm-Action"]).toBe("close_own_account:acme");
    expect(JSON.parse(sent[0]?.body ?? "{}")).toEqual({ typed_name: "sri traders" });
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("tells an owner whose own number forwards here to switch that off, before and after", async () => {
    await show({
      "GET /v1/forwarding": {
        lines: [
          {
            id: "0192f0aa-2222-7000-8000-000000000001",
            e164: "+919849012345",
            line_kind: "mobile",
            carrier: "airtel",
            mode: "all_calls",
            ring_seconds: 0,
          },
        ],
        whyb_numbers: [],
        max_lines: 5,
        testing_available: true,
      },
      "GET /v1/forwarding/codes": {
        carriers: [
          {
            carrier: "airtel",
            method: "codes",
            codes: [
              { condition: "all_calls", activate: null, deactivate: "##21#", evidence: "carrier_own", source: "x" },
              { condition: "everything", activate: null, deactivate: "##002#", evidence: "carrier_own", source: "x" },
            ],
            unconfirmed: [],
          },
        ],
        provider: { carrier: "provider", method: "ask_provider", codes: [], unconfirmed: [] },
      },
    });
    expect(await screen.findByText("Switch call forwarding off on your phone")).toBeTruthy();
    expect((await screen.findAllByText("##21#")).length).toBeGreaterThan(0);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Sri Traders" } });
    fireEvent.click(screen.getByRole("button", { name: "Close this account" }));
    expect(await screen.findByText("We have emailed every owner.")).toBeTruthy();
    expect(screen.getByText("Switch call forwarding off on your phone")).toBeTruthy();
    expect(screen.getAllByText("##21#").length).toBeGreaterThan(0);
  });

  it("says nothing of forwarding to an owner who set none up", async () => {
    await show();
    await screen.findByRole("textbox");
    expect(screen.queryByText("Switch call forwarding off on your phone")).toBeNull();
  });

  it("says it could not check forwarding, before and after, when that read fails", async () => {
    await show({ "GET /v1/forwarding": problem(500, { title: "Down", detail: "We could not load this.", code: "internal" }) });
    const box = await screen.findByRole("textbox");
    expect(screen.getByText("We could not check whether your phone forwards calls here.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText(/or your callers reach nobody/)).toBeTruthy();
    fireEvent.change(box, { target: { value: "Sri Traders" } });
    fireEvent.click(screen.getByRole("button", { name: "Close this account" }));
    expect(await screen.findByText("We have emailed every owner.")).toBeTruthy();
    expect(screen.getByText("Does your phone forward calls here?")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("keeps the page and says why when the server refuses", async () => {
    await show({
      [`POST ${PATH}`]: problem(409, {
        title: "We could not complete that",
        detail: "This account cannot be closed from here. Nothing was changed.",
        code: "tenant_not_closeable",
      }),
    });
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "Sri Traders" } });
    fireEvent.click(screen.getByRole("button", { name: "Close this account" }));
    expect(await screen.findByText(/cannot be closed from here/)).toBeTruthy();
    expect(screen.queryByText(/We have emailed every owner/)).toBeNull();
  });

  it("offers nothing to staff, or to one of our people viewing the account", async () => {
    const staff = await show({ "/v1/me": { ...ME, role: "staff", permissions: ["org:read"] } });
    await waitFor(() => expect(staff.container.textContent).toContain("Only an account owner can"));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(staff.calls.some((call) => call.path === PATH)).toBe(false);
    staff.unmount();

    const viewing = await show({ "/v1/me": { ...ME, role: "superadmin", impersonating: true } });
    await waitFor(() => expect(viewing.container.textContent).toContain("from the operator console"));
    expect(viewing.calls.some((call) => call.path === PATH)).toBe(false);
  });
});
