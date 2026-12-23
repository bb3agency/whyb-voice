import { act, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import GoogleCallbackPage from "@/app/(auth)/auth/google/callback/page";
import ClientSignInPage from "@/app/(auth)/auth/sign-in/page";
import { ConsoleOpening } from "@/app/c/ConsoleOpening";
import ClientConsoleJunction from "@/app/c/page";
import { SidebarSignOut } from "@/components/authn/sidebarSignOut";
import { ToastProvider } from "@/components/arc/toast";
import { Providers } from "@/app/providers";
import { clientAuthn } from "@/lib/authn/clientAuthn";
import { hadSession, rememberSession } from "@/lib/authn/signedOutNotice";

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
    expect(screen.getByText("Opening your console…").getAttribute("role")).toBe("status");
  });
});

describe("/c", () => {
  it("is the console opening from the server's first paint, never the sign-in page's frame", () => {
    const html = renderToStaticMarkup(<ClientConsoleJunction />);
    expect(html).toContain("data-app-shell");
    expect(html).not.toContain("Client console");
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
    expect(screen.queryByText("Client console")).toBeNull();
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
  it("is the console opening while the sign-in finishes, and the reason when it cannot", async () => {
    window.history.replaceState(null, "", "/auth/google/callback?code=c&state=s");
    await show(<GoogleCallbackPage />, { "POST /v1/auth/client/google/complete": stillLoading() });
    expect(frame()).not.toBeNull();
    expect(screen.queryByText("Signing you in")).toBeNull();
  });

  it("shows no console to somebody who cancelled", async () => {
    window.history.replaceState(null, "", "/auth/google/callback?error=access_denied");
    await show(<GoogleCallbackPage />, {});
    expect(await screen.findByRole("heading", { name: "Google sign-in was cancelled" })).toBeTruthy();
    expect(frame()).toBeNull();
  });
});

describe("signing out", () => {
  it("leaves no mark that this tab is signed in, so the next page does not wait on one", async () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    rememberSession("client");
    await act(async () => {
      render(
        <Providers>
          <ToastProvider>
            <SidebarSignOut
              authn={{ realm: "client", signOut: () => Promise.resolve(1) }}
              signInPath="/auth/sign-in"
              isCollapsed={false}
            >
              Lakshmi
            </SidebarSignOut>
          </ToastProvider>
        </Providers>,
      );
    });
    expect(hadSession("client")).toBe(true);
    await act(async () => screen.getByRole("button", { name: "Sign out" }).click());
    await waitFor(() => expect(hadSession("client")).toBe(false));
  });
});
