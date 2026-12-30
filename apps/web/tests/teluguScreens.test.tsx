import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountWords } from "@/app/c/[slug]/AccountWords";
import { errorSentence } from "@/app/c/[slug]/leads/RowFailure";
import { Calendar } from "@/components/arc/calendar";
import { NotificationCenter } from "@/components/arc/notification-center";
import { useDraftHold } from "@/components/draftHold";
import { OFFLINE_MOVE } from "@/components/leaveGuard";
import { liveRatePhrase } from "@/lib/api/liveRate";
import { walletEntryLabel } from "@/lib/api/wallet";
import { ApiProblem } from "@/lib/api/client";
import { UnsavedRegistry, useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { putWords, say } from "@/lib/words/say";
import { loadTelugu } from "@/lib/words/telugu";

import { renderBillingHub, hubUsageIdle } from "./billingHub";
import { OWNER_ME, prepaidWallet } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

/**
 * An account that reads Telugu meets no English where the list already holds the Telugu: a sentence
 * the server wrote, a name only a screen reader says, and the language each page is marked with.
 */

const at = vi.hoisted(() => ({ path: "/c/acme" }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

const TELUGU_ME = { ...OWNER_ME, organization: { ...OWNER_ME.organization!, app_language: "te-IN" } };
const BILLING_ME = { ...TELUGU_ME, permissions: [...OWNER_ME.permissions, "wallet:read", "billing:read"] };
const ENGLISH = /[A-Za-z]+ [a-z]+ [a-z]+ [a-z]+/;

beforeEach(async () => {
  window.localStorage.clear();
  const words = await loadTelugu();
  act(() => putWords(words));
});
afterEach(() => act(() => putWords(null)));

describe("the language a page is marked with", () => {
  it.each([
    ["/c/acme", "te"],
    ["/c/acme/appointments", "te"],
    ["/c/acme/calls/0192", "te"],
    ["/c/acme/campaigns", "en"],
  ])("%s is %s", async (path, lang) => {
    at.path = path;
    await renderClientPage(<AccountWords waiting={null}>here</AccountWords>, { "/v1/me": TELUGU_ME });
    expect(await screen.findByText("here")).toBeTruthy();
    expect(document.documentElement.lang).toBe(lang);
  });
});

describe("in Telugu", () => {
  it("a sentence that begins with the business's own word begins with a capital, and nobody's name is touched", () => {
    expect(say("Choose {people}", { people: "patients" })).toBe("Patients choose చెయ్యండి");
    expect(say("Added by {who}", { who: "asha" })).toBe("asha add చేశారు");
    expect(say("All {people}", { people: "OPD visits" })).toBe("OPD visits అందరూ");
  });

  it("the calendar says which day is today", () => {
    render(<Calendar selected={null} onSelect={() => {}} />);
    expect(screen.getByLabelText(/, ఈ రోజు$/)).toBeTruthy();
  });

  it("the price of the calls running now is not half in English", () => {
    expect(liveRatePhrase({ calls: 1, inr_per_min: "4.50" })).toBe("దాదాపు ₹4.50 నిమిషానికి");
  });

  it("the credit history names a charge as the rest of Billing does", () => {
    expect(walletEntryLabel({ label: "Phone number rental", reason: "usage" })).toBe("Phone number rent");
    expect(walletEntryLabel({ label: null, reason: "topup" })).toBe("Credit add అయింది");
  });

  it("the bell says both lines of an item, as Needs attention does", () => {
    render(
      <NotificationCenter
        label="bell"
        title="Notifications"
        heading="Notifications"
        count={1}
        state="ready"
        items={[{ id: "1", title: "Your credit is running low", detail: "Below ₹200. Top up before your calls stop." }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^bell/ }));
    expect(screen.getByText("₹200 కంటే తగ్గింది. Calls ఆగక ముందే top up చెయ్యండి.")).toBeTruthy();
  });

  it("a change that was refused gives the reason in the same language", () => {
    const refused = (status: number, detail: string) =>
      new ApiProblem(status, { kind: "business_rule", type: "x", title: detail, detail, retryable: false });
    const said = errorSentence(refused(409, "This account is suspended and cannot place calls."));
    expect(said).not.toMatch(/suspended and cannot/);
    expect(said).not.toMatch(ENGLISH);
  });

  it("the question over unsaved typing has its answers in Telugu, and the offline message its heading", () => {
    function Typed() {
      useUnsavedGuard(true);
      return null;
    }
    function Form() {
      const { registry, hold, question } = useDraftHold();
      return (
        <UnsavedRegistry.Provider value={registry}>
          <Typed />
          <button type="button" onClick={() => hold(() => {})}>go</button>
          {question}
        </UnsavedRegistry.Provider>
      );
    }
    render(<Form />);
    fireEvent.click(screen.getByRole("button", { name: "go" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
    expect(OFFLINE_MOVE.title).not.toBe("You are offline");
  });

  it("the monthly fee is a row like the others on Billing", async () => {
    await renderBillingHub({
      ...hubUsageIdle(),
      "/v1/me": BILLING_ME,
      "/v1/billing/wallet": prepaidWallet(),
      "/v1/billing/wallet/ledger?limit=50": { entries: [], payments: [] },
      "/v1/billing/wallet/topups": [],
      "/v1/billing/topups/packs": { packs: [] },
      "/v1/billing/platform-fee": {
        enabled: true,
        amount_inr: "999.00",
        exemption: null,
        outbound_paused: false,
        grace_days: 7,
        charges: [
          {
            id: "0192f0aa-7777-7000-8000-0000000000f1",
            period: "2026-12",
            amount_inr: "999.00",
            issued_at: "2026-12-01T00:00:00Z",
            grace_ends_at: "2026-12-08T00:00:00Z",
            status: "paid",
            paid_at: "2026-12-02T00:00:00Z",
            payment_method: null,
          },
        ],
      },
    });
    expect(await screen.findByText("నెల fee")).toBeTruthy();
    expect(screen.getByText("నెలకి ₹999, December 2026 pay అయింది")).toBeTruthy();
  });
});
