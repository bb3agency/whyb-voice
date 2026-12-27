import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ClientAccountPage from "@/app/c/[slug]/account/page";
import { clientAuthn } from "@/lib/authn/clientAuthn";

import { problem, renderClientPage } from "./harness";
import { OWNER_ME } from "./fixtures/sharedReads";

/** A person moves their own login to another email address, on Your account. */
const ASK = "POST /v1/auth/client/email/change";
const CONFIRM = "POST /v1/auth/client/email/confirm";
const OLD = "old@clinic.example";
const NEW = "new@clinic.example";

const refusal = (status: number, code: string, detail: string) =>
  problem(status, { type: `urn:whyb:x/${code}`, title: "Refused", detail, kind: "validation" });

async function open(over: Record<string, unknown> = {}) {
  let me: Record<string, unknown> = { ...OWNER_ME, email: OLD, name: "Asha", impersonating: false };
  const rendered = await renderClientPage(<ClientAccountPage />, {
    "/v1/me": () => me,
    "/v1/billing-address": { address: OLD, blocked: null, left_the_team: false, pending: null },
    [ASK]: () => new Response(null, { status: 202 }),
    [CONFIRM]: () => {
      me = { ...me, email: NEW };
      return { revoked: 1, google_unlinked: true };
    },
    ...over,
  });
  fireEvent.click(await screen.findByRole("button", { name: "Change your email address" }));
  return rendered;
}

async function askFor(email = NEW, password = "guntur-chilli-yard") {
  fireEvent.change(screen.getByLabelText("New email address"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Current password", { selector: "input" }), { target: { value: password } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
  });
}

const typeCode = async (code: string) => {
  await act(async () => {
    fireEvent.change(await screen.findByLabelText(/Six-digit code/), { target: { value: code } });
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
  clientAuthn.reset();
});

describe("changing the email address of your own login", () => {
  it("asks for the password, then the code, and says what changed and what did not", async () => {
    const { calls } = await open();
    expect(screen.getByText(/Signs out your other devices and ends sign-in with Google/)).toBeTruthy();
    await askFor();
    expect(await screen.findByText(NEW)).toBeTruthy();
    await typeCode("482913");
    expect(await screen.findByText(/Email changed\. Sign in with this address from now on\./)).toBeTruthy();
    expect(screen.getByText(/signed you out of 1 other device/)).toBeTruthy();
    expect(screen.getByText(/Google no longer signs you in/)).toBeTruthy();
    // The bills are a setting of their own, with the way to it.
    expect(await screen.findByText(/Bills and account emails still go to/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe(
      "/c/acme/settings#billing-address",
    );
    const sent = calls.filter((c) => c.method === "POST" && c.path.includes("/email/"));
    expect(sent.map((c) => JSON.parse(c.body ?? "{}"))).toEqual([
      { email: NEW, current_password: "guntur-chilli-yard" },
      { email: NEW, code: "482913" },
    ]);
  });

  it("says a wrong password and a useless address at their own boxes", async () => {
    const answers = [
      refusal(401, "invalid_current_password", "x"),
      refusal(422, "email_undeliverable", "x"),
    ];
    await open({ [ASK]: () => answers.shift() });
    await askFor();
    expect(await screen.findByText("That is not your current password.")).toBeTruthy();
    await askFor("other@clinic.example");
    expect(await screen.findByText("Our emails to this address came back. Use another one.")).toBeTruthy();
    expect(screen.queryByLabelText(/Six-digit code/)).toBeNull();
  });

  it("sends somebody who signs in with Google to choose a password first", async () => {
    await open({ [ASK]: refusal(422, "password_not_set", "x") });
    await askFor();
    expect(await screen.findByText("You sign in with Google, so you have no password yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Choose one" }).getAttribute("href")).toBe("/auth/forgot-password");
  });

  it("keeps the code step after a wrong code, and can be left", async () => {
    await open({ [CONFIRM]: refusal(401, "invalid_code", "x") });
    await askFor();
    await typeCode("111111");
    expect(await screen.findByText("That code did not match. Check your latest email.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText(/Six-digit code/)).toBeNull());
    expect(screen.getByText("clinic.", { exact: false })).toBeTruthy();
  });
});
