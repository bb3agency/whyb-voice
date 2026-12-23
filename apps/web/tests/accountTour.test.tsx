import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccountTour } from "@/app/c/[slug]/AccountTour";
import { PhoneBar } from "@/app/c/[slug]/PhoneBar";
import { ACCOUNT_TOUR_STEPS, accountTourHref } from "@/lib/accountTour";

import { renderClientPage } from "./harness";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn(), pathname: "/c/acme" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.params,
  useParams: () => ({ slug: "acme" }),
  useRouter: () => ({ replace: nav.replace, push: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.pathname = "/c/acme";
  nav.replace.mockClear();
});

/** jsdom lays nothing out: give what the tour points at a place on the screen. */
function layOut(element: HTMLElement, left: number, top: number): void {
  element.getBoundingClientRect = () => new DOMRect(left, top, 70, 56);
}

const step = (id: string) => ACCOUNT_TOUR_STEPS.find((one) => one.id === id)!;

describe("the account tour", () => {
  it("opens once from the Dashboard's address, and takes itself out of it", async () => {
    nav.params = new URLSearchParams("tour=account&range=7");
    await renderClientPage(<AccountTour />, {});
    const tour = await screen.findByRole("dialog");
    expect(within(tour).getByText("Step 1 of 4")).toBeTruthy();
    expect(nav.replace).toHaveBeenCalledWith("/c/acme?range=7", { scroll: false });
    await act(async () => {
      fireEvent.click(within(tour).getByRole("button", { name: "Close the tour" }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("never opens unasked", async () => {
    nav.params = new URLSearchParams("tour=1");
    await renderClientPage(<AccountTour />, {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(accountTourHref("acme")).toBe("/c/acme?tour=account");
  });

  it("points at the phone's own tab, and at More for what only the menu holds", async () => {
    await renderClientPage(<PhoneBar slug="acme" onMore={() => {}} />, {});
    const leads = screen.getByRole("link", { name: /Leads/ });
    const more = screen.getByRole("button", { name: "More: open the menu" });
    layOut(leads, 80, 750);
    layOut(more, 300, 750);
    expect(step("leads").target(document)).toBe(leads);
    expect(step("leads").note?.(document)).toBeNull();
    expect(step("credits").target(document)).toBe(more);
    expect(step("credits").note?.(document)).toBe("It is in this menu.");
  });

  it("points at Show everything for what a free trial's menu keeps folded away", () => {
    document.body.innerHTML =
      '<button data-tour-account="menu">Show everything</button><div inert><a data-tour-account="leads">Leads</a></div>';
    const [toggle, leads] = [document.querySelector("button")!, document.querySelector("a")!];
    layOut(toggle, 8, 300);
    layOut(leads, 8, 340);
    expect(step("leads").target(document)).toBe(toggle);
    expect(step("leads").note?.(document)).toBe("It is in this menu.");
    document.body.innerHTML = "";
  });

  it("follows what it points at when something arriving late moves it", async () => {
    let resized: () => void = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    nav.params = new URLSearchParams("tour=account");
    const { container } = await renderClientPage(
      <>
        <PhoneBar slug="acme" onMore={() => {}} />
        <AccountTour />
      </>,
      {},
    );
    const home = screen.getByRole("link", { name: /Home/ });
    layOut(home, 10, 137);
    await act(async () => {
      resized();
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    });
    expect(container.querySelector<HTMLElement>("[aria-hidden][style*=translate]")!.style.transform).toBe(
      "translate(6px, 133px)",
    );
    vi.unstubAllGlobals();
  });

  it("stands its sheet on the phone's tabs, so the one it points at stays in sight", async () => {
    const width = window.innerWidth;
    window.innerWidth = 375;
    nav.params = new URLSearchParams("tour=account");
    try {
      const { container } = await renderClientPage(<PhoneBar slug="acme" onMore={() => {}} />, {});
      const bar = container.querySelector<HTMLElement>("nav")!;
      layOut(screen.getByRole("link", { name: /Home/ }), 0, window.innerHeight - 56);
      layOut(bar, 0, window.innerHeight - 56);
      await renderClientPage(<AccountTour />, {});
      expect((await screen.findByRole("dialog")).style.bottom).toBe("56px");
    } finally {
      window.innerWidth = width;
    }
  });
});

describe("the phone bar", () => {
  it("leaves the foot of the screen to the first agent's guide, on every step", async () => {
    nav.pathname = "/c/acme/agents/first";
    await renderClientPage(<PhoneBar slug="acme" onMore={() => {}} />, {});
    expect(screen.queryByRole("navigation", { name: "Quick links" })).toBeNull();
  });
});
