import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import ClientSignInPage from "@/app/(auth)/auth/sign-in/page";
import { CreateAccountForm } from "@/components/authn/createAccountForm";

import { problem, stubApi } from "./harness";

/** Frontend audit 8 Nov 2026, lane W1: the account doors. */

const SIGNED_OUT = { "GET /v1/auth/client/session": problem(401, { code: "unauthorized" }) };

describe("the sign-in page's Google button", () => {
  it("is not there, and Google is not named, where the server has it off", async () => {
    stubApi({
      ...SIGNED_OUT,
      "GET /v1/auth/client/sign-in-options": { google: false, self_serve_signup: true },
    });
    await act(async () => {
      render(<ClientSignInPage />);
    });
    const form = (await screen.findByLabelText("Email address")).closest("form");
    expect(form?.textContent).not.toContain("Google");
  });

  it("is there where the server has it on", async () => {
    stubApi({
      ...SIGNED_OUT,
      "GET /v1/auth/client/sign-in-options": { google: true, self_serve_signup: true },
    });
    await act(async () => {
      render(<ClientSignInPage />);
    });
    expect(await screen.findByRole("button", { name: "Continue with Google" })).toBeTruthy();
  });
});

describe("creating an account with a refused code", () => {
  it("says the same for a wrong code and an expired one, so a stranger learns nothing", async () => {
    const said: string[] = [];
    for (const code of ["invalid_code", "code_expired"]) {
      stubApi({
        "GET /v1/auth/client/sign-in-options": { google: false, self_serve_signup: true },
        "POST /v1/auth/client/signup/start": null,
        "POST /v1/auth/client/signup/complete": problem(401, { type: `urn:whyb:auth/${code}` }),
      });
      const { unmount } = render(
        <QueryClientProvider client={new QueryClient()}>
          <CreateAccountForm onCreated={() => undefined} />
        </QueryClientProvider>,
      );
      fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "a@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
      fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
      fireEvent.change(screen.getByLabelText("Choose a password"), { target: { value: "correct horse battery" } });
      fireEvent.click(screen.getByRole("button", { name: "Create my account" }));
      said.push((await screen.findByRole("alert")).textContent ?? "");
      unmount();
    }
    expect(said[0]).toBe("That code did not work. Check it, or send a new one.");
    expect(said[1]).toBe(said[0]);
  });
});

describe("creating an account, going back to change the address", () => {
  it("does not greet the next address with the last one's refusal", async () => {
    stubApi({
      "GET /v1/auth/client/sign-in-options": { google: false, self_serve_signup: true },
      "POST /v1/auth/client/signup/start": null,
      "POST /v1/auth/client/signup/complete": problem(401, { code: "invalid_code" }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <CreateAccountForm onCreated={() => undefined} />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    await screen.findByText("Check your email");

    const boxes = screen.getAllByRole("textbox").filter((el) => el.getAttribute("name") !== "name");
    fireEvent.change(boxes[0], { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("Choose a password"), {
      target: { value: "correct horse battery" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create my account" }));
    expect(await screen.findByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Use a different email address/ }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "b@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    await screen.findByText("Check your email");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
