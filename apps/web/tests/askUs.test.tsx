import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WalletLedgerPanel } from "@/app/c/[slug]/billing/WalletLedgerPanel";
import { AskUs } from "@/components/askUs/AskUs";
import { ToastProvider } from "@/components/arc/toast";
import { REQUEST_WORDS, type ClientRequest } from "@/lib/api/clientRequests";
import { useClientRealm } from "@/lib/api/session";

import { problem, renderClientPage } from "./harness";

/** Every "Ask us" asks a yes or no question, files a request, and says what came of it (D-1225). */

const OWNER = { user_id: "u1", tenant_id: "t1", role: "owner", permissions: ["org:read", "org:manage", "wallet:read"], impersonating: false };
const STAFF = { ...OWNER, role: "staff", permissions: ["org:read", "wallet:read"] };

function asked(over: Partial<ClientRequest> = {}): ClientRequest {
  return {
    id: "r1",
    kind: "older_credit_history",
    subject: "",
    status: "open",
    note: null,
    created_at: "2026-12-26T06:30:00Z",
    resolved_at: null,
    answer: null,
    ...over,
  };
}

function Older() {
  const { session } = useClientRealm();
  return (
    <ToastProvider>
      <AskUs session={session} kind="older_credit_history">
        Ask us for older ones
      </AskUs>
    </ToastProvider>
  );
}

function City() {
  const { session } = useClientRealm();
  return (
    <AskUs session={session} kind="phone_number" look="button">
      Ask us
    </AskUs>
  );
}

const press = (name: string | RegExp) => act(async () => void fireEvent.click(await screen.findByRole("button", { name })));

describe("asking us", () => {
  it("asks yes or no, files the request, and says when it was asked", async () => {
    let filed = false;
    const { calls } = await renderClientPage(<Older />, {
      "/v1/me": OWNER,
      "GET /v1/client-requests": () => ({ requests: filed ? [asked()] : [] }),
      "POST /v1/client-requests": () => {
        filed = true;
        return asked();
      },
    });
    await press("Ask us for older ones");
    const box = await screen.findByRole("dialog", { name: "Ask us for your older entries?" });
    expect(within(box).getByRole("button", { name: "No" })).toBeTruthy();
    await press("Yes, ask");
    expect(await screen.findByText("Asked on 26 Dec. We will tell you here.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask us for older ones" })).toBeNull();
    expect(JSON.parse(calls.find((c) => c.method === "POST")?.body ?? "{}")).toEqual({
      kind: "older_credit_history",
      subject: "",
      note: null,
    });
  });

  it("sends nothing on No", async () => {
    const { calls } = await renderClientPage(<Older />, { "/v1/me": OWNER });
    await press("Ask us for older ones");
    await press("No");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("asks for what we need to know before it sends", async () => {
    const { calls } = await renderClientPage(<City />, {
      "/v1/me": OWNER,
      "POST /v1/client-requests": asked({ kind: "phone_number" }),
    });
    await press("Ask us");
    await press("Yes, ask");
    expect(await screen.findByText("Write it in a few words.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: /Which city/ }), { target: { value: " Guntur " } });
    await press("Yes, ask");
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "POST")?.body ?? "{}").note).toBe("Guntur");
  });

  it("shows our no with its reason, and the way to ask again", async () => {
    await renderClientPage(<Older />, {
      "/v1/me": OWNER,
      "/v1/client-requests": {
        requests: [asked({ status: "declined", resolved_at: "2026-12-27T06:30:00Z", answer: "Your invoices hold them all." })],
      },
    });
    expect(await screen.findByText(/We said no on 27 Dec\. Your invoices hold them all\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask again" })).toBeTruthy();
  });

  it("keeps a refusal in the box", async () => {
    await renderClientPage(<Older />, {
      "/v1/me": OWNER,
      "POST /v1/client-requests": problem(409, {
        kind: "conflict",
        type: "urn:whyb:conflict/client_request_too_soon",
        title: "We have just answered this. You can ask again a day after our answer.",
        detail: "We have just answered this. You can ask again a day after our answer.",
        retryable: false,
      }),
    });
    await press("Ask us for older ones");
    await press("Yes, ask");
    const box = await screen.findByRole("dialog");
    expect(await within(box).findByText(/You can ask again a day after our answer/)).toBeTruthy();
  });

  it("tells somebody who may not ask who can", async () => {
    await renderClientPage(<Older />, { "/v1/me": STAFF });
    expect(await screen.findByText("Only an owner can ask.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Ask us for older ones" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers nothing more once we opened it, where asking again would be refused", async () => {
    await renderClientPage(<Older />, {
      "/v1/me": OWNER,
      "/v1/client-requests": { requests: [asked({ status: "done", resolved_at: "2026-12-27T06:30:00Z" })] },
    });
    expect(await screen.findByText("Done on 27 Dec.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is not offered to an operator viewing the account, who would be asking themselves", async () => {
    window.history.replaceState(null, "", "/c/acme/billing?view=admin");
    await renderClientPage(<Older />, { "/v1/me": { ...OWNER, impersonating: true, withheld_acts: [] } });
    expect(await screen.findByText(/^This stays with the client/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Ask us for older ones" }) as HTMLButtonElement).disabled).toBe(true);
    window.history.replaceState(null, "", "/");
  });

  it("asks a question in every box, with a yes or no answer", () => {
    for (const words of Object.values(REQUEST_WORDS)) {
      expect(words.title.endsWith("?")).toBe(true);
      expect(words.body.endsWith(".")).toBe(true);
    }
  });
});

const entry = (n: number) => ({
  id: `e${n}`,
  delta_inr: "-3.00",
  reason: "usage",
  label: null,
  ref: null,
  balance_after_inr: `${n}.00`,
  lots: [],
  occurred_at: "2026-11-20T06:30:00Z",
  payment_ref: null,
});

function Ledger() {
  const { session } = useClientRealm();
  return <WalletLedgerPanel session={session} labels={undefined} />;
}

it("says the day a bank transfer was paid under its entry, beside the day we recorded it", async () => {
  const paid = { ...entry(100), reason: "topup", delta_inr: "100.00", payment_ref: "UTR1", paid_on: "2026-11-17" };
  await renderClientPage(<Ledger />, {
    "/v1/me": OWNER,
    "/v1/billing/wallet/ledger?limit=50": { entries: [paid, entry(3)], payments: [], has_older: false, older_open: false },
  });
  expect(await screen.findAllByText(/^Paid on /)).toHaveLength(1);
  expect(screen.getByText("Paid on 17 Nov 2026")).toBeTruthy();
  expect(document.body.textContent).toContain("20 Nov 2026");
});

describe("older credit history", () => {
  it("offers to ask for older entries only where there are some", async () => {
    const first = { entries: [entry(100)], payments: [], has_older: false, older_open: false };
    const page = await renderClientPage(<Ledger />, { "/v1/me": OWNER, "/v1/billing/wallet/ledger?limit=50": first });
    expect(await screen.findByText("₹100")).toBeTruthy();
    expect(screen.queryByText(/Ask us for older ones/)).toBeNull();
    page.unmount();
    await renderClientPage(<Ledger />, { "/v1/me": OWNER, "/v1/billing/wallet/ledger?limit=50": { ...first, has_older: true } });
    expect(await screen.findByRole("button", { name: "Ask us for older ones" })).toBeTruthy();
  });

  it("opens them a page at a time once we have said yes", async () => {
    await renderClientPage(<Ledger />, {
      "/v1/me": OWNER,
      "/v1/billing/wallet/ledger?limit=50": { entries: [entry(103)], payments: [], has_older: true, older_open: true },
      "/v1/billing/wallet/ledger?limit=50&before=e103": { entries: [entry(102)], payments: [], has_older: true, older_open: true },
      "/v1/billing/wallet/ledger?limit=50&before=e102": { entries: [entry(101)], payments: [], has_older: false, older_open: true },
    });
    await press("Show older entries");
    expect(await screen.findByText("₹102")).toBeTruthy();
    expect(screen.queryByText("₹101")).toBeNull();
    await press("Show older entries");
    expect(await screen.findByText("₹101")).toBeTruthy();
    expect(screen.getByText("₹103")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show older entries" })).toBeNull();
    expect(screen.queryByText(/Ask us/)).toBeNull();
  });
});
