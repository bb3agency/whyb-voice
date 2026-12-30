import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CopilotPanel } from "@/components/copilot/CopilotPanel";
import { PipSwitch } from "@/components/copilot/workspace/PipSwitch";
import { type Session } from "@/lib/api/client";
import type { PipConsent } from "@/lib/copilot/conversation";
import { useCopilotSurface, useCopilotSurfaceHolder } from "@/lib/copilot/registry";

import { expectNoA11yViolations } from "./a11y";
import { requestPath } from "./requestPath";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

/**
 * D-1363: Pip is on from the start. An account that has not accepted the terms that let it work is
 * sent to them, and one whose owner turned it off gets it back with one button; nobody is asked to
 * read or tick anything in the panel. While it is on, a phone number in a question goes out as typed.
 * The real panel and hook run; only `fetch` is stubbed.
 */

const SESSION: Session = { orgSlug: "acme" };
const NUMBER = "8019857559";

function consentOf(overrides: Partial<PipConsent>): PipConsent {
  return {
    status: "withdrawn",
    can_accept: true,
    accepted_at: null,
    can_withdraw: false,
    withdrawn_at: "2026-10-20T05:00:00Z",
    ...overrides,
  };
}

const ON = consentOf({
  status: "accepted",
  can_accept: false,
  can_withdraw: true,
  accepted_at: "2026-10-15T05:00:00Z",
  withdrawn_at: null,
});
const TERMS_DUE = consentOf({ status: "terms_due", withdrawn_at: null });

let consent: PipConsent = consentOf({});
const consentPosts: string[] = [];
const askBodies: Record<string, unknown>[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  consentPosts.length = 0;
  askBodies.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = requestPath(input);
      if (path.startsWith("/v1/copilot/consent")) {
        consentPosts.push(`${init?.method} ${path}`);
        consent = ON;
        return json(consent, 201);
      }
      if (path.startsWith("/v1/copilot/conversation")) {
        return json({ turns: [], has_more: false, answering: false, uploads_available: false, consent });
      }
      if (path.startsWith("/v1/copilot/ask")) {
        askBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode('event: text\ndata: {"delta":"Calling them now."}\n\n'));
              controller.enqueue(encoder.encode('event: done\ndata: {"disclosure":null,"metered":true}\n\n'));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      throw new Error(`unexpected request: ${path}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Screen() {
  useCopilotSurface({ route: "/c/acme/leads", title: "Leads", realm: "client", fields: [], apply: () => {} });
  return null;
}

function PanelMount() {
  const holder = useCopilotSurfaceHolder();
  if (holder === null) return null;
  return <CopilotPanel session={SESSION} holder={holder} realm="client" labelledBy="t-panel" />;
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <h2 id="t-panel">Pip</h2>
      <Screen />
      <PanelMount />
    </QueryClientProvider>,
  );
}

const askBox = () => screen.queryByLabelText("Your question about this screen");

describe("an account that has not accepted the terms that let Pip work", () => {
  it("sends the owner to them in one line and one button", async () => {
    consent = TERMS_DUE;
    const { container } = renderPanel();

    expect(await screen.findByText("Accept our terms to use Pip.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read and accept" }).getAttribute("href")).toBe("/c/acme/agreements");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn on Pip" })).toBeNull();
    expect(askBox()).toBeNull();
    await expectNoA11yViolations(container, "Pip waiting for the terms, for the owner");
  });

  it("tells a team member who accepts them, and offers nothing", async () => {
    consent = { ...TERMS_DUE, can_accept: false };
    renderPanel();

    expect(await screen.findByText("Pip starts once the account owner accepts our terms.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Read and accept" })).toBeNull();
    expect(askBox()).toBeNull();
  });
});

describe("an account whose owner turned Pip off", () => {
  it("gives the owner one button, with nothing to read or tick, and then the ask box", async () => {
    consent = consentOf({});
    const { container } = renderPanel();

    expect(await screen.findByText(/^Pip is off for everyone on this account, since .*\.$/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(askBox()).toBeNull();
    await expectNoA11yViolations(container, "Pip turned off, for the owner");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Turn on Pip" }));
    });

    await waitFor(() => expect(askBox()).not.toBeNull());
    expect(consentPosts).toEqual(["POST /v1/copilot/consent"]);
  });

  it("tells a team member who can turn it on, and offers no button", async () => {
    consent = consentOf({ can_accept: false });
    const { container } = renderPanel();

    expect(await screen.findByText(/The account owner can turn it on\.$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn on Pip" })).toBeNull();
    expect(askBox()).toBeNull();
    await expectNoA11yViolations(container, "Pip turned off, for a team member");
  });
});

describe("once Pip is on", () => {
  it("sends a phone number as typed, with no refusal to take it out", async () => {
    consent = ON;
    renderPanel();

    await waitFor(() => expect(askBox()).not.toBeNull());
    fireEvent.change(askBox()!, { target: { value: `ok call this number ${NUMBER}` } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    });

    await screen.findByText("Calling them now.");
    expect(askBodies[0]?.question).toBe(`ok call this number ${NUMBER}`);
    expect(screen.queryByText(/personal details out/i)).toBeNull();
    expect(screen.queryByTestId("pip-not-on")).toBeNull();
  });
});

describe("the owner turns Pip off (D-839)", () => {
  function renderSwitch() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <PipSwitch session={SESSION} />
      </QueryClientProvider>,
    );
  }

  function stubConsent(current: PipConsent, afterOff: PipConsent): string[] {
    const posts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = requestPath(input);
        if (init?.method === "POST" && path === "/v1/copilot/consent/withdraw") {
          posts.push(path);
          return json(afterOff, 201);
        }
        if (path === "/v1/copilot/consent") return json(current);
        throw new Error(`unexpected request: ${path}`);
      }),
    );
    return posts;
  }

  it("asks before turning Pip off, then shows it off with the way back on", async () => {
    const posts = stubConsent(ON, consentOf({}));
    renderSwitch();

    fireEvent.click(await screen.findByRole("button", { name: "Turn Pip off" }));
    expect(posts).toEqual([]);
    const dialog = await screen.findByRole("dialog", { name: "Turn Pip off for everyone?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn Pip off" }));
    await waitFor(() => expect(posts).toEqual(["/v1/copilot/consent/withdraw"]));
    expect(await screen.findByText(/Pip is off for everyone on this account/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn on Pip" })).toBeTruthy();
  });

  it("tells anyone but the owner who can turn it off", async () => {
    stubConsent({ ...ON, can_withdraw: false }, consentOf({}));
    renderSwitch();
    expect(await screen.findByText("Only an account owner can turn it off.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn Pip off" })).toBeNull();
  });
});
