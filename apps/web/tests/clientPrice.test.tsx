import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import { PriceRow } from "@/app/admin/tenants/[tenantId]/credits/PricePanel";
import { ROW } from "@/app/admin/tenants/[tenantId]/tenantSections";
import { clientPricePath, comparePrices, priceTyped, type ClientPrice } from "@/lib/api/clientPrice";

import { expectNoA11yViolations } from "./a11y";
import { OpenRow, renderAdminRoute } from "./adminRoute";
import { SPECIAL_PRICE, STANDARD_PRICE } from "./fixtures/clientPrice";
import { AGREED, OFFERED } from "./fixtures/commitment";
import { noReply, problem, type Routes } from "./harness";

const TENANT = "0192f0aa-5555-7000-8000-0000000000a1";
const PATH = clientPricePath(TENANT);
const COMMITMENT = `/v1/admin/tenants/${TENANT}/commitment`;
const NAME = "Sri Clinic";

function show(routes: Partial<Routes> = {}, heldInr: string | null = "2500.00", permissions = ["admin:tenants", "billing:read"]) {
  const row = (
    <OpenRow tenantId={TENANT} tab="Money" id={ROW.price}>
      <PriceRow tenantId={TENANT} clientName={NAME} heldInr={heldInr} ready />
    </OpenRow>
  );
  return renderAdminRoute(row, {
    [ADMIN_ME_PATH]: { realm: "admin", user_id: "u1", role: "superadmin", permissions },
    [PATH]: STANDARD_PRICE,
    ...routes,
  });
}

const box = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(box(label), { target: { value } });

async function openForm(name = "Set a special price") {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog");
}

function finish() {
  type(/^Why$/, "first client");
  type(/Type the client's name to confirm/, NAME);
}

/** The window was left and is looked at again, so every read on it is asked again. */
async function comeBack() {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((done) => setTimeout(done, 20));
  });
}

afterEach(() => focusManager.setFocused(undefined));

describe("a client's price per minute", () => {
  it("says the standard price while no other is agreed", async () => {
    await show();
    expect(await screen.findByText("The standard price.")).toBeTruthy();
    expect(screen.getByText("₹4.50")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back to standard" })).toBeNull();
  });

  it("says the special price beside the standard one, with who set it and why", async () => {
    const { container } = await show({ [PATH]: SPECIAL_PRICE });
    expect(await screen.findByText("Special")).toBeTruthy();
    expect(screen.getByText("₹4.25")).toBeTruthy();
    expect(screen.getByText("Standard ₹4.50")).toBeTruthy();
    expect(container.textContent).toContain("by Ops. “first client”");
  });

  // `billing/commitments.assert_price_is_free` and `assert_no_offer_waits`.
  it("offers no change the server would refuse while a commitment decides the price", async () => {
    await show({ [PATH]: SPECIAL_PRICE, [COMMITMENT]: AGREED });
    expect(await screen.findByText(/^This price comes from their commitment\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Change/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to standard" })).toBeNull();
  });

  it("offers no new price while an offer waits, only the way back to the standard one", async () => {
    await show({ [PATH]: SPECIAL_PRICE, [COMMITMENT]: OFFERED });
    expect(await screen.findByText(/^An offer is waiting/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Change/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Back to standard" })).toBeTruthy();
  });

  it("sends the two typed prices as exact strings, bound to this client and both figures", async () => {
    const { calls } = await show({ [`POST ${PATH}`]: SPECIAL_PRICE });
    const dialog = await openForm();
    expect(box(/^Clear, a minute/).value).toBe("4.50");
    type(/^Clear, a minute/, "4.25");
    type(/^Studio, a minute/, "5.9");
    fireEvent.click(box(/Also lower the price of the ₹2,500.00/));
    finish();
    await expectNoA11yViolations(dialog, "the special price form");
    fireEvent.click(screen.getByRole("button", { name: "Set Clear ₹4.25 and Studio ₹5.90" }));

    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const write = calls.find((call) => call.method === "POST")!;
    expect(JSON.parse(write.body ?? "{}")).toEqual({
      clear_inr_per_min: "4.25",
      studio_inr_per_min: "5.90",
      reason: "first client",
      include_held_credit: true,
      accept_below_cost: false,
    });
    expect(write.headers["X-Confirm-Action"]).toBe(`set_client_price:${TENANT}:4.25:5.90`);
    expect(
      await screen.findByText("Sri Clinic now pays Clear ₹4.25 and Studio ₹5.90 a minute"),
    ).toBeTruthy();
    // Which client, which price, from when, and what happens to the credit they hold.
    expect(
      screen.getByText(
        "From 23 Dec 2026, 11:00 am, on all credit they buy or are given. The ₹2,500.00 they hold costs no more than this either.",
      ),
    ).toBeTruthy();
  });

  it.each([
    ["4.60", "6.00", "Cannot be more than the standard ₹4.50."],
    ["4.40", "4.30", "Studio cannot cost less than Clear."],
    ["four", "6.00", "Type a price in rupees, such as 4.25."],
    ["4.50", "6.00", "These are the standard prices."],
  ])("holds the button and says why for Clear %s and Studio %s", async (clear, studio, said) => {
    await show();
    const dialog = await openForm();
    expect(within(dialog).getByText("Type the new price.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Set the price" })).toBeTruthy();
    type(/^Clear, a minute/, "4.00");
    type(/^Clear, a minute/, clear);
    type(/^Studio, a minute/, studio);
    finish();
    expect(within(dialog).getAllByText(said).length).toBeGreaterThan(0);
    expect((within(dialog).getByRole("button", { name: /^Set / }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sells below our cost only once that is ticked", async () => {
    const { calls } = await show({ [`POST ${PATH}`]: SPECIAL_PRICE });
    await openForm();
    type(/^Clear, a minute/, "3.00");
    finish();
    const button = () => screen.getByRole("button", { name: /^Set Clear/ }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    fireEvent.click(box(/Sell below cost to Sri Clinic on purpose/));
    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")!.body).toContain('"accept_below_cost":true');
  });

  it("opens the below-cost box when only the server saw the loss", async () => {
    await show({
      [`POST ${PATH}`]: problem(422, {
        kind: "business_rule",
        type: "https://whybvoice.com/problems/client_price_below_cost",
        title: "That is less than a minute costs us",
        detail: "That is less than a minute costs us: Studio costs us about ₹5.51 a minute.",
        retryable: false,
      }),
    });
    await openForm();
    type(/^Studio, a minute/, "5.45");
    finish();
    fireEvent.click(screen.getByRole("button", { name: /^Set Clear/ }));
    expect(await screen.findByLabelText(/Sell below cost to Sri Clinic on purpose/)).toBeTruthy();
  });

  it("asks nothing about held credit when there is none", async () => {
    await show({}, null);
    await openForm();
    expect(screen.queryByLabelText(/Also lower the price/)).toBeNull();
  });

  it("goes back to the standard price with a reason", async () => {
    const { calls } = await show({ [PATH]: SPECIAL_PRICE, [`POST ${PATH}/end`]: STANDARD_PRICE });
    const dialog = await openForm("Back to standard");
    const button = within(dialog).getByRole("button", { name: "Go back to the standard price" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    type(/^Why$/, "the offer is over");
    fireEvent.click(button);
    expect(await screen.findByText("Sri Clinic is back on the standard price")).toBeTruthy();
    const write = calls.find((call) => call.method === "POST")!;
    expect(write.headers["X-Confirm-Action"]).toBe(`end_client_price:${TENANT}`);
  });

  it("lists a price among the earlier ones only once it is over", async () => {
    const first = await show({ [PATH]: SPECIAL_PRICE });
    await screen.findByText("Special");
    expect(screen.queryByText("Earlier prices")).toBeNull();
    first.unmount();
    const older = { ...SPECIAL_PRICE.history[0], clear_inr_per_min: "4.4000", reason: "the first offer" };
    const { container } = await show({ [PATH]: { ...SPECIAL_PRICE, history: [SPECIAL_PRICE.history[0], older] } });
    fireEvent.click(await screen.findByText("Earlier prices"));
    expect(container.textContent).toContain("the first offer");
    expect(container.textContent!.split("first client")).toHaveLength(2);
  });

  it("says how much of what they hold was bought at a higher price", async () => {
    await show({ [PATH]: { ...SPECIAL_PRICE, held_above_price_inr: "1200.00" } });
    expect(await screen.findByText(/^₹1,200.00 they hold was bought at a higher price/)).toBeTruthy();
  });

  it("says a typed price is wrong, not missing", async () => {
    await show();
    await openForm();
    type(/^Clear, a minute/, "4.60");
    finish();
    expect(screen.getByText("Put the price right first.")).toBeTruthy();
    expect(screen.queryByText("Type both prices.")).toBeNull();
  });

  it("follows a colleague's new price in a box nobody touched", async () => {
    let now: ClientPrice = SPECIAL_PRICE;
    await show({ [PATH]: () => now });
    await openForm("Change the price");
    type(/^Clear, a minute/, "4.10");
    now = {
      ...SPECIAL_PRICE,
      voices: [SPECIAL_PRICE.voices[0], { ...SPECIAL_PRICE.voices[1], special_inr_per_min: "5.5000", pays_inr_per_min: "5.5000" }],
    };
    await comeBack();
    expect(box(/^Studio, a minute/).value).toBe("5.50");
    expect(box(/^Clear, a minute/).value).toBe("4.10");
  });

  it("shows the receipt when the answer was lost and the price on file is the one sent", async () => {
    let now: ClientPrice = STANDARD_PRICE;
    const { calls } = await show({
      [PATH]: () => now,
      [`POST ${PATH}`]: () => {
        now = SPECIAL_PRICE;
        return noReply();
      },
    });
    await openForm();
    type(/^Clear, a minute/, "4.25");
    type(/^Studio, a minute/, "5.90");
    finish();
    fireEvent.click(screen.getByRole("button", { name: "Set Clear ₹4.25 and Studio ₹5.90" }));
    await screen.findByRole("alert");
    await comeBack();
    expect(await screen.findByText("Sri Clinic now pays Clear ₹4.25 and Studio ₹5.90 a minute")).toBeTruthy();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("keeps the form when the answer was lost and the price on file is another", async () => {
    await show({ [`POST ${PATH}`]: noReply() });
    const dialog = await openForm();
    type(/^Clear, a minute/, "4.25");
    finish();
    fireEvent.click(screen.getByRole("button", { name: /^Set Clear/ }));
    await within(dialog).findByRole("alert");
    await comeBack();
    expect(screen.queryByText(/now pays/)).toBeNull();
    expect(box(/^Clear, a minute/).value).toBe("4.25");
  });

  it("offers no price to an invoiced account, and none to an operator who may not set it", async () => {
    const line = "This account is invoiced on its own terms, not from credit.";
    const first = await show({ [PATH]: { ...STANDARD_PRICE, not_available: line } });
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set a special price" })).toBeNull();
    first.unmount();
    await show({}, null, ["billing:read"]);
    await screen.findByText("The standard price.");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Set a special price" })).toBeNull());
  });

  it("says a failed read, never a price", async () => {
    await show({ [PATH]: problem(500, { title: "down", retryable: true }) });
    expect(await screen.findByText("This client's price did not load.")).toBeTruthy();
    expect(screen.queryByText("₹4.50")).toBeNull();
  });
});

describe("a typed price", () => {
  it("is read to the paisa or not at all", () => {
    expect(priceTyped("4.5")).toBe("4.50");
    expect(priceTyped("₹4.25")).toBe("4.25");
    for (const wrong of ["", "0", "-4", "4.255", "abc"]) expect(priceTyped(wrong)).toBeNull();
  });

  it("is compared without a float", () => {
    expect(comparePrices("4.10", "4.1000")).toBe(0);
    expect(comparePrices("4.09", "4.1000")).toBe(-1);
    expect(comparePrices("4.11", "4.1000")).toBe(1);
  });
});
