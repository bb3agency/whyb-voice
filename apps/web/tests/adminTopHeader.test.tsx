import { useRef, type ReactNode } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import { AdminTopHeader } from "@/app/admin/AdminTopHeader";
import { useNameInBar } from "@/app/admin/clientInBar";
import { ToastProvider } from "@/components/arc/toast";
import { ALERTS_PATH } from "@/lib/api/alerts";
import { BALANCES_PATH } from "@/lib/api/balances";
import { OPEN_CALL_LINE_REQUESTS_PATH } from "@/lib/api/callLines";
import { HOLDS_PATH } from "@/lib/api/holds";
import { KYC_REVIEWS_PATH } from "@/lib/api/kycReview";

import { balances } from "./balancesData";
import { problem, renderAdminPage, stillLoading, type Routes } from "./harness";

/**
 * The bar over the admin console. What matters: "Calls running" is said only when the server said so,
 * a read that failed is said and never shown as all clear, and nothing in the bar goes missing on a
 * phone.
 */

let pathname = "/admin/payments";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-0000000000a1",
  role: "superadmin",
  permissions: ["admin:tenants", "org:read", "ops:manage"],
  email: "asha.rao@example.com",
};
const ALERTS = `${ALERTS_PATH}?days=7`;

async function bar(over: Partial<Routes> = {}, me: AdminMe = ME, page: ReactNode = null) {
  let result!: ReturnType<typeof renderAdminPage>;
  await act(async () => {
    result = renderAdminPage(
      <ToastProvider>
        <AdminTopHeader onMenuToggle={vi.fn()} />
        {page}
      </ToastProvider>,
      {
        [ADMIN_ME_PATH]: me,
        [HOLDS_PATH]: [],
        [OPEN_CALL_LINE_REQUESTS_PATH]: [],
        [KYC_REVIEWS_PATH]: [],
        "/v1/ops/call-mistakes/waiting": [],
        "/v1/ops/platform": { outbound_halted: false },
        [ALERTS]: { open_by_severity: {}, episodes: [] },
        [BALANCES_PATH]: balances([]),
        ...over,
      },
    );
  });
  return result;
}
/** The box's own link; the phone's title says the same under "Operator console". */
const part = (name: RegExp) => screen.findByRole("link", { name });

afterEach(() => {
  pathname = "/admin/payments";
  vi.unstubAllGlobals();
});

describe("the calls and the alerts", () => {
  it("says calls run, and that nothing is open, once the server has said both", async () => {
    await bar();
    const running = await part(/^Outgoing calls are running/);
    expect(running.textContent).toBe("Calls running");
    expect(running.getAttribute("href")).toBe("/admin/ops");
    expect((await part(/^No open alerts/)).getAttribute("href")).toBe("/admin/ops/alerts");
  });

  it("claims nothing while the platform is being read", async () => {
    await bar({ "/v1/ops/platform": stillLoading() });
    await part(/^No open alerts/);
    expect(screen.queryByText(/^Calls (running|halted|stopped|not checked)$/)).toBeNull();
  });

  it("says calls are halted, in the box and under the phone's title", async () => {
    await bar({ "/v1/ops/platform": { outbound_halted: true } });
    expect((await part(/^Outgoing calls are halted for every client/)).textContent).toBe("Calls halted");
    expect(await part(/^Operator console\. Outgoing calls are halted/)).toBeTruthy();
    expect(screen.queryByText("Calls running")).toBeNull();
  });

  it("does not say calls run while a service has stopped them", async () => {
    await bar({ [BALANCES_PATH]: balances([], { calls_stopped: { since: "2026-12-20T10:41:00Z", services: ["gemini"] } }) });
    expect((await part(/^Calls have stopped/)).getAttribute("href")).toBe("/admin/balances");
    expect(screen.queryByText("Calls running")).toBeNull();
  });

  it("does not say calls run while nobody could ask whether a service has stopped them", async () => {
    await bar({ [BALANCES_PATH]: problem(500) });
    const unread = await part(/^Whether a service has stopped calls: could not check/);
    expect(unread.textContent).toBe("Calls not checked");
    expect(unread.getAttribute("href")).toBe("/admin/balances");
    expect(screen.queryByText("Calls running")).toBeNull();
  });

  it("says what could not be checked, never an all clear", async () => {
    await bar({ "/v1/ops/platform": problem(500), [ALERTS]: problem(500) });
    expect((await part(/^Outgoing calls: could not check/)).textContent).toBe("Calls not checked");
    expect((await part(/^Alerts: could not check/)).textContent).toBe("Alerts not checked");
    expect(screen.queryByText("No alerts")).toBeNull();
  });

  it("counts the alarms that ask for somebody, and not the ones only noted", async () => {
    await bar({ [ALERTS]: { open_by_severity: { page: 1, attention: 1, record: 5 }, episodes: [] } });
    expect((await part(/^2 alerts open/)).textContent).toBe("2 alerts");
  });

  it("asks for neither, and shows no box, for an account that may not read them", async () => {
    const { calls } = await bar({}, { ...ME, role: "operator", permissions: ["admin:tenants", "org:read"] });
    await screen.findByRole("button", { name: /^Your account: Admin/ });
    expect(calls.some((c) => c.path === "/v1/ops/platform" || c.path === ALERTS)).toBe(false);
    expect(screen.queryByText(/^Calls /)).toBeNull();
  });
});

describe("New client", () => {
  it("opens the page that makes one", async () => {
    await bar();
    expect((await part(/^New client$/)).getAttribute("href")).toBe("/admin/new");
  });

  it("is closed with its reason for an account that may not", async () => {
    await bar({}, { ...ME, role: "operator", permissions: ["org:read"] });
    const closed = await screen.findByRole("button", { name: "New client" });
    expect(closed.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(closed);
    expect((await screen.findByRole("tooltip")).textContent).toContain("create clients. Ask a super admin.");
  });

  it("is in the operator's menu on a phone, whose bar has no room for it", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await bar();
    const account = await screen.findByRole("button", { name: /^Your account: Super admin/ });
    await act(async () => fireEvent.click(account));
    const menu = within(await screen.findByRole("menu", { name: "Your account" }));
    expect(menu.getByRole("menuitem", { name: "New client" }).getAttribute("href")).toBe("/admin/new");
  });
});

describe("one client's pages", () => {
  it("keep a way back to the clients while the menu is a drawer", async () => {
    pathname = "/admin/tenants/t1/credits";
    await bar();
    const crumb = within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Clients" });
    expect(crumb.getAttribute("href")).toBe("/admin");
    // The box still says how calls are.
    await waitFor(() => expect(screen.getByText("Calls running")).toBeTruthy());
  });

  it("name the client in the phone's bar once its heading is scrolled away, and not before", async () => {
    let scrolled: (inView: boolean) => void = () => undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
          scrolled = (inView) => act(() => tell([{ isIntersecting: inView }]));
        }
        observe() {}
        disconnect() {}
      },
    );
    function Heading() {
      const heading = useRef<HTMLHeadingElement>(null);
      useNameInBar(heading, "Example Traders");
      return <h1 ref={heading}>Example Traders</h1>;
    }
    pathname = "/admin/tenants/t1/credits";
    const { unmount } = await bar({}, ME, <Heading />);
    const crumb = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    scrolled(true);
    expect(crumb.queryByText("Example Traders")).toBeNull();
    scrolled(false);
    expect(crumb.getByText("Example Traders")).toBeTruthy();
    // The way back is still there, and still says where it goes.
    expect(crumb.getByRole("link", { name: "Clients" }).getAttribute("href")).toBe("/admin");
    scrolled(true);
    expect(crumb.queryByText("Example Traders")).toBeNull();
    // Left while scrolled: the next client's bar starts without this one's name.
    scrolled(false);
    unmount();
    await bar();
    expect(screen.queryByText("Example Traders")).toBeNull();
  });
});

describe("the bell", () => {
  it("shows a call mistake the healer could not settle, with the way to decide it (D-1224)", async () => {
    await bar({
      "/v1/ops/call-mistakes/waiting": [
        {
          id: "0192f0aa-9999-7000-8000-000000000001",
          kind: "moved_on_unconfirmed",
          label: "Moved on before the step was done",
          where: "decide",
          since: "2026-12-26T05:00:00Z",
          client_name: null,
        },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Waiting on us: 1" }));
    const row = await screen.findByRole("link", { name: /Moved on before the step was done/ });
    expect(row.getAttribute("href")).toBe("/admin/ops/call-mistakes#moved_on_unconfirmed");
    expect(row.textContent).toContain("Every automatic fix was tried. Decide what to do.");
  });
});
