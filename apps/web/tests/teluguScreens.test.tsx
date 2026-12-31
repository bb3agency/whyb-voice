import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountWords } from "@/app/c/[slug]/AccountWords";
import { IncomingCalls } from "@/app/c/[slug]/IncomingCalls";
import { errorSentence } from "@/app/c/[slug]/leads/RowFailure";
import { Calendar } from "@/components/arc/calendar";
import { NotificationCenter } from "@/components/arc/notification-center";
import { useDraftHold } from "@/components/draftHold";
import { OFFLINE_MOVE } from "@/components/leaveGuard";
import { liveRatePhrase } from "@/lib/api/liveRate";
import { walletEntryLabel } from "@/lib/api/wallet";
import { ApiProblem } from "@/lib/api/client";
import { UnsavedRegistry, useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { jobStarters } from "@/lib/jobStarters";
import { putWords, say, sayGiven } from "@/lib/words/say";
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
    expect(screen.getByRole("dialog", { name: "Save చెయ్యకుండా వెళ్ళిపోవాలా?" })).toBeTruthy();
    expect(OFFLINE_MOVE.title).not.toBe("You are offline");
    expect(OFFLINE_MOVE.description).toBe("Internet వచ్చాక ఆ page open అవుతుంది.");
  });

  it("with no credit, what callers hear is one sentence with the way to add credit inside it", async () => {
    await renderClientPage(<IncomingCalls slug="acme" noCredit />, {
      "/v1/forwarding": {
        whyb_numbers: [{ id: "n1", e164: "+918000000010", answering: true }],
        lines: [],
        max_lines: 5,
        concurrency_testable: false,
        testing_available: true,
      },
      "/v1/inbound-lines": { lines: [] },
      "/v1/inbound-lines/today": { day: "2026-12-26", lines: [] },
    });
    const link = await screen.findByRole("link", { name: "Credit add చేస్తే" });
    expect(link.parentElement?.textContent).toBe(
      "మీరు ఇప్పుడు call ఎత్తలేరని callers కి వినిపిస్తుంది. Credit add చేస్తే మీ agent వెంటనే మళ్ళీ ఎత్తుతుంది.",
    );
    expect(screen.getByText("ఆగింది: credit లేదు")).toBeTruthy();
  });

  it("each job on the home page says what it does, and a business's own line stays as it is", () => {
    expect(jobStarters(null).filter((job) => !/[\u0c00-\u0c7f]/.test(job.line))).toEqual([]);
    // Each is the name of a job, "the reminding of bookings", and not an order to do it.
    expect(jobStarters(null).filter((job) => !job.title.endsWith("డం"))).toEqual([]);
    const own = jobStarters({ outbound_purpose: "Call farmers who asked about seeds." });
    expect(own.find((job) => job.key === "call_new_leads")?.line).toBe("Call farmers who asked about seeds.");
  });

  it("a booking's time is not taken to go on into the next sentence", () => {
    expect(sayGiven("Booked for Fri 2 Jan, 5:30 PM.")).toBe("Fri 2 Jan, 5:30 PM కి book అయింది.");
    expect(sayGiven("Booked for Fri 2 Jan, 5:30 PM. They asked for Sat 3 Jan, 6:00 PM.")).toBe(
      "Fri 2 Jan, 5:30 PM కి book అయింది. వాళ్ళు Sat 3 Jan, 6:00 PM కి అడిగారు.",
    );
    const goesOn = "Booked for Fri 2 Jan, 5:30 PM. Something else follows.";
    expect(sayGiven(goesOn)).toBe(goesOn);
    expect(sayGiven("Dr. Rao wants another time")).toBe("Dr. Rao వేరే టైమ్ అడిగారు");
  });

  it("what the server says of bookings, closed days and other systems is in Telugu, figures as they are", () => {
    expect(sayGiven("3 patients are booked on a day you are closed")).toBe("మీకు సెలవు ఉన్న రోజున 3 మందికి bookings ఉన్నాయి");
    expect(sayGiven("Ravi is booked on a day you are closed")).toBe("మీకు సెలవు ఉన్న రోజున Ravi కి booking ఉంది");
    expect(sayGiven("Fri 2 Jan. No reminder goes out until you move, cancel or keep each one.")).toBe(
      "Fri 2 Jan. మీరు మార్చే వరకు, cancel చేసే వరకు, లేదా ఉంచే వరకు గుర్తు చేసే call వెళ్ళదు.",
    );
    expect(sayGiven("Ravi cancelled their appointment")).toBe("Ravi వాళ్ళ appointment cancel చేశారు");
    expect(sayGiven("Fri 2 Jan, 5:30 PM is free again.")).toBe("Fri 2 Jan, 5:30 PM మళ్ళీ ఖాళీ అయింది.");
    expect(sayGiven("60 updates did not reach your spreadsheet")).toBe("60 updates మీ spreadsheet కి చేరలేదు");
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
