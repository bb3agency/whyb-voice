import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Providers } from "@/app/providers";
import { CreateAccountForm } from "@/components/authn/createAccountForm";
import { EmailVerificationPanel } from "@/components/authn/emailVerificationPanel";
import { PasswordRow } from "@/components/authn/passwordRow";
import { clientAuthn } from "@/lib/authn/clientAuthn";

import { noReply, problem, stubApi } from "./harness";

/**
 * The server did it and its answer never came back. The person presses again, and the second
 * answer is a refusal of a code or a password that the first try has already spent: read by
 * itself it says they typed something wrong.
 */

const refusal = (code: string) =>
  problem(401, { type: `urn:whyb:auth/${code}`, title: "No", detail: "No.", kind: "auth" });

/** The first answer is lost; every later one is `then`. */
function lostThen(then: unknown) {
  let first = true;
  return () => {
    if (!first) return then;
    first = false;
    return noReply();
  };
}

afterEach(() => {
  clientAuthn.reset();
  vi.unstubAllGlobals();
});

describe("a password change nobody heard back from", () => {
  it("does not call the old password wrong without saying the new one may be in force", async () => {
    stubApi({ "POST /v1/auth/client/password/change": lostThen(refusal("invalid_current_password")) });
    render(
      <Providers>
        <PasswordRow realm="client" changePassword={(input) => clientAuthn.changePassword(input)} />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Change your password" }));
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "the old one" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "three words apart" } });
    fireEvent.change(screen.getByLabelText("Type it again"), { target: { value: "three words apart" } });
    fireEvent.submit(screen.getByRole("form", { name: "Change your password" }));
    expect((await screen.findByRole("alert")).textContent).toContain("We got no answer.");
    fireEvent.submit(screen.getByRole("form", { name: "Change your password" }));
    expect(await screen.findByText("That did not match. Your password may be changed already.")).toBeTruthy();
  });
});

describe("an account nobody heard was made", () => {
  it("offers sign-in beside the refusal of the spent code", async () => {
    stubApi({
      "GET /v1/auth/client/sign-in-options": { google: false, self_serve_signup: true },
      "POST /v1/auth/client/signup/start": null,
      "POST /v1/auth/client/signup/complete": lostThen(refusal("invalid_code")),
    });
    render(
      <Providers>
        <CreateAccountForm onCreated={() => undefined} />
      </Providers>,
    );
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("Choose a password"), { target: { value: "correct horse battery" } });
    const form = screen.getByLabelText("Choose a password").closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    await screen.findByText(/We got no answer/);
    expect(screen.queryByRole("link", { name: "Try to sign in" })).toBeNull();
    fireEvent.submit(form);
    expect((await screen.findByRole("link", { name: "Try to sign in" })).getAttribute("href")).toBe("/auth/sign-in");
  });
});

describe("an address nobody heard was verified", () => {
  const verify = async (verified: boolean) => {
    const onVerified = vi.fn();
    stubApi({
      "POST /v1/auth/client/otp/request": {},
      "POST /v1/auth/client/otp/verify": lostThen(refusal("invalid_code")),
      "GET /v1/auth/client/session": { realm: "client", email_verified: verified },
    });
    render(
      <Providers>
        <EmailVerificationPanel authn={clientAuthn} onVerified={onVerified} />
      </Providers>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    const box = (await screen.findByLabelText("Six-digit code")) as HTMLInputElement;
    await act(async () => {
      fireEvent.change(box, { target: { value: "123456" } });
    });
    await screen.findByText(/We got no answer/);
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    return onVerified;
  };

  it("is taken as verified when the session says so", async () => {
    const onVerified = await verify(true);
    await waitFor(() => expect(onVerified).toHaveBeenCalledTimes(1));
  });

  it("is still a wrong code when the session says not", async () => {
    const onVerified = await verify(false);
    expect(await screen.findByText("That code did not match. Check your latest email.")).toBeTruthy();
    expect(onVerified).not.toHaveBeenCalled();
  });
});

describe("a session ended in another tab", () => {
  it("is told to the console by a refused request of the account page", async () => {
    stubApi({
      "POST /v1/auth/client/otp/request": refusal("unauthorized"),
      "GET /v1/auth/client/session": refusal("unauthorized"),
    });
    const gone = vi.fn();
    const stop = clientAuthn.onSessionGone(gone);
    await expect(clientAuthn.requestEmailCode()).rejects.toBeTruthy();
    expect(gone).toHaveBeenCalledTimes(1);
    // Asking whether it is over is the question itself, and is not reported again.
    await expect(clientAuthn.readSession()).rejects.toBeTruthy();
    expect(gone).toHaveBeenCalledTimes(1);
    stop();
  });
});
