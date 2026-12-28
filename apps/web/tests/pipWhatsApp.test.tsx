import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PipWhatsAppUse } from "@/app/admin/ops/pip-quality/PipWhatsAppUse";
import { PipWhatsApp } from "@/components/copilot/workspace/PipWhatsApp";
import type { PipWhatsApp as Link, PipWhatsAppCode } from "@/lib/copilot/whatsapp";

import { expectNoA11yViolations } from "./a11y";
import { renderAdminPage } from "./harness";
import { requestPath } from "./requestPath";

/** Linking your own WhatsApp number to Pip, in every state the server can answer (D-1320). */

const NONE: Link = {
  status: "not_linked",
  our_number: "+919000000001",
  number: null,
  linked_at: null,
  ends_at: null,
  voice_notes: false,
};
const LINKED: Link = {
  ...NONE,
  status: "linked",
  number: "+91 ••••• ••210",
  linked_at: "2026-12-28T06:00:00Z",
  ends_at: "2027-03-28T06:00:00Z",
};
const CODE: PipWhatsAppCode = {
  code: "PIP-7K4M-Q2XT",
  our_number: "+919000000001",
  open_url: "https://wa.me/919000000001?text=PIP-7K4M-Q2XT",
  expires_at: "",
};

let link: Link = NONE;
let codeStatus = 201;
let sent: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  link = NONE;
  codeStatus = 201;
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      sent.push(`${method} ${requestPath(input)}`);
      if (requestPath(input).startsWith("/v1/copilot/whatsapp/code")) {
        if (codeStatus !== 201) return json({ type: "x", title: "Too many codes", status: codeStatus, detail: "You asked for several codes in the last hour." }, codeStatus);
        return json({ ...CODE, expires_at: new Date(Date.now() + 600_000).toISOString() }, 201);
      }
      if (method === "DELETE") link = NONE;
      return json(link);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PipWhatsApp session={{ orgSlug: "acme" }} />
    </QueryClientProvider>,
  );
}

describe("Pip on WhatsApp in Pip's settings", () => {
  it("says it is not available yet, with nothing to press, while our switch is off", async () => {
    link = { ...NONE, status: "not_available", our_number: null };
    show();
    expect(await screen.findByText("Not available yet.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks for Pip to be on first", async () => {
    link = { ...NONE, status: "pip_off", our_number: null };
    show();
    expect(await screen.findByText(/Turn Pip on for this account first/)).toBeTruthy();
  });

  it("shows a code and our chat, and becomes the linked number by itself", async () => {
    const { container } = show();
    fireEvent.click(await screen.findByRole("button", { name: "Link my WhatsApp" }));
    expect(await screen.findByText("PIP-7K4M-Q2XT")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open WhatsApp" }).getAttribute("href")).toBe(CODE.open_url);
    await expectNoA11yViolations(container, "Pip on WhatsApp");
    link = LINKED;
    await waitFor(() => expect(screen.getByText("+91 ••••• ••210")).toBeTruthy(), { timeout: 5_000 });
    expect(screen.queryByText("PIP-7K4M-Q2XT")).toBeNull();
    await expectNoA11yViolations(container, "Pip on WhatsApp");
  }, 10_000);

  it("offers a new code once the ten minutes are over", async () => {
    show();
    const button = await screen.findByRole("button", { name: "Link my WhatsApp" });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    await screen.findByText("PIP-7K4M-Q2XT");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(601_000);
    });
    expect(screen.queryByText("PIP-7K4M-Q2XT")).toBeNull();
    expect(screen.getByRole("button", { name: "Get a new code" })).toBeTruthy();
  });

  it("says why a code was refused", async () => {
    codeStatus = 429;
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Link my WhatsApp" }));
    expect(await screen.findByText(/You asked for several codes in the last hour/)).toBeTruthy();
  });

  it("unlinks only after a yes", async () => {
    link = LINKED;
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Unlink" }));
    expect(sent.some((one) => one.startsWith("DELETE"))).toBe(false);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Unlink" }));
    expect(await screen.findByRole("button", { name: "Link my WhatsApp" })).toBeTruthy();
    expect(sent).toContain("DELETE /v1/copilot/whatsapp");
  });
});

describe("the admin's part", () => {
  it("counts people and names what is still missing, linked to its setting", async () => {
    renderAdminPage(<PipWhatsAppUse enabled />, {
      "/v1/ops/pip-whatsapp": {
        switched_on: true,
        missing: ["whatsapp_cloud_access_token"],
        people: 14,
        accounts: 9,
        messages: 1284,
      },
    });
    expect(await screen.findByText("Switched on, but not answering yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add WhatsApp access token" })).toBeTruthy();
    expect(screen.getByText("1,284")).toBeTruthy();
  });
});
