import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import GoogleCallbackPage from "@/app/(auth)/auth/google/callback/page";
import ClientSignInPage from "@/app/(auth)/auth/sign-in/page";
import { ConsoleOpening } from "@/app/c/ConsoleOpening";
import ClientConsoleJunction from "@/app/c/page";
import { useSignOut } from "@/components/authn/sidebarSignOut";
import { ToastProvider } from "@/components/arc/toast";
import { Providers } from "@/app/providers";
import { clientAuthn } from "@/lib/authn/clientAuthn";
import { SignedOutToast } from "@/components/authn/signedOutToast";
import { ClientSessionGate, ClientSessionProvider } from "@/lib/authn/clientSession";
import { lastPlace, rememberPlace } from "@/lib/authn/lastPlace";
import { forgetSession, hadSession, rememberSession } from "@/lib/authn/signedOutNotice";

import { problem, stillLoading, stubApi } from "./harness";

/**
 * THE WAY IN AND OUT OF THE CONSOLE (founder, 23 Dec 2026): from the press to the page there is one
 * screen, the console opening, and never a page of its own between; and signing out lands on a
 * form, not on grey bars.
 */

const replace = vi.fn();
let pathname = "/c";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

const SIGNED_OUT = problem(401, {
  type: "urn:whyb:auth/unauthorized",
  title: "Unauthorized",
  detail: "Your session is not valid. Sign in again.",
  kind: "auth",
});

beforeEach(() => {
  replace.mockClear();
  window.sessionStorage.clear();
  window.localStorage.clear();
  clientAuthn.reset();
  pathname = "/c";
});
afterEach(() => vi.unstubAllGlobals());

async function show(ui: React.ReactElement, routes: Parameters<typeof stubApi>[0]) {
  const calls = stubApi(routes);
  await act(async () => void render(ui));
  return calls;
}

/** The console's own frame: its menu, and the page's place in it. */
const frame = () => document.querySelector("[data-app-shell]");

describe("the console opening", () => {
  it("is the dashboard's shape until an account is known, and the asked-for page's after", () => {
    const { rerender } = render(<ConsoleOpening />);
    expect(frame()?.textContent).toContain("Dashboard");
    expect(document.querySelector("[data-loading-shape]")?.getAttribute("data-loading-shape")).toBe("columns");
    rerender(<ConsoleOpening at="/c/sri/calls?status=missed" />);
    expect(document.querySelector("[data-loading-shape]")?.getAttribute("data-loading-shape")).toBe("list");
  });

  it("over another page it is only seen, and says so in words", () => {
    render(<ConsoleOpening over />);
    expect(frame()?.hasAttribute("inert")).toBe(true);
    expect(screen.getByText("Opening your dashboard…").getAttribute("role")).toBe("status");
  });
});

describe("/c", () => {
  it("is the console opening from the server's first paint, never the sign-in page's frame", () => {
    const html = renderToStaticMarkup(<ClientConsoleJunction />);
    expect(html).toContain("data-app-shell");
    expect(html).not.toContain("Client dashboard");
  });

  it("goes on to the account inside the app, with nothing else drawn on the way", async () => {
    await show(<ClientConsoleJunction />, {
      "/v1/me": {
        user_id: "u1",
        permissions: [],
        impersonating: false,
        organization: { id: "o1", slug: "sri", name: "Sri Clinic" },
      },
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/c/sri"));
    expect(frame()).not.toBeNull();
    expect(screen.queryByText("Client dashboard")).toBeNull();
  });

  it("keeps the frame drawn while a signed-out person is sent to the door", async () => {
    await show(<ClientConsoleJunction />, { "GET /v1/auth/client/session": SIGNED_OUT });
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/sign-in?next=%2Fc"));
    expect(frame()).not.toBeNull();
  });
});

describe("the sign-in page", () => {
  it("draws its form at once, while the session is still being asked about", async () => {
    pathname = "/auth/sign-in";
    expect(renderToStaticMarkup(<ClientSignInPage />)).toContain("Email address");
    await show(<ClientSignInPage />, { "GET /v1/auth/client/session": stillLoading() });
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(screen.queryByText("Checking…")).toBeNull();
  });
});

describe("the return from Google", () => {
  it("is the console opening while the sign-in finishes, for a browser last in a dashboard", async () => {
    rememberPlace("dashboard");
    window.history.replaceState(null, "", "/auth/google/callback?code=c&state=s");
    await show(<GoogleCallbackPage />, { "POST /v1/auth/client/google/complete": stillLoading() });
    expect(frame()).not.toBeNull();
    expect(screen.queryByText("Signing you in")).toBeNull();
  });

  it("is the set-up form's shape for a browser that was last there, and never a dashboard", async () => {
    rememberPlace("setup");
    window.history.replaceState(null, "", "/auth/google/callback?code=c&state=s");
    await show(<GoogleCallbackPage />, { "POST /v1/auth/client/google/complete": stillLoading() });
    expect(screen.getByRole("heading", { name: "Tell us about your business" })).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it("paints neither from the server, and guesses neither in a browser that has been in none", async () => {
    window.history.replaceState(null, "", "/auth/google/callback?code=c&state=s");
    const html = renderToStaticMarkup(<GoogleCallbackPage />);
    expect(html).not.toContain("data-app-shell");
    expect(html).not.toContain("Tell us about your business");
    await show(<GoogleCallbackPage />, { "POST /v1/auth/client/google/complete": stillLoading() });
    expect(frame()).toBeNull();
    expect(screen.getByRole("heading", { name: "Signing you in" })).toBeTruthy();
  });

  it("shows no console to somebody who cancelled", async () => {
    window.history.replaceState(null, "", "/auth/google/callback?error=access_denied");
    await show(<GoogleCallbackPage />, {});
    expect(await screen.findByRole("heading", { name: "Google sign-in was cancelled" })).toBeTruthy();
    expect(frame()).toBeNull();
  });
});

describe("signing in with a password", () => {
  const signIn = async (accounts: unknown[]) => {
    pathname = "/auth/sign-in";
    const onward = vi.fn();
    vi.stubGlobal("location", { ...window.location, href: window.location.href, search: "", pathname, assign: onward });
    await show(<ClientSignInPage />, {
      "GET /v1/auth/client/session": SIGNED_OUT,
      "POST /v1/auth/client/login": { status: "authenticated" },
      "GET /v1/auth/client/accounts": { accounts, more: false },
      // Asked only of somebody with no business to open: whether theirs was closed.
      ...(accounts.length === 0
        ? { "GET /v1/me": problem(403, { type: "https://whybvoice.com/problems/forbidden", title: "No business" }) }
        : {}),
    });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "owner@sri.example" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "sample-pass-1" } });
    await act(async () => screen.getByRole("button", { name: "Sign in" }).click());
    return onward;
  };

  it("goes back to the business form a person left, drawn as that form meanwhile", async () => {
    rememberPlace("setup");
    const onward = await signIn([]);
    await waitFor(() => expect(onward).toHaveBeenCalledWith("/signup/business"));
    expect(screen.getByRole("heading", { name: "Tell us about your business" })).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it("goes to the dashboard once there is a business, whatever this browser remembers", async () => {
    rememberPlace("setup");
    const onward = await signIn([{ slug: "sri", name: "Sri", role: "owner" }]);
    await waitFor(() => expect(onward).toHaveBeenCalledWith("/c"));
    expect(lastPlace()).toBe("dashboard");
  });
});

describe("signing out", () => {
  function SignOut() {
    const { signOut } = useSignOut({
      authn: { realm: "client", signOut: () => Promise.resolve(1) },
      signInPath: "/auth/sign-in",
      asToast: true,
    });
    return (
      <button type="button" onClick={signOut}>
        Sign out
      </button>
    );
  }

  it("leaves no mark that this tab is signed in, so the next page does not wait on one", async () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    rememberSession("client");
    await act(async () => {
      render(
        <Providers>
          <ToastProvider>
            <SignOut />
          </ToastProvider>
        </Providers>,
      );
    });
    expect(hadSession("client")).toBe(true);
    await act(async () => screen.getByRole("button", { name: "Sign out" }).click());
    await waitFor(() => expect(hadSession("client")).toBe(false));
  });
});

describe("a partner's code, which can never be added to an account later", () => {
  const go = async (search: string, routes: Parameters<typeof stubApi>[0]) => {
    const onward = vi.fn();
    window.history.replaceState(null, "", `/auth/google/callback?${search}`);
    vi.stubGlobal("location", { ...window.location, href: window.location.href, replace: onward });
    await show(<GoogleCallbackPage />, routes);
    return onward;
  };

  it("goes with a new Google account to the form that names the business", async () => {
    const onward = await go("code=c&state=s", {
      "POST /v1/auth/client/google/complete": {
        next: "/c?partner=ABC12",
        account_created: true,
        joined_slug: null,
        invitation_mismatch: false,
        has_business: false,
      },
    });
    await waitFor(() => expect(onward).toHaveBeenCalledWith("/signup/business?partner=ABC12"));
  });

  it("is on both ways on after Google was cancelled, kept by the tab", async () => {
    window.sessionStorage.setItem("whyb.google-next", "/c?partner=ABC12");
    await go("error=access_denied&state=s", {});
    expect(window.sessionStorage.getItem("whyb.google-next")).toBeNull();
    expect((await screen.findByRole("link", { name: "Get started" })).getAttribute("href")).toBe(
      "/signup?partner=ABC12",
    );
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe(
      "/auth/sign-in?next=%2Fc%3Fpartner%3DABC12",
    );
    expect(screen.queryByText("Sent by a partner? Open their link again.")).toBeNull();
  });

  it("is asked for again after Google was cancelled in a tab that kept nothing", async () => {
    await go("error=access_denied&state=s", {});
    expect((await screen.findByRole("link", { name: "Get started" })).getAttribute("href")).toBe("/signup");
    expect(screen.getByText("Sent by a partner? Open their link again.")).toBeTruthy();
  });

  it("is on Get started at the sign-in page", async () => {
    pathname = "/auth/sign-in";
    window.history.replaceState(null, "", "/auth/sign-in?next=%2Fc%3Fpartner%3DABC12");
    await show(<ClientSignInPage />, { "GET /v1/auth/client/session": SIGNED_OUT });
    expect(screen.getByRole("link", { name: "Get started" }).getAttribute("href")).toBe("/signup?partner=ABC12");
    window.history.replaceState(null, "", "/");
  });
});

describe("an invitation accepted with Google that was cancelled there", () => {
  it("has its way back, and is not left in the tab's storage", async () => {
    window.sessionStorage.setItem("whyb.google-invite", "tok");
    window.history.replaceState(null, "", "/auth/google/callback?error=access_denied");
    await show(<GoogleCallbackPage />, {});
    expect((await screen.findByRole("link", { name: "Back to your invitation" })).getAttribute("href")).toBe(
      "/auth/accept-invitation?token=tok",
    );
    expect(window.sessionStorage.getItem("whyb.google-invite")).toBeNull();
  });
});

describe("the door when a read fails", () => {
  it("can be tried again: signing in again only leads back here", async () => {
    let fail = true;
    await show(<ClientConsoleJunction />, {
      "/v1/me": () =>
        fail
          ? problem(500, { title: "Unavailable", detail: "Unavailable." })
          : { user_id: "u1", permissions: [], impersonating: false, organization: { id: "o1", slug: "sri", name: "Sri" } },
    });
    const again = await screen.findByRole("button", { name: "Try again" });
    fail = false;
    await act(async () => again.click());
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/c/sri"));
  });

  it("opens the dashboard when the reads that choose between two pages never answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await show(<ClientConsoleJunction />, {
        "/v1/me": {
          user_id: "u1",
          permissions: ["org:manage"],
          impersonating: false,
          organization: { id: "o1", slug: "sri", name: "Sri" },
        },
        "/v1/first-run": stillLoading(),
        "/v1/go-live": stillLoading(),
      });
      await act(async () => void (await vi.advanceTimersByTimeAsync(9_000)));
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/c/sri"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a sign-in form pressed or filled before the page's script is there", () => {
  it("is never sent as an address with the password in it", () => {
    const html = renderToStaticMarkup(<ClientSignInPage />);
    expect(html).toMatch(/<form[^>]*method="post"/);
    expect(html.match(/<form/g)).toHaveLength(1);
  });

  it("keeps what was typed by then", async () => {
    pathname = "/auth/sign-in";
    const place = document.createElement("div");
    document.body.appendChild(place);
    stubApi({ "GET /v1/auth/client/session": SIGNED_OUT });
    place.innerHTML = renderToString(<ClientSignInPage />);
    (place.querySelector("input[type=email]") as HTMLInputElement).value = "ravi@example.com";
    await act(async () => void hydrateRoot(place, <ClientSignInPage />));
    await waitFor(() => expect(screen.queryByText("Checking…")).toBeNull());
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("ravi@example.com");
    place.remove();
  });
});

describe("a session that ends under an open form", () => {
  function Form() {
    return (
      <label>
        The form
        <input />
      </label>
    );
  }
  const console_ = (
    <Providers>
      <ClientSessionProvider>
        <ClientSessionGate>
          <Form />
        </ClientSessionGate>
      </ClientSessionProvider>
    </Providers>
  );
  const LIVE = { realm: "client", subject_id: "s1", email_verified: true, mfa_complete: false, idle_timeout_seconds: 1, stay_signed_in: false };

  it("stays for its typing, and once left says at the sign-in page that the typing is gone and keeps none of it", async () => {
    pathname = "/c/sri/leads";
    let over = false;
    await show(console_, {
      "GET /v1/auth/client/session": () => (over ? SIGNED_OUT : LIVE),
      "POST /v1/auth/client/otp/request": SIGNED_OUT,
    });
    const field = await screen.findByLabelText("The form");
    fireEvent.focusIn(field);
    fireEvent.change(field, { target: { value: "Lakshmi, 3BHK" } });
    over = true;
    await act(async () => void (await clientAuthn.requestEmailCode().catch(() => undefined)));
    // Held where it is, words and all, until they sign in elsewhere or give the page up.
    expect(await screen.findByText("What you typed is kept.", { exact: false })).toBeTruthy();
    expect((field as HTMLInputElement).value).toBe("Lakshmi, 3BHK");
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Leave this page"));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/sign-in?next=%2Fc%2Fsri%2Fleads"));
    expect(screen.queryByText("The form")).toBeNull();
    render(<SignedOutToast realm="client" realmLabel="WHYB Voice" />);
    expect(screen.getByText(/^Anything typed and not saved is gone/)).toBeTruthy();
  });

  it("does not bring a console back with the Back button after signing out", async () => {
    pathname = "/c/sri";
    await show(console_, { "GET /v1/auth/client/session": LIVE });
    expect(await screen.findByText("The form")).toBeTruthy();
    forgetSession("client");
    await act(async () => void window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })));
    expect(screen.queryByText("The form")).toBeNull();
  });
});
