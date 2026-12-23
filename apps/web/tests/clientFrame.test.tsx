import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BalanceRow } from "@/app/c/[slug]/BalanceRow";
import { ClientAnnouncements, KeptAnnouncement } from "@/app/c/[slug]/ClientAnnouncements";
import NotFound from "@/app/c/[slug]/not-found";
import { ShellNotices } from "@/app/c/[slug]/ShellNotices";
import { ToastProvider } from "@/components/arc/toast";
import { FrameGuard } from "@/components/frameGuard";
import { PhoneViewButton } from "@/components/MobilePreview";

import { expectNoA11yViolations } from "./a11y";
import { OWNER_ME, prepaidWallet } from "./fixtures/sharedReads";
import { NeverAnswers, NoReply, renderClientPage } from "./harness";

/** The frame round every client page: what stands over the bar, and an address with no page. */

describe("several notices at once", () => {
  it("folds a second on a phone and a third everywhere behind one button", async () => {
    const strips = (n: number) => (
      <ShellNotices place="frame">
        {Array.from({ length: n }, (_, i) => (
          <p key={i}>Notice {i + 1}</p>
        ))}
      </ShellNotices>
    );
    const view = render(strips(1));
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(strips(2));
    const second = await screen.findByRole("button", { name: "1 more notice" });
    // From `sm` up both stand in full, so the button is a phone's only.
    expect(second.parentElement?.className).toContain("sm:hidden");
    view.rerender(strips(3));
    const more = await screen.findByRole("button", { name: "2 more notices" });
    expect(more.parentElement?.className).not.toContain("sm:hidden");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Show fewer notices" }).getAttribute("aria-expanded")).toBe("true");
    view.rerender(strips(1));
    await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
  });
});

describe("one part of the frame that fails", () => {
  it("is left out, and the parts beside it stay", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = (): never => {
      throw new TypeError("items is not a list");
    };
    render(
      <>
        <FrameGuard part="notice">
          <Broken />
        </FrameGuard>
        <p>The menu</p>
      </>,
    );
    expect(screen.getByText("The menu")).toBeTruthy();
    expect(screen.queryByText(/went wrong/)).toBeNull();
    quiet.mockRestore();
  });
});

describe("the announcement strip", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());
  const FEED = {
    items: [
      {
        id: "0192f0aa-0000-7000-8000-0000000000a1",
        message: "New hours for support",
        tone: "info",
        link_url: null,
        link_label: null,
        starts_at: "2026-10-09T03:30:00Z",
        ends_at: null,
      },
    ],
  };
  const strip = (
    <ToastProvider>
      <ClientAnnouncements slug="acme" />
    </ToastProvider>
  );

  it("stands at once on the next visit, so it does not push the page down when it arrives", async () => {
    const first = await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/announcements": FEED });
    await screen.findByText(/New hours for support/);
    first.unmount();
    await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/announcements": new NeverAnswers() });
    expect(screen.getByText(/New hours for support/)).toBeTruthy();
  });

  const dismissing = (answer: unknown) =>
    renderClientPage(strip, {
      "/v1/me": OWNER_ME,
      "/v1/announcements": FEED,
      [`POST /v1/announcements/${FEED.items[0].id}/dismiss`]: answer,
    });

  it("goes at once when it is dismissed, before the server has answered", async () => {
    await dismissing(new NeverAnswers());
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss this announcement" }));
    await waitFor(() => expect(screen.queryByText(/New hours for support/)).toBeNull());
  });

  it("comes back when the dismissal does not go through, and says so", async () => {
    await dismissing(new NoReply());
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss this announcement" }));
    expect((await screen.findAllByText(/Could not dismiss the announcement/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/New hours for support/)).toBeTruthy();
  });

  it("goes when this visit's answer has nothing", async () => {
    window.localStorage.setItem("whyb.last.announcements.acme", JSON.stringify(FEED));
    await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/announcements": { items: [] } });
    await waitFor(() => expect(screen.queryByText(/New hours for support/)).toBeNull());
  });

  it("holds its place while the session is checked, only when one stood last time", () => {
    const { unmount } = render(<KeptAnnouncement slug="acme" />);
    expect(document.body.textContent).toBe("");
    unmount();
    window.localStorage.setItem("whyb.last.announcements.acme", JSON.stringify(FEED));
    render(<KeptAnnouncement slug="acme" />);
    // Nothing can be dismissed or opened yet.
    expect(screen.getByText("New hours for support").closest("[inert]")).toBeTruthy();
  });
});

describe("the strip's room before the first paint", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("is kept with the window's width, and forgotten when no strip stands", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(61);
    const strip = (
      <ToastProvider>
        <ClientAnnouncements slug="acme" />
      </ToastProvider>
    );
    const one = { id: "a", message: "New hours", tone: "info", link_url: null, link_label: null, starts_at: "2026-10-09T03:30:00Z", ends_at: null };
    const first = await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/announcements": { items: [one] } });
    const kept = () => JSON.parse(window.localStorage.getItem("whyb.strip-room.acme") ?? "null") as unknown;
    await waitFor(() => expect(kept()).toEqual({ w: window.innerWidth, h: 61 }));
    first.unmount();
    await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/announcements": { items: [] } });
    await waitFor(() => expect(kept()).toBeNull());
  });

  it("is held in what the server sends", () => {
    const sent = renderToString(<KeptAnnouncement slug="acme" />);
    expect(sent).toContain("--strip-room");
  });
});

describe("the balance in the menu's foot", () => {
  const PAYER = { ...OWNER_ME, permissions: [...OWNER_ME.permissions, "billing:read"] };

  it("keeps its row while the balance is read", async () => {
    const { container } = await renderClientPage(
      <BalanceRow slug="acme" isCollapsed={false} onOpen={() => undefined} />,
      { "/v1/me": PAYER, "/v1/billing/wallet": new NeverAnswers() },
    );
    await waitFor(() => expect(container.querySelector("[aria-hidden] .animate-pulse")).toBeTruthy());
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("leaves \"Calls stopped\" to the bar, where Add credit is, except on a phone", async () => {
    await renderClientPage(<BalanceRow slug="acme" isCollapsed={false} onOpen={() => undefined} />, {
      "/v1/me": PAYER,
      "/v1/billing/wallet": prepaidWallet({ balance_inr: "0.00", is_low: true, outbound_stopped: true }),
    });
    expect((await screen.findByRole("link", { name: "Calls stopped" })).className).toContain("sm:hidden");
  });

  it("shows the short figure, and is named by the whole sentence", async () => {
    await renderClientPage(<BalanceRow slug="acme" isCollapsed={false} onOpen={() => undefined} />, {
      "/v1/me": { ...OWNER_ME, permissions: [...OWNER_ME.permissions, "billing:read"] },
      "/v1/billing/wallet": prepaidWallet(),
    });
    const row = await screen.findByRole("link", { name: "About 171 to 240 minutes left" });
    expect(within(row).getByText("171 to 240 min left")).toBeTruthy();
  });
});

describe("the phone view", () => {
  it("opens this page in a frame, and Escape comes back to the button", async () => {
    render(<PhoneViewButton />);
    const button = screen.getByRole("button", { name: "Phone view" });
    button.focus();
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Phone view" });
    expect(within(dialog).getByTitle("This page on a phone").getAttribute("src")).toBe(window.location.href);
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe("an address with no page", () => {
  it("says so inside the console and leads to its own Dashboard", async () => {
    const view = await renderClientPage(<NotFound />, {});
    expect(screen.getByRole("link", { name: "Go to Dashboard" }).getAttribute("href")).toBe("/c/acme");
    await expectNoA11yViolations(view.container, "c/[slug]/not-found.tsx");
  });
});
