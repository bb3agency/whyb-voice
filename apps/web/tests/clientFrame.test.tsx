import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Phone } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BalanceRow } from "@/app/c/[slug]/BalanceRow";
import { ClientAnnouncements, KeptAnnouncement } from "@/app/c/[slug]/ClientAnnouncements";
import NotFound from "@/app/c/[slug]/not-found";
import { ToastProvider } from "@/components/arc/toast";
import { FrameGuard } from "@/components/frameGuard";
import { NoticePill } from "@/components/noticePill";
import { ShellNotices } from "@/components/shellNotices";
import { pageMemory } from "@/lib/pageMemory";

import { expectNoA11yViolations } from "./a11y";
import { OWNER_ME, prepaidWallet } from "./fixtures/sharedReads";
import { NeverAnswers, NoReply, problem, renderClientPage } from "./harness";

/** The frame round every client page: what stands over the bar, and an address with no page. */

describe("several notices at once", () => {
  it("shows the most urgent, and the others behind the count on it", async () => {
    const notices = (n: number) => (
      <ShellNotices>
        {Array.from({ length: n }, (_, i) => (
          <NoticePill key={i} icon={Phone} tone="look" title={`Notice ${i + 1}`} />
        ))}
      </ShellNotices>
    );
    const view = render(notices(1));
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(notices(2));
    expect(await screen.findByRole("button", { name: "1 more notice" })).toBeTruthy();
    view.rerender(notices(3));
    const more = await screen.findByRole("button", { name: "2 more notices" });
    // It stands on the first one, so the page starts one line down however many there are.
    expect(more.closest('[role="status"]')?.textContent).toContain("Notice 1");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Fewer notices" }).getAttribute("aria-expanded")).toBe("true");
    view.rerender(notices(1));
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
  beforeEach(() => pageMemory.clear());
  const FEED = {
    items: [
      {
        id: "0192f0aa-0000-7000-8000-0000000000a1",
        headline: "New hours",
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
    (await screen.findAllByText(/New hours for support/));
    first.unmount();
    await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/announcements": new NeverAnswers() });
    expect(screen.getAllByText(/New hours for support/).length).toBeGreaterThan(0);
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

  it.each([
    ["is refused", problem(409, { detail: "It cannot be put away." }), /Could not dismiss the announcement/],
    // Nobody knows whether it was put away, so it is not said that it was not.
    ["gets no answer", new NoReply(), /We could not confirm that went through/],
  ])("comes back when the dismissal %s, and says so", async (_what, answer, said) => {
    await dismissing(answer);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss this announcement" }));
    expect((await screen.findAllByText(said)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/New hours for support/).length).toBeGreaterThan(0);
  });

  it("goes when this visit's answer has nothing", async () => {
    pageMemory.setItem("whyb.last.announcements.acme", JSON.stringify(FEED));
    await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/announcements": { items: [] } });
    await waitFor(() => expect(screen.queryByText(/New hours for support/)).toBeNull());
  });

  it("holds its place while the session is checked, only when one stood last time", () => {
    const { unmount } = render(<KeptAnnouncement slug="acme" />);
    expect(document.body.textContent).toBe("");
    unmount();
    pageMemory.setItem("whyb.last.announcements.acme", JSON.stringify(FEED));
    render(<KeptAnnouncement slug="acme" />);
    // Nothing can be dismissed or opened yet.
    expect(screen.getAllByText("New hours for support")[0]!.closest("[inert]")).toBeTruthy();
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

describe("an address with no page", () => {
  it("says so inside the console and leads to its own Dashboard", async () => {
    const view = await renderClientPage(<NotFound />, {});
    expect(screen.getByRole("link", { name: "Go to Dashboard" }).getAttribute("href")).toBe("/c/acme");
    await expectNoA11yViolations(view.container, "c/[slug]/not-found.tsx");
  });
});
