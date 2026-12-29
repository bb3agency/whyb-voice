import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import { CommitmentRow } from "@/app/admin/tenants/[tenantId]/credits/CommitmentPanel";
import { ROW } from "@/app/admin/tenants/[tenantId]/tenantSections";
import type { ClientRequest } from "@/lib/api/clientRequests";

import { expectNoA11yViolations } from "./a11y";
import { OpenRow, renderAdminRoute } from "./adminRoute";
import { renderBillingHub } from "./billingHub";
import { AGREED, MY_COMMITMENT, MY_OFFER, NOTHING_AGREED, NO_COMMITMENT, OFFER, OFFERED } from "./fixtures/commitment";
import { prepaidWallet } from "./fixtures/sharedReads";
import { problem, stillLoading, type Routes } from "./harness";

/** A lower price for a monthly amount (D-1326): asked for, offered, accepted, and ended only by us. */

const MINE = "/v1/billing/commitment";
const ME = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["wallet:read", "billing:read", "org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};
const ASKED: ClientRequest = {
  id: "r1",
  kind: "commitment",
  subject: "",
  status: "open",
  note: "About 1.5 lakh",
  created_at: "2026-12-29T06:40:00Z",
  resolved_at: null,
  answer: null,
};

const hub = (over: Routes = {}) =>
  renderBillingHub({
    "/v1/me": ME,
    "/v1/billing/wallet": prepaidWallet(),
    "/v1/billing/wallet/ledger?limit=50": { entries: [], payments: [] },
    "/v1/billing/wallet/topups": [],
    "/v1/billing/topups/packs": stillLoading(),
    "/v1/client-requests": { requests: [] },
    ...over,
  });

describe("the client's Billing page", () => {
  it("offers a talk while there is nothing to answer, and has no Commitment tab", async () => {
    const { calls } = await hub({ [MINE]: NO_COMMITMENT, "POST /v1/client-requests": ASKED });
    expect(await screen.findByText("Spending ₹1,00,000 or more a month?")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Commitment/ })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Talk to us" }));
    fireEvent.change(await screen.findByLabelText(/About how much/), { target: { value: "About 1.5 lakh" } });
    fireEvent.click(screen.getByRole("button", { name: "Yes, ask" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "POST")!.body ?? "{}")).toEqual({ kind: "commitment", subject: "", note: "About 1.5 lakh" });
  });

  it("says we will call, and lets the request be taken back", async () => {
    const { calls } = await hub({
      [MINE]: NO_COMMITMENT,
      "/v1/client-requests": { requests: [ASKED] },
      "POST /v1/client-requests/r1/withdraw": { ...ASKED, status: "withdrawn" },
    });
    expect(await screen.findByText("We will call you soon")).toBeTruthy();
    expect(screen.getByText(/About 1.5 lakh/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith("/r1/withdraw"))).toBe(true));
  });

  it("shows the offer in its own tab, and accepts it only once the line is ticked", async () => {
    const { calls, container } = await hub({ [MINE]: MY_OFFER, [`POST ${MINE}/${OFFER.id}/accept`]: MY_COMMITMENT });
    fireEvent.click(await screen.findByRole("tab", { name: /Commitment.*offer to answer/ }));
    expect(await screen.findByText("Your offer from WHYB Voice")).toBeTruthy();
    for (const said of ["₹1,50,000", "₹3.75 a minute", "₹5.25 a minute", ...MY_OFFER.words.slice(0, 2)])
      expect(container.textContent).toContain(said);
    await expectNoA11yViolations(container, "the offer");
    const accept = screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I accept this commitment for Sri Clinic."));
    fireEvent.click(accept);
    expect(await screen.findByText("Active")).toBeTruthy();
    expect(container.textContent).toContain("₹90,000 of ₹1,50,000 added by 29 Jan 2027");
    expect(container.textContent).toContain("Accepted by Asha");
    // Only we can end it.
    expect(screen.queryByRole("button", { name: /end|stop/i })).toBeNull();
    expect(screen.getByRole("link", { name: "contact us" })).toBeTruthy();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("reads the price of a minute again once an offer is accepted, for the next top-up", async () => {
    const { calls } = await hub({ [MINE]: MY_OFFER, [`POST ${MINE}/${OFFER.id}/accept`]: MY_COMMITMENT, "/v1/billing/topups/packs": { packs: [] } });
    fireEvent.click(await screen.findByRole("tab", { name: /Commitment.*offer to answer/ }));
    fireEvent.click(await screen.findByLabelText("I accept this commitment for Sri Clinic."));
    const priced = () => calls.filter((call) => call.path === "/v1/billing/topups/packs").length;
    const before = priced();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByText("Active")).toBeTruthy();
    await waitFor(() => expect(priced()).toBe(before + 1));
  });

  it("keeps the offer and says why when it was answered elsewhere", async () => {
    await hub({ [MINE]: MY_OFFER, [`POST ${MINE}/${OFFER.id}/decline`]: problem(409, { title: "This offer has already been answered." }) });
    fireEvent.click(await screen.findByRole("tab", { name: /Commitment/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(await screen.findByText(/already been answered/)).toBeTruthy();
  });

  it("asks nothing for staff, who cannot see what the account pays", async () => {
    const { calls } = await hub({ "/v1/me": { ...ME, role: "staff", permissions: ["wallet:read", "org:read"] } });
    await screen.findByRole("tab", { name: "Payments" });
    expect(calls.some((call) => call.path.startsWith(MINE))).toBe(false);
  });
});

const TENANT = "0192f0aa-5555-7000-8000-0000000000a1";
const PATH = `/v1/admin/tenants/${TENANT}/commitment`;
const check = (clear: string, verdict: "good" | "thin" | "below_cost") => ({
  voices: [
    { voice: "clear", label: "Clear", price_inr_per_min: clear, cost_inr_per_min: "3.46", keep_inr_per_min: verdict === "below_cost" ? "-0.46" : "0.29", margin_pct: "8", verdict },
    { voice: "studio", label: "Studio", price_inr_per_min: "5.25", cost_inr_per_min: "4.06", keep_inr_per_min: "1.19", margin_pct: "23", verdict: "good" },
  ],
});

function ops(routes: Routes, permissions = ["admin:tenants", "billing:read"]) {
  return renderAdminRoute(
    <OpenRow tenantId={TENANT} tab="Money" id={ROW.committed}>
      <CommitmentRow tenantId={TENANT} clientName="Sri Clinic" />
    </OpenRow>,
    { [ADMIN_ME_PATH]: { realm: "admin", user_id: "u1", role: "superadmin", permissions }, ...routes },
  );
}

describe("the operator's side", () => {
  it("says who asked, suggests the prices for the amount and sends the offer bound to every figure", async () => {
    const { calls } = await ops({
      [PATH]: { ...NOTHING_AGREED, asked_at: ASKED.created_at, asked_note: "About 1.5 lakh" },
      [`${PATH}/check?clear=3.75&studio=5.25`]: check("3.75", "thin"),
      [`POST ${PATH}/offer`]: OFFERED,
    });
    expect(await screen.findByText(/Call them first/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make an offer" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Every month"), { target: { value: "150000" } });
    expect((within(dialog).getByLabelText("Clear, a minute") as HTMLInputElement).value).toBe("3.75");
    expect(await within(dialog).findByText("8%, thin")).toBeTruthy();
    await expectNoA11yViolations(dialog, "the offer form");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send the offer" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = calls.find((call) => call.method === "POST")!;
    expect(JSON.parse(sent.body ?? "{}")).toEqual({ monthly_inr: "150000.00", clear_inr_per_min: "3.75", studio_inr_per_min: "5.25" });
    expect(sent.headers["X-Confirm-Action"]).toBe(`offer_commitment:${TENANT}:150000.00:3.75:5.25`);
    expect(await within(dialog).findByText(/You are told when they answer/)).toBeTruthy();
  });

  it("does not send a price below cost", async () => {
    await ops({ [PATH]: NOTHING_AGREED, [`${PATH}/check?clear=3.00&studio=5.25`]: check("3.00", "below_cost"), [`${PATH}/check?clear=3.75&studio=5.25`]: check("3.75", "thin") });
    fireEvent.click(await screen.findByRole("button", { name: "Make an offer" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Every month"), { target: { value: "100000" } });
    fireEvent.change(within(dialog).getByLabelText("Clear, a minute"), { target: { value: "3.00" } });
    expect(await within(dialog).findByText("Below cost")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send the offer" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText("A price below cost cannot be sent.")).toBeTruthy();
  });

  it("keeps every step with the words they accepted, and ends it with a reason", async () => {
    const { calls, container } = await ops({ [PATH]: AGREED, [`POST ${PATH}/end`]: NOTHING_AGREED });
    expect(await screen.findByText("Accepted by Asha")).toBeTruthy();
    expect(screen.getByText("Offer sent by Ops")).toBeTruthy();
    fireEvent.click(screen.getByText("What they saw"));
    expect(screen.getByText(/You add every month: ₹1,50,000/)).toBeTruthy();
    await expectNoA11yViolations(container, "a commitment that runs");
    fireEvent.click(screen.getByRole("button", { name: "End the commitment" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Why"), { target: { value: "they asked us to stop" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "End the commitment" }));
    expect(await within(dialog).findByText("The commitment has ended")).toBeTruthy();
    expect(calls.find((call) => call.method === "POST")!.headers["X-Confirm-Action"]).toBe(`end_commitment:${TENANT}`);
  });

  it("takes back an offer nobody has answered", async () => {
    const { calls } = await ops({ [PATH]: OFFERED, [`POST ${PATH}/withdraw`]: NOTHING_AGREED });
    fireEvent.click(await screen.findByRole("button", { name: "Take the offer back" }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith("/withdraw"))).toBe(true));
  });

  it("shows it and changes nothing for an account that may only look", async () => {
    await ops({ [PATH]: AGREED }, ["billing:read"]);
    expect(await screen.findByText("Accepted by Asha")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "End the commitment" })).toBeNull();
  });
});
