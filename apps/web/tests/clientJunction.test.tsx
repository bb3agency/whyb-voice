import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ClientConsoleJunction from "@/app/c/page";
import { CLIENT_SIGN_IN_PATH } from "@/lib/authn/clientAuthn";
import { signedInDestination } from "@/lib/authn/wayOnward";

import { problem, renderClientPage } from "./harness";

/** E2E audit OB-34: the junction's failure said "there is no list of yours to choose from yet". */
describe("the console junction when it cannot open an account", () => {
  it("says what to do in one line and offers one button", async () => {
    await renderClientPage(<ClientConsoleJunction />, {
      "/v1/me": problem(500, { title: "Server error", detail: "Something went wrong." }),
    });
    expect(await screen.findByText("We could not open your dashboard")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe(CLIENT_SIGN_IN_PATH);
    expect(document.body.textContent).not.toContain("no list of yours");
  });
});

describe("the console junction for a person whose only account is closed", () => {
  it("says so and lets them start again, not sign in to the same page", async () => {
    await renderClientPage(<ClientConsoleJunction />, {
      "/v1/me": problem(403, {
        type: "https://whybvoice.com/problems/account_closed",
        detail: "This account is closed. We delete its calls and people's details on 26 Jan 2027. Until then it can be opened again.",
      }),
    });
    expect(await screen.findByRole("heading", { name: "This account is closed" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Set up a new business" }).getAttribute("href")).toContain("/signup/business");
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Sign in again" })).toBeNull();
  });
});

describe("the console junction for a person in more than one account", () => {
  it("lists the accounts to choose from, never the API's own words", async () => {
    await renderClientPage(<ClientConsoleJunction />, {
      "/v1/me": problem(400, {
        type: "https://whybvoice.com/problems/org_required",
        title: "Account not specified",
        detail: "You belong to more than one account; name one.",
      }),
      "/v1/auth/client/accounts": {
        accounts: [
          { slug: "rytu-khata", name: "Rytu Khata", role: "owner" },
          { slug: "rytu-khata-trial", name: "Rytu Khata Trial", role: "staff" },
        ],
        more: false,
      },
    });
    expect(await screen.findByText("Choose a business")).toBeTruthy();
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toContain("/c/rytu-khata");
    expect(hrefs).toContain("/c/rytu-khata-trial");
    expect(screen.getByText("Rytu Khata Trial")).toBeTruthy();
    // The role's name on the Team page and in the sidebar.
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(screen.getByText("Staff")).toBeTruthy();
    expect(document.body.textContent).not.toContain("X-Org-Slug");
  });
});

describe("the console junction from the button in a WhatsApp message", () => {
  it.each(["billing", "campaigns"])("goes on to the %s page of the business that is chosen", async (page) => {
    window.history.replaceState(null, "", `/c?open=${page}`);
    try {
      await renderClientPage(<ClientConsoleJunction />, {
        "/v1/me": problem(400, { type: "https://whybvoice.com/problems/org_required", title: "Account not specified" }),
        "/v1/auth/client/accounts": { accounts: [{ slug: "rytu-khata", name: "Rytu Khata", role: "owner" }], more: false },
      });
      expect((await screen.findByRole("link", { name: /Rytu Khata/ })).getAttribute("href")).toBe(`/c/rytu-khata/${page}`);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("the console junction for a person with no business yet", () => {
  it("sends them to set one up, with the partner's code they came with", async () => {
    const replace = vi.fn();
    const real = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: Object.assign(new URL("https://app.whybvoice.com/c?partner=TILES24"), { replace }),
    });
    try {
      await renderClientPage(<ClientConsoleJunction />, {
        "/v1/me": problem(403, { type: "https://whybvoice.com/problems/forbidden", title: "No business" }),
      });
      await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/signup/business?partner=TILES24"));
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: real });
    }
  });
});

describe("a person whose only business was closed", () => {
  const routes = (code: string) => ({
    "/v1/me": problem(403, { type: `https://whybvoice.com/problems/${code}`, title: "Account closed", detail: "This account has been closed." }),
    "/v1/auth/client/accounts": { accounts: [], more: false },
  });

  it("goes to that page after signing in, and a new person still to the set-up form", async () => {
    window.localStorage.clear();
    await renderClientPage(<p>signing in</p>, routes("account_closed"));
    expect(await signedInDestination()).toBe("/c");
    window.localStorage.clear();
    await renderClientPage(<p>signing in</p>, routes("forbidden"));
    expect(await signedInDestination()).toBe("/signup/business");
  });
});
