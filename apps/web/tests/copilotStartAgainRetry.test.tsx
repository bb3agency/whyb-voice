import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { CopilotPanel } from "@/components/copilot/CopilotPanel";
import { API_BASE, type Session } from "@/lib/api/client";
import { useCopilotSurface, useCopilotSurfaceHolder } from "@/lib/copilot/registry";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

/**
 * "Start again" whose delete is refused shows the refusal with a Try again. That button
 * must send the delete again: Start again forgets the last question, so a Try again that
 * re-asks it has nothing to send and does nothing.
 */

const SESSION: Session = { orgSlug: "acme" };

function Screen() {
  useCopilotSurface({
    route: "/c/[slug]/leads",
    title: "Leads",
    realm: "client",
    fields: [],
    apply: () => undefined,
  });
  return <div id="main-content" tabIndex={-1} />;
}

function PanelMount() {
  const holder = useCopilotSurfaceHolder();
  if (holder === null) return null;
  return (
    <CopilotPanel session={SESSION} holder={holder} realm="client" labelledBy="t" onClose={() => undefined} />
  );
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Try again after Start again was refused", () => {
  it("SENDS THE DELETE AGAIN rather than doing nothing", async () => {
    let deletes = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input).replace(API_BASE, "");
        if (path.startsWith("/v1/copilot/conversation")) {
          if (init?.method === "DELETE") {
            deletes += 1;
            if (deletes === 1) {
              return json(
                {
                  type: "https://whybvoice.com/problems/unavailable",
                  title: "Unavailable",
                  detail: "Not now.",
                  kind: "transient",
                  retryable: true,
                },
                503,
              );
            }
            return json({ cleared: 2 });
          }
          return json({
            turns: [
              {
                id: "0198f000-0000-7000-8000-000000000001",
                role: "user",
                content: "what about the scan",
                screen_route: "/c/[slug]/leads",
                said_at: "2026-09-05T08:00:00+00:00",
              },
              {
                id: "0198f000-0000-7000-8000-000000000002",
                role: "assistant",
                content: "Noted.",
                screen_route: "/c/[slug]/leads",
                said_at: "2026-09-05T08:00:01+00:00",
              },
            ],
            has_more: false,
          });
        }
        return json({});
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = (node: ReactNode) => <QueryClientProvider client={client}>{node}</QueryClientProvider>;
    await act(async () => {
      render(
        wrap(
          <>
            <Screen />
            <PanelMount />
          </>,
        ),
      );
    });
    await waitFor(() => expect(screen.getByText("what about the scan")).toBeTruthy());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Forget this conversation and start again" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Forget it" }));
    });
    await waitFor(() => expect(screen.getByText("Not now.")).toBeTruthy());
    expect(deletes).toBe(1);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    await waitFor(() => expect(deletes).toBe(2));
    await waitFor(() => expect(screen.queryByText("Not now.")).toBeNull());
  });
});

describe("a question Pip never took", () => {
  it("is in the box again when the panel is opened again, and gone once it was answered", async () => {
    let refuse = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input).replace(API_BASE, "");
        if (path.startsWith("/v1/copilot/conversation")) return json({ turns: [], has_more: false });
        if (!path.startsWith("/v1/copilot/ask")) return json({});
        if (refuse) return json({ title: "Busy", detail: "Too many questions at once.", kind: "rate_limited", retryable: true }, 429);
        return new Response('event: text\ndata: {"delta":"Twelve."}\n\nevent: done\ndata: {"disclosure":null}\n\n', {
          headers: { "content-type": "text/event-stream" },
        });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const both = () =>
      render(
        <QueryClientProvider client={client}>
          <Screen />
          <PanelMount />
        </QueryClientProvider>,
      );
    const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
    const first = both();
    fireEvent.change(box(), { target: { value: "How many calls yesterday?" } });
    await act(async () => fireEvent.keyDown(box(), { key: "Enter" }));
    await screen.findByText("Too many questions at once.");
    expect(box().value).toBe("");

    first.unmount();
    const second = both();
    expect(box().value).toBe("How many calls yesterday?");

    refuse = false;
    await act(async () => fireEvent.keyDown(box(), { key: "Enter" }));
    await screen.findByText("Twelve.");
    second.unmount();
    both();
    expect(box().value).toBe("");
  });
});

describe("Try again after an answer that stopped part-way", () => {
  /** FAILS IF the second try carries the first one's half answer: the server then takes it for
   *  a new request and makes a change it had already made a second time. */
  it("sends the same question with the same history", async () => {
    const asks: { question: string; history: unknown[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input).replace(API_BASE, "");
        if (path.startsWith("/v1/copilot/conversation")) return json({ turns: [], has_more: false });
        if (!path.startsWith("/v1/copilot/ask")) return json({});
        asks.push(JSON.parse(String(init?.body)) as { question: string; history: unknown[] });
        return new Response('event: text\ndata: {"delta":"I made the agent."}\n\n', {
          headers: { "content-type": "text/event-stream" },
        });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Screen />
          <PanelMount />
        </QueryClientProvider>,
      );
    });
    const box = await screen.findByLabelText("Your question about this screen");
    await act(async () => {
      fireEvent.change(box, { target: { value: "make an agent" } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    });
    const again = await screen.findByRole("button", { name: "Try again" });
    await act(async () => {
      fireEvent.click(again);
    });
    await waitFor(() => expect(asks).toHaveLength(2));
    expect(asks[1]?.question).toBe(asks[0]?.question);
    expect(asks[1]?.history).toEqual(asks[0]?.history);
  });
});
