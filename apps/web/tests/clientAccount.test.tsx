import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import SignInAccountPage from "@/app/(auth)/auth/account/page";
import AccountPage from "@/app/c/[slug]/account/page";
import { VIEW_AS_ADMIN, VIEW_AS_PARAM } from "@/lib/api/session";
import { clientAuthn } from "@/lib/authn/clientAuthn";

import { noContent, problem, renderClientPage, stubApi, type Routes } from "./harness";

/**
 * Your account, inside the console (`/c/<slug>/account`), and `/auth/account`, which keeps the
 * people with no business and sends everyone else there.
 *
 * The page says which account this login is in only in the server's words: when the read fails it
 * names nobody, because a placeholder name cannot be told apart from a dead API.
 */

const SLUG = "sri-lakshmi-dental";

const ME = {
  user_id: "0192f0aa-0000-7000-8000-0000000000c1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: false,
  email: "lakshmi@example.com",
  name: "Lakshmi Rao",
  organization: {
    id: "0192f0aa-0000-7000-8000-0000000000d1",
    name: "Sri Lakshmi Dental",
    slug: SLUG,
    status: "active",
  },
};

const STAFF_ME = { ...ME, role: "staff", permissions: ["org:read"] };

const DOWN = problem(503, {
  type: "urn:whyb:common/unavailable",
  title: "Service unavailable",
  detail: "We could not reach the account service.",
  kind: "server",
});

const renderAccount = async (routes: Routes) =>
  (await renderClientPage(<AccountPage />, routes, SLUG)).calls;

afterEach(() => {
  vi.unstubAllGlobals();
  clientAuthn.reset();
});

describe("your account in the console", () => {
  it("names the person, the business and the role the server answered with", async () => {
    await renderAccount({ "/v1/me": ME });

    expect(await screen.findByText("Lakshmi Rao")).toBeTruthy();
    expect(screen.getByText("lakshmi@example.com")).toBeTruthy();
    expect(screen.getByText("Sri Lakshmi Dental")).toBeTruthy();
    expect(screen.getByText(/, owner of/).textContent).toContain("Lakshmi Rao, owner of Sri Lakshmi Dental");
    expect(screen.getByText(new RegExp(`/c/${SLUG}$`))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "About your role" }));
    expect(screen.getByText("You can change settings and invite colleagues.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the team" }).getAttribute("href")).toBe(
      `/c/${SLUG}/settings/team`,
    );
  });

  it("tells a staff member whose the settings are", async () => {
    await renderAccount({ "/v1/me": STAFF_ME });

    fireEvent.click(await screen.findByRole("button", { name: "About your role" }));
    expect(screen.getByText("The owner manages settings, billing and the team.")).toBeTruthy();
  });

  it("names nobody when the read fails, and keeps the sign-in controls", async () => {
    await renderAccount({ "/v1/me": DOWN });

    expect(await screen.findByText(/could not reach the account service/)).toBeTruthy();
    expect(screen.queryByText("Sri Lakshmi Dental")).toBeNull();
    expect(screen.queryByRole("button", { name: "About your role" })).toBeNull();
    // Offering "Add" here would tell somebody with a number that they have none.
    expect(screen.queryByRole("button", { name: "Add your mobile number" })).toBeNull();
    expect(screen.getByRole("button", { name: "Change your password" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out everywhere" })).toBeTruthy();
  });

  it("says what a verified address is for", async () => {
    await renderAccount({ "/v1/me": ME });

    expect(await screen.findByText(/^Sign-in codes go to/)).toBeTruthy();
    expect(screen.getByText("Verified")).toBeTruthy();
  });
});

describe("ending every session", () => {
  it("asks first, and keeps a refusal inside the question", async () => {
    const calls = await renderAccount({
      "/v1/me": ME,
      "POST /v1/auth/client/logout/all": problem(503, {
        type: "urn:whyb:common/unavailable",
        title: "Service unavailable",
        detail: "We could not reach the sign-in service.",
        kind: "server",
      }),
    });

    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Sign out everywhere" }));
    });
    // One click opens the question; nothing has been sent yet.
    const dialog = screen.getByRole("dialog", { name: "Sign out everywhere?" });
    expect(calls.some((c) => c.path.endsWith("/logout/all"))).toBe(false);

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Sign out everywhere" }));
    });
    expect(calls.some((c) => c.path.endsWith("/logout/all"))).toBe(true);
    // The refusal is where the decision is being made, not behind a closed dialog.
    expect(await within(dialog).findByText(/could not reach the sign-in service/)).toBeTruthy();
  });
});

describe("/auth/account", () => {
  async function renderSignInAccount(me: unknown) {
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, hash: "#mobile-number", replace });
    stubApi({ "/v1/me": me });
    await act(async () => {
      render(<SignInAccountPage />);
    });
    return replace;
  }

  it("draws no frame of its own for a person it is about to send on", async () => {
    await renderSignInAccount(ME);

    // The console's page has the one frame they see.
    expect(await screen.findByText("Opening your account…")).toBeTruthy();
    expect(screen.queryByText("Client dashboard")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("sends a person in a business to the console's page, on the same row", async () => {
    const replace = await renderSignInAccount(ME);

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(`/c/${SLUG}/account#mobile-number`));
    expect(screen.queryByRole("button", { name: "Sign out everywhere" })).toBeNull();
  });

  it.each([
    ["an answer without a business", { ...ME, role: null, organization: null }, true],
    [
      "the refusal a new login gets",
      problem(403, { type: "urn:whyb:auth/forbidden", title: "No", detail: "No account.", kind: "auth" }),
      false,
    ],
  ])("offers a login with no business the way to set one up: %s", async (_, answer, hasAddress) => {
    const replace = await renderSignInAccount(answer);

    expect(await screen.findByText("You have no business here yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Set up your business" }).getAttribute("href")).toBe("/signup/business");
    expect(screen.getByRole("button", { name: "Sign out everywhere" })).toBeTruthy();
    // "Verified" is said only of an address that is on the screen.
    expect(screen.queryAllByText("Verified")).toHaveLength(hasAddress ? 1 : 0);
    expect(screen.queryAllByText("Not loaded")).toHaveLength(hasAddress ? 0 : 1);
    // There is no console to go back to.
    expect(screen.queryByRole("link", { name: "Back to your dashboard" })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("stays when the read fails, says the address is not loaded, and can ask again", async () => {
    const replace = await renderSignInAccount(DOWN);

    expect(await screen.findByText(/Your sign-in is fine/)).toBeTruthy();
    expect(screen.getByText("Not loaded")).toBeTruthy();
    expect(screen.queryByText("Verified")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to your dashboard" }).getAttribute("href")).toBe("/c");
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("verifying the address", () => {
  it("keeps the keyboard at the row: into the panel, and back to the row once it is verified", async () => {
    let verified = false;
    stubApi({
      "/v1/me": { ...ME, role: null, organization: null },
      "GET /v1/auth/client/session": () => ({
        realm: "client",
        subject_id: ME.user_id,
        mfa_complete: false,
        email_verified: verified,
        idle_timeout_seconds: 43_200,
        stay_signed_in: false,
      }),
      "POST /v1/auth/client/otp/request": noContent(),
      "POST /v1/auth/client/otp/verify": () => {
        verified = true;
        return noContent();
      },
    });
    await act(async () => {
      render(<SignInAccountPage />);
    });

    fireEvent.click(await screen.findByRole("button", { name: "Verify" }));
    const send = screen.getByRole("button", { name: "Email me a code" });
    expect(document.activeElement).toBe(send);

    await act(async () => {
      fireEvent.click(send);
    });
    await act(async () => {
      fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
    });
    const pill = await screen.findByText("Verified");
    await vi.waitFor(() => expect(document.activeElement?.contains(pill)).toBe(true));
    expect(document.activeElement?.textContent).toContain("lakshmi@example.com");
  });
});

describe("an operator viewing the account", () => {
  it("is shown none of the person's sign-in", async () => {
    window.history.replaceState(null, "", `/?${VIEW_AS_PARAM}=${VIEW_AS_ADMIN}`);
    await renderAccount({ "/v1/me": ME });

    expect(await screen.findByText(/belongs to the person signed in/)).toBeTruthy();
    expect(screen.queryByText("lakshmi@example.com")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change your password" })).toBeNull();
  });
});
