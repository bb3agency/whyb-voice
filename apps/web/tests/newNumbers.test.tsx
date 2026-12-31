import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import NewNumbersPage from "@/app/admin/new-numbers/page";
import PhoneNumberPage from "@/app/c/[slug]/phone-number/page";
import type { Me } from "@/lib/api/client";
import {
  NEW_NUMBERS_PATH,
  NEW_NUMBER_PATH,
  sendPapersConfirmation,
  type NewNumber,
} from "@/lib/api/newNumbers";

import { expectNoA11yViolations } from "./a11y";
import { NO_FORWARDING_ROUTES, PHONE_NUMBERS_SETTINGS_ROUTES } from "./fixtures/forwarding";
import { JOURNEYS, REJECTED, detailOf, journey, newNumber } from "./fixtures/newNumbers";
import { renderAdminPage, renderClientPage, type Routes } from "./harness";

/**
 * A client's way to its new number (D-1117). `tests/new_number_test.py` owns the steps; here: each
 * step is one sentence and one button, the operator sees whose turn it is and presses once, and
 * documents leave only through the confirmed press.
 */

const ADMIN = { user_id: "a1", realm: "admin", role: "operator", impersonating: false };
const account = (engine: string, label: string) => ({
  engine,
  label,
  in_use: false,
  buying_blocked: null,
  answering_blocked: null,
});

function board(clients = JOURNEYS, extra: Routes = {}): Routes {
  const list = { clients, total: clients.length };
  return {
    "/v1/admin/me": { ...ADMIN, permissions: ["org:read", "admin:tenants"] },
    "/v1/admin/numbers/accounts": [account("pipecat", "our own call loop")],
    [NEW_NUMBERS_PATH]: list,
    [`${NEW_NUMBERS_PATH}?engine=pipecat`]: list,
    ...extra,
  };
}

async function ready(name: string): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button.matches(":disabled")).toBe(false));
  return button;
}

describe("the operator's list of new numbers", () => {
  it("gives each client one next action and says whose turn it is", async () => {
    renderAdminPage(<NewNumbersPage />, board([...JOURNEYS, journey("t6", "Om Foods", "number")]));
    const list = await screen.findByRole("list", { name: "Clients" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(6);
    expect(within(rows[0]!).getByText("Our turn")).toBeTruthy();
    expect(within(rows[0]!).getByRole("button", { name: "Put it right: Lakshmi Traders" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Get its number: Om Foods" }).getAttribute("href"),
    ).toBe("/admin/tenants/t6/numbers?add=pipecat");
    expect(screen.getByRole("button", { name: "Write again: Kiran Estates" })).toBeTruthy();
    await expectNoA11yViolations(list, "the list of new numbers");
  });

  it("keeps each client's numbers, and when it was told, on its line", async () => {
    renderAdminPage(<NewNumbersPage />, board());
    const kiran = (await screen.findByText("Kiran Estates")).closest("li")!;
    expect(kiran.textContent).toMatch(/Number \+91/);
    expect(within(kiran).getByText(/^Told \d+ \w+/)).toBeTruthy();
  });

  it("writes to the clients not told yet, by their ids, after a confirmation", async () => {
    const { calls } = renderAdminPage(
      <NewNumbersPage />,
      board(JOURNEYS, { [`POST ${NEW_NUMBERS_PATH}/tell`]: { told: 2, passed_over: 0 } }),
    );
    fireEvent.click(await ready("Write to both"));
    const dialog = await screen.findByRole("dialog", { name: "Write to 2 clients?" });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Write to them" }));
    await waitFor(() => {
      const sent = calls.find((call) => call.path.endsWith("/tell"));
      expect(JSON.parse(sent?.body ?? "null")).toEqual({
        tenant_ids: ["t2", "t4"],
        engine: "pipecat",
      });
    });
  });

  it("shows what leaves and why it was turned down, and sends it with the confirmation", async () => {
    const path = `${NEW_NUMBERS_PATH}/t3`;
    const { calls } = renderAdminPage(
      <NewNumbersPage />,
      board(JOURNEYS, {
        [`${path}?engine=pipecat`]: detailOf(REJECTED),
        [`POST ${path}/application`]: journey("t3", "Lakshmi Traders", "approval"),
        [`POST ${NEW_NUMBERS_PATH}/tell`]: { told: 1, passed_over: 0 },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Put it right: Lakshmi Traders" }));
    const drawer = await screen.findByRole("dialog", { name: "Documents" });
    expect(await within(drawer).findByText(/Business name differs/)).toBeTruthy();
    expect(within(drawer).getByText("Lakshmi Traders Private Limited")).toBeTruthy();
    expect(within(drawer).getByText(/Plivo also asks for: Incorporation or Udyam/)).toBeTruthy();
    fireEvent.click(within(drawer).getByRole("button", { name: "Send to Plivo" }));
    await waitFor(() => {
      const sent = calls.find((call) => call.path === `${path}/application`);
      const header = sent?.headers["X-Confirm-Action"] ?? sent?.headers["x-confirm-action"];
      expect(header).toBe(sendPapersConfirmation("t3", "pipecat"));
      expect(JSON.parse(sent?.body ?? "null")).toEqual({ engine: "pipecat" });
    });
  });

  it("says a suspension holds the client's calls out, and Check now clears it, whatever its step", async () => {
    const application = {
      status: "suspended",
      reference: "app-1",
      by_hand: false,
      by_itself: false,
      reason: null,
      sent_at: "2026-12-10T06:00:00Z",
      checked_at: "2026-12-12T06:00:00Z",
      account_reference: null,
    } as const;
    const done = journey("t7", "Om Foods", "done", { application });
    const { calls } = renderAdminPage(
      <NewNumbersPage />,
      board([done], { [`POST ${NEW_NUMBERS_PATH}/t7/application/check`]: done }),
    );
    const row = await screen.findByText(/calls out are held/);
    const item = row.closest("li")!;
    expect(within(item).getByText("Our turn")).toBeTruthy();
    expect(within(item).getByRole("button", { name: "Documents: Om Foods" })).toBeTruthy();
    fireEvent.click(await ready("Check now: Om Foods"));
    await waitFor(() =>
      expect(
        calls.some((call) => call.method === "POST" && call.path.endsWith("/t7/application/check")),
      ).toBe(true),
    );
  });

  it("opens the documents of a client that has no number yet, from its address", async () => {
    window.history.pushState({}, "", "/admin/new-numbers?client=t8");
    const unlisted = journey("t8", "Vani Schools", "send");
    renderAdminPage(
      <NewNumbersPage />,
      board([], { [`${NEW_NUMBERS_PATH}/t8?engine=pipecat`]: detailOf(unlisted) }),
    );
    const drawer = await screen.findByRole("dialog", { name: "Documents" });
    expect(await within(drawer).findByText("For Vani Schools.")).toBeTruthy();
    expect(await within(drawer).findByRole("button", { name: "Send to Plivo" })).toBeTruthy();
  });

  it("says the business is not verified yet, and opens where that is done", async () => {
    window.history.pushState({}, "", "/admin/new-numbers?client=t8");
    const unlisted = journey("t8", "Vani Schools", "business");
    renderAdminPage(
      <NewNumbersPage />,
      board([], { [`${NEW_NUMBERS_PATH}/t8?engine=pipecat`]: detailOf(unlisted, { papers: [] }) }),
    );
    const link = await screen.findByRole("link", { name: "Open its verification" });
    expect(link.getAttribute("href")).toBe("/admin/tenants/t8/kyc");
  });

  it("says papers went by themselves, and leaves an approved client to choose its number", async () => {
    const sent = {
      status: "submitted",
      reference: "app-1",
      by_hand: false,
      by_itself: true,
      reason: null,
      sent_at: "2026-12-19T06:00:00Z",
      checked_at: null,
      account_reference: null,
    } as const;
    const waiting = journey("t1", "Sri Clinic", "approval", { application: sent });
    const choosing = journey("t2", "Asha Motors", "number", { turn: "client" });
    renderAdminPage(
      <NewNumbersPage />,
      board([waiting, choosing], { [`${NEW_NUMBERS_PATH}/t1?engine=pipecat`]: detailOf(waiting) }),
    );
    expect(await screen.findByText(/went by themselves and are being checked/)).toBeTruthy();
    expect(screen.getByText(/it can choose its number/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Write to them: Asha Motors" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Get its number: Asha Motors" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Documents: Sri Clinic" }));
    expect(await screen.findByText(/^Sent by itself/)).toBeTruthy();
  });

  it.each([
    [{ by_hand: true }, /^Filed by hand/],
    [{ by_hand: false }, /^Sent by one of us/],
  ] as const)("says who sent papers that did not go by themselves (%o)", async (by, says) => {
    const client = journey("t3", "Lakshmi Traders", "fix", {
      application: { ...REJECTED.application!, ...by },
    });
    renderAdminPage(
      <NewNumbersPage />,
      board([client], { [`${NEW_NUMBERS_PATH}/t3?engine=pipecat`]: detailOf(client) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Put it right: Lakshmi Traders" }));
    expect(await screen.findByText(says)).toBeTruthy();
  });

  it("gives the values to type and records the result where nothing is sent from here", async () => {
    const client = journey("t1", "Sri Clinic", "send", {
      account: "exotel",
      account_label: "Exotel",
      sends: false,
    });
    const path = `${NEW_NUMBERS_PATH}/t1`;
    const { calls } = renderAdminPage(
      <NewNumbersPage />,
      board([client], {
        [`${path}?engine=pipecat`]: detailOf(client, { wanted: [] }),
        [`PUT ${path}/application`]: journey("t1", "Sri Clinic", "number"),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "File documents: Sri Clinic" }));
    const drawer = await screen.findByRole("dialog", { name: "Documents" });
    expect(await within(drawer).findByText("What to give Exotel")).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Copy gst number" })).toBeTruthy();
    expect(within(drawer).queryByRole("button", { name: /^Send to/ })).toBeNull();
    const record = within(drawer).getByRole("button", { name: "Save the result" });
    await waitFor(() => expect(record.matches(":disabled")).toBe(false));
    fireEvent.click(record);
    await waitFor(() => {
      const sent = calls.find((call) => call.method === "PUT");
      expect(JSON.parse(sent?.body ?? "null")).toEqual({
        engine: "pipecat",
        status: "accepted",
        reference: null,
        reason: null,
      });
    });
  });
});

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["calls:read", "leads:read", "org:read", "org:manage", "wallet:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};
/** Where one account of ours holds every client's numbers, so none is bought on this screen. */
const NOT_SOLD_HERE = {
  available: false,
  paid: true,
  trial: null,
  step: null,
  blocker: null,
  kyc_status: null,
  business_status: null,
  business_submitted_at: null,
  inr_per_month: null,
};

function phone(task: NewNumber, extra: Routes = {}): Routes {
  return {
    "/v1/me": OWNER,
    ...NO_FORWARDING_ROUTES,
    ...PHONE_NUMBERS_SETTINGS_ROUTES,
    "/v1/campaigns/numbers": [],
    "/v1/agents": [],
    "/v1/numbers/own/status": NOT_SOLD_HERE,
    [NEW_NUMBER_PATH]: task,
    ...extra,
  };
}

/** Where the business buys its own number on this screen (D-1134). */
const SOLD_HERE = {
  ...NOT_SOLD_HERE,
  available: true,
  step: "business_details",
  blocker: "business_details_not_approved",
  kyc_status: "verified",
  business_status: "submitted",
  business_submitted_at: "2026-12-19T05:30:00Z",
  inr_per_month: "499.00",
};

describe("a business that buys its own number", () => {
  it("shows the check under way on the buying screen, and not a second task beside it", async () => {
    const { container } = await renderClientPage(
      <PhoneNumberPage />,
      phone(newNumber("waiting"), { "/v1/numbers/own/status": SOLD_HERE }),
    );
    expect(await screen.findByText("Being checked.")).toBeTruthy();
    expect(screen.queryByText("Your new number")).toBeNull();
    expect(container.textContent).not.toMatch(/Plivo|Exotel|Bolna/);
    await expectNoA11yViolations(container, "its papers being checked");
  });

  it("goes straight to choosing once approved, and keeps our note", async () => {
    await renderClientPage(
      <PhoneNumberPage />,
      phone(newNumber("choose", { note: "Pick a Hyderabad one." }), {
        "/v1/numbers/own/status": { ...SOLD_HERE, step: "ready", blocker: null, business_status: "accepted" },
        "/v1/numbers/own/cities": [{ name: "Hyderabad", available: 4 }],
      }),
    );
    expect(await screen.findByRole("heading", { name: "3. Buy a number" })).toBeTruthy();
    expect(await screen.findByRole("option", { name: "Hyderabad (4 free)" })).toBeTruthy();
    expect(screen.getByText("Pick a Hyderabad one.")).toBeTruthy();
  });

  it("asks for a fresh certificate when the one sent was not accepted", async () => {
    await renderClientPage(
      <PhoneNumberPage />,
      phone(
        newNumber("certificate", { certificate: "registration", note: "The certificate we sent was not accepted." }),
        { "/v1/numbers/own/status": { ...SOLD_HERE, business_status: "rejected" } },
      ),
    );
    expect(await screen.findByText("We need your company or Udyam certificate.")).toBeTruthy();
    expect(screen.getByText("The certificate we sent was not accepted.")).toBeTruthy();
    // One thing to do: the three steps are not drawn under it.
    expect(screen.queryByText("Ask us to correct them")).toBeNull();
  });
});

describe("the client's new number", () => {
  it("asks for one where none is sold on the screen, and the task starts", async () => {
    const { calls } = await renderClientPage(
      <PhoneNumberPage />,
      phone(newNumber("not_started"), {
        [`POST ${NEW_NUMBER_PATH}/start`]: newNumber("business"),
      }),
    );
    fireEvent.click(await ready("Ask for a number"));
    expect(await screen.findByRole("link", { name: "Verify your business" })).toBeTruthy();
    expect(screen.getByText("Step 1 of 3: your papers")).toBeTruthy();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Ask for a number" })).toBeNull();
  });

  it.each<[string, NewNumber, RegExp]>([
    ["waits, with nothing to do", newNumber("waiting"), /We are getting it for you/],
    ["has its number, which does not answer yet", newNumber("waiting", { e164: "+918047110001" }), /We will write when it starts answering/],
    ["shows our own words", newNumber("certificate", { certificate: "gst", note: "The 2026 one." }), /The 2026 one/],
  ])("%s", async (_what, task, says) => {
    const { container } = await renderClientPage(<PhoneNumberPage />, phone(task));
    expect(await screen.findByText(says)).toBeTruthy();
    // White label (D-679).
    expect(container.textContent).not.toMatch(/Plivo|Exotel|Bolna/);
    await expectNoA11yViolations(container, _what);
  });

  it("leads to the line a new number is on already, and to the list only when it is on none", async () => {
    const e164 = "+918662215445";
    const held = {
      id: "num-1",
      e164,
      series: "standard",
      dlt_status: "pending",
      supplied_by_us: true,
      answerable: false,
      inbound_line_id: "line-1",
    };
    const first = await renderClientPage(
      <PhoneNumberPage />,
      phone(newNumber("line", { e164 }), { "/v1/campaigns/numbers": [held], "/v1/inbound-lines": [] }),
    );
    const open = await screen.findByRole("link", { name: "Open its line" });
    expect(open.getAttribute("href")).toMatch(/\/c\/acme\/inbound\/line-1/);
    first.unmount();
    await renderClientPage(<PhoneNumberPage />, phone(newNumber("line", { e164 })));
    expect((await screen.findByRole("link", { name: "Choose who answers" })).getAttribute("href")).toBe("/c/acme/inbound");
  });

  it("asks to switch the agent on where the number's line is live and its agent is not", async () => {
    const e164 = "+918662215445";
    await renderClientPage(
      <PhoneNumberPage />,
      phone(newNumber("line", { e164 }), {
        "/v1/campaigns/numbers": [
          { id: "num-1", e164, series: "standard", dlt_status: "pending", supplied_by_us: true, answerable: false, inbound_line_id: "line-1" },
        ],
        "/v1/inbound-lines": { lines: [{ id: "line-1", name: "Calls to your number", agent_id: "a1", live: true, numbers: [{ id: "num-1", e164 }] }] },
        "/v1/agents": [{ id: "a1", name: "Anjali", status: "paused", direction: "inbound" }],
      }),
    );
    expect(await screen.findByText("Anjali is not switched on, so callers hear nothing.")).toBeTruthy();
    expect(screen.queryByText("Nobody answers it until its line is live.")).toBeNull();
    expect(screen.getByRole("link", { name: "Switch it on" }).getAttribute("href")).toMatch(/^\/c\/acme\/go-live/);
  });
});
