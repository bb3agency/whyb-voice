import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { BillingAddressRow } from "@/app/c/[slug]/settings/BillingAddress";
import { LinkRows } from "@/components/console/linkRows";
import type { BillingAddress } from "@/lib/api/billingAddress";

import { expectNoA11yViolations } from "./a11y";
import { noReply, problem, renderClientPage, type ApiCall, type Routes } from "./harness";
import { BILLING_ADDRESS, OWNER_ME } from "./fixtures/sharedReads";

/**
 * AN OWNER CHANGES THE BILLING ADDRESS (D-1232), in its own row of Settings. Nothing changes before
 * the code from the new mailbox is entered, every refusal is said where the person is typing, and
 * nobody but an owner is shown it or has the read sent for them.
 */

const PATH = "/v1/billing-address";
const NEW = "office@sritraders.in";
const LONG_AGO = "2026-12-20T05:00:00Z";
const waiting = (sentAt = new Date().toISOString()): BillingAddress => ({
  ...BILLING_ADDRESS,
  pending: { address: NEW, sent_at: sentAt, expires_at: "2026-12-26T05:30:00Z" },
});
const MOVED: BillingAddress = { ...BILLING_ADDRESS, address: NEW };
const refusal = (code: string, title: string, remediation?: string) =>
  problem(422, { type: `https://whybvoice.com/problems/${code}`, title, detail: title, remediation, kind: "business_rule" });

const ROW = (
  <LinkRows heading="Account" fold={<BillingAddressRow />}>
    {null}
  </LinkRows>
);
const show = (routes: Routes = {}) =>
  renderClientPage(ROW, {
    "/v1/me": OWNER_ME,
    [`GET ${PATH}`]: BILLING_ADDRESS,
    [`POST ${PATH}`]: waiting(),
    [`POST ${PATH}/confirm`]: MOVED,
    ...routes,
  });

/** Opens the row once its read is in. */
const open = async () => {
  const row = await screen.findByRole("button", { name: "Billing address" });
  if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row);
  await waitFor(() => expect(screen.queryByText("Reading your billing address")).toBeNull());
};
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const ask = async (address = NEW) => {
  const box = await screen.findByLabelText("New billing address", { selector: "input" });
  fireEvent.change(box, { target: { value: address } });
  await press("Send code");
};
const typeCode = async (code: string) => fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: code } });
const posts = (calls: ApiCall[], path: string) => calls.filter((c) => c.method === "POST" && c.path === path);

describe("the billing address in Settings", () => {
  beforeEach(() => window.localStorage.clear());

  it("says the address while folded, and changes it with the code from the new mailbox", async () => {
    const { calls } = await show();
    const row = await screen.findByRole("button", { name: "Billing address" });
    await waitFor(() => expect(row.closest("section")?.textContent).toContain(`Billing address${BILLING_ADDRESS.address}`));
    expect(row.getAttribute("aria-expanded")).toBe("false");

    await open();
    await press("Change");
    expect(document.activeElement).toBe(screen.getByLabelText("New billing address", { selector: "input" }));
    await ask();
    const box = await screen.findByLabelText("Six-digit code");
    expect(document.activeElement).toBe(box);
    const asked = calls.find((c) => c.method === "POST" && c.path === PATH);
    expect(asked?.headers["X-Confirm-Action"]).toBe("change_billing_address:acme");
    expect(JSON.parse(asked?.body ?? "{}")).toEqual({ address: NEW });
    expect(screen.getByText(/Enter it by 26 Dec, 11:00/)).toBeTruthy();
    // One email a minute: the wait is said, and no button is offered that would be refused.
    expect(screen.getByText(/Send a new code in \d+s/)).toBeTruthy();

    await typeCode("123456");
    const news = await screen.findByText("Billing address changed");
    const said = news.closest("[data-notice]")?.textContent ?? "";
    expect(said).toContain(`Your invoices and account emails now go to ${NEW}.`);
    expect(said).toContain("We are emailing the old address to say so.");
    expect(said).toContain("Invoices already issued stay as they are.");
    expect(document.activeElement?.contains(news)).toBe(true);
    const sent = posts(calls, `${PATH}/confirm`);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toEqual({ code: "123456" });
  });

  it("asks for the owner's own code first, and sends the change once it is entered", async () => {
    let proved = false;
    const { calls } = await show({
      [`POST ${PATH}`]: () =>
        proved
          ? waiting()
          : problem(403, { type: "https://whybvoice.com/problems/reauthentication_required", title: "Confirm it is still you", detail: "Needs a code.", kind: "permission" }),
      "POST /v1/auth/client/step-up": {},
      "POST /v1/auth/client/step-up/verify": () => {
        proved = true;
        return { realm: "client", subject_id: "u1", mfa_complete: false, email_verified: true };
      },
    });
    await open();
    await press("Change");
    await ask();
    const prompt = await screen.findByRole("alertdialog");
    expect(prompt.textContent).toContain("Changing the billing address.");
    fireEvent.click(within(prompt).getByRole("button", { name: "Email me a code" }));
    fireEvent.change(await within(prompt).findByLabelText("Six-digit code"), { target: { value: "654321" } });
    expect(await screen.findByRole("form", { name: "The code we sent" })).toBeTruthy();
    expect(posts(calls, PATH)).toHaveLength(2);
  });

  it("refuses the address it already has before a code is spent on it", async () => {
    const { calls } = await show();
    await open();
    await press("Change");
    await ask(BILLING_ADDRESS.address.toUpperCase());
    expect(await screen.findByText("Your billing emails already go to this address.")).toBeTruthy();
    expect(posts(calls, PATH)).toHaveLength(0);
  });

  it("says a refused address where it was typed, and keeps it", async () => {
    await show({
      [`POST ${PATH}`]: refusal("email_address_not_confirmed", "Our emails to this address were stopped, and nobody here has confirmed it is theirs.", "Use another address, or ask us to look at this one."),
    });
    await open();
    await press("Change");
    await ask();
    expect(await screen.findByText(/Our emails to this address were stopped/)).toBeTruthy();
    expect((screen.getByLabelText("New billing address", { selector: "input" }) as HTMLInputElement).value).toBe(NEW);
  });

  it("says a wrong code is wrong, empties the boxes and lets the next one through", async () => {
    let tries = 0;
    await show({
      [`GET ${PATH}`]: waiting(LONG_AGO),
      [`POST ${PATH}/confirm`]: () => (++tries === 1 ? refusal("billing_code_wrong", "That code is not right") : MOVED),
    });
    await open();
    await press("Enter the code");
    await typeCode("111111");
    expect(await screen.findByText("That code is not right")).toBeTruthy();
    const box = screen.getByLabelText("Six-digit code") as HTMLInputElement;
    expect(box.value).toBe("");
    expect(document.activeElement).toBe(box);
    await typeCode("123456");
    expect(await screen.findByText("Billing address changed")).toBeTruthy();
  });

  it.each([
    ["billing_code_expired", "That code is no longer valid."],
    ["billing_code_used_up", "Too many wrong codes were entered."],
  ])("goes back to the address when the change is over (%s), saying why, with the address still typed", async (code, words) => {
    let over = false;
    await show({
      [`GET ${PATH}`]: () => (over ? BILLING_ADDRESS : waiting(LONG_AGO)),
      [`POST ${PATH}/confirm`]: () => {
        over = true;
        return refusal(code, words, "Enter the new address again to get a new code.");
      },
    });
    await open();
    await press("Enter the code");
    await typeCode("123456");
    const box = (await screen.findByLabelText("New billing address", { selector: "input" })) as HTMLInputElement;
    expect(box.value).toBe(NEW);
    expect(document.activeElement).toBe(box);
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByText("Enter the new address again to get a new code.")).toBeTruthy();
  });

  it("says the address changed when the answer to the first press was lost", async () => {
    let tries = 0;
    await show({
      [`GET ${PATH}`]: () => (tries > 0 ? MOVED : waiting(LONG_AGO)),
      [`POST ${PATH}/confirm`]: () => (++tries === 1 ? noReply() : refusal("billing_code_expired", "That code is no longer valid.")),
    });
    await open();
    await press("Enter the code");
    await typeCode("123456");
    await screen.findByRole("alert");
    await press("Use this address");
    expect(await screen.findByText("Billing address changed")).toBeTruthy();
    expect(screen.queryByText("That code is no longer valid.")).toBeNull();
  });

  it("sends another code, and says why when it may not", async () => {
    let asked = 0;
    const { calls } = await show({
      [`GET ${PATH}`]: waiting(LONG_AGO),
      [`POST ${PATH}/resend`]: () =>
        ++asked === 1
          ? refusal("billing_codes_too_many", "You have asked for many codes in the last hour.", "Wait an hour, then try again.")
          : waiting(),
    });
    await open();
    await press("Enter the code");
    await press("Send a new code");
    expect(await screen.findByText("You have asked for many codes in the last hour.")).toBeTruthy();
    await press("Send a new code");
    expect(await screen.findByText(/A new code is on its way/)).toBeTruthy();
    expect(screen.queryByText("You have asked for many codes in the last hour.")).toBeNull();
    expect(posts(calls, `${PATH}/resend`)).toHaveLength(2);
  });

  it("shows a change that waits when the page is opened again, to finish or to start over", async () => {
    const { calls, container } = await show({ [`GET ${PATH}`]: waiting() });
    const row = await screen.findByRole("button", { name: "Billing address" });
    await waitFor(() => expect(row.closest("section")?.textContent).toContain("Code to enter"));
    await open();
    expect(screen.getByText("A new address waits for its code").closest("[data-notice]")?.textContent).toContain(NEW);
    await expectNoA11yViolations(container, "billing address, a change waiting");
    await press("Enter the code");
    await screen.findByLabelText("Six-digit code");
    await expectNoA11yViolations(container, "billing address, the code");
    await press("Use another address");
    await expectNoA11yViolations(container, "billing address, a new one");
    // Within a minute of the last code: said beside the button, and nothing is sent.
    expect(screen.getByText(/You can send another code in \d+s\./)).toBeTruthy();
    await ask("third@sritraders.in");
    expect(posts(calls, PATH)).toHaveLength(0);
    await press("Cancel");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Use another address" }));
  });

  it("offers to add one where there is none, and tells no old address", async () => {
    await show({
      [`GET ${PATH}`]: { ...BILLING_ADDRESS, address: null },
      [`POST ${PATH}`]: { ...waiting(), address: null },
    });
    await open();
    expect(screen.getByText("No billing address")).toBeTruthy();
    await press("Add an address");
    await ask();
    await typeCode("123456");
    const news = await screen.findByText("Billing address changed");
    expect(news.closest("[data-notice]")?.textContent).not.toContain("old address");
  });

  it("says when it belongs to somebody who left the team", async () => {
    await show({ [`GET ${PATH}`]: { ...BILLING_ADDRESS, left_the_team: true } });
    await open();
    expect(screen.getByText("This address belongs to someone who left your team.")).toBeTruthy();
    expect(screen.getByText("Left your team")).toBeTruthy();
  });

  it("says when our emails do not arrive, and tries again", async () => {
    let cleared = false;
    await show({
      [`GET ${PATH}`]: () => ({ ...BILLING_ADDRESS, problem: cleared ? null : "bounced" }),
      "POST /v1/notifications/email-health/retry": () => {
        cleared = true;
        return { bouncing: [] };
      },
    });
    await open();
    expect(screen.getByText("Our emails to this address do not arrive.")).toBeTruthy();
    await press("Try again");
    await waitFor(() => expect(screen.queryByText("Our emails to this address do not arrive.")).toBeNull());
  });

  it("says so when it did not load", async () => {
    await show({ [`GET ${PATH}`]: problem(503, { title: "Try again in a moment", detail: "We could not check that just now.", kind: "transient" }) });
    await open();
    expect(await screen.findByText("Your billing address did not load.")).toBeTruthy();
    expect(screen.queryByText("No billing address")).toBeNull();
  });

  it.each([
    ["staff", { ...OWNER_ME, role: "staff", permissions: ["org:read"] }],
    ["one of our people viewing the account", { ...OWNER_ME, impersonating: true }],
  ])("is not drawn for %s, and the read is not sent", async (_who, me) => {
    const { calls } = await renderClientPage(ROW, { "/v1/me": me });
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/me")).toBe(true));
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByRole("button", { name: "Billing address" })).toBeNull();
    expect(calls.some((c) => c.path.startsWith(PATH))).toBe(false);
  });
});
