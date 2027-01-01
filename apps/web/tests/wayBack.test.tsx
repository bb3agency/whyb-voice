import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LeadDetailScreen } from "@/app/c/[slug]/leads/[leadId]/LeadDetailScreen";
import PhoneNumberPage from "@/app/c/[slug]/phone-number/page";
import { OWN_NUMBERS_PATHS } from "@/lib/api/ownNumbers";
import { fromOf, withFrom } from "@/lib/useWayBack";

import { NO_FORWARDING_ROUTES, PHONE_NUMBERS_SETTINGS_ROUTES } from "./fixtures/forwarding";
import { OWNER_ME } from "./fixtures/sharedReads";
import { noReply, renderClientPage, type Routes } from "./harness";

/**
 * From a place that is held up (the go-live guide, a campaign, a call) to the page that clears it
 * and back again: the link says where it comes from, and the page leads back there and on.
 */

const at = vi.hoisted(() => ({ path: "/c/acme/phone-number", search: "" }));

vi.mock("next/navigation", () => ({
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(at.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

beforeEach(() => {
  at.path = "/c/acme/phone-number";
  at.search = "";
});

const from = (path: string, search = "") => fromOf(path, new URLSearchParams(search));

describe("where a link says it comes from", () => {
  it("names the place, with its record where it has one", () => {
    expect(from("/c/acme/go-live")).toBe("go-live");
    expect(from("/c/acme/campaigns/c1")).toBe("campaign.c1");
    expect(from("/c/acme/inbound/l1/callers")).toBe("line.l1");
    expect(from("/c/acme/make-a-call", "lead=p1&agent=a1")).toBe("to-lead.p1");
    expect(from("/c/acme/campaigns")).toBeNull();
    expect(from("/c/acme/agents/new")).toBeNull();
    expect(from("/c/acme/leads")).toBeNull();
    expect(from("/c/acme/attention")).toBe("attention");
  });

  it("keeps the first place over a page on the way, and drops one it does not know", () => {
    expect(from("/c/acme/phone-number", "from=go-live")).toBe("go-live");
    expect(from("/c/acme/billing", "from=campaign.c1")).toBe("campaign.c1");
    expect(from("/c/acme/phone-number", "from=constructor")).toBe("phone-number");
    expect(from("/c/acme/billing", "from=//elsewhere.example")).toBeNull();
  });

  it("marks only the pages that lead back, and keeps the section a link names", () => {
    expect(withFrom("/c/acme/billing?tab=credits", "go-live")).toBe("/c/acme/billing?tab=credits&from=go-live");
    expect(withFrom("/c/acme/verify-business#calling-numbers", "campaign.c1")).toBe(
      "/c/acme/verify-business?from=campaign.c1#calling-numbers",
    );
    expect(withFrom("/c/acme/agents/a1", "campaign.c1")).toBe("/c/acme/agents/a1");
    expect(withFrom("/c/acme/calls/k1", "attention")).toBe("/c/acme/calls/k1?from=attention");
    expect(withFrom("/c/acme/calls/k1", "campaign-calls.c1")).toBe("/c/acme/calls/k1?from=campaign-calls.c1");
    expect(withFrom("/c/acme/leads?campaign_id=c1", "campaign.c1")).toBe("/c/acme/leads?campaign_id=c1");
    expect(withFrom("/c/acme/phone-number", "phone-number")).toBe("/c/acme/phone-number");
    expect(withFrom("/c/acme/billing", null)).toBe("/c/acme/billing");
  });
});

describe("one lead opened from Needs attention", () => {
  it("leads back there, and to every lead when it was opened from the list", async () => {
    at.path = "/c/acme/leads/lead-1";
    at.search = "from=attention";
    const table = { "/v1/me": OWNER_ME, "/v1/leads/lead-1": noReply(), "/v1/members": noReply(), "/v1/leads/lead-1/timeline?limit=50": noReply(), "/v1/compliance/call-consent/leads/lead-1": noReply() };
    const first = await renderClientPage(<LeadDetailScreen slug="acme" leadId="lead-1" />, table);
    expect((await screen.findByRole("link", { name: "Back to Needs attention" })).getAttribute("href")).toBe("/c/acme/attention");
    first.unmount();
    at.search = "";
    await renderClientPage(<LeadDetailScreen slug="acme" leadId="lead-1" />, table);
    expect((await screen.findByRole("link", { name: "All leads" })).getAttribute("href")).toBe("/c/acme/leads");
  });
});

const NUMBER = "+918012345671";

describe("the first number of a business", () => {
  function buying(over: Routes = {}): Routes {
    let bought = false;
    return {
      "/v1/me": OWNER_ME,
      ...NO_FORWARDING_ROUTES,
      ...PHONE_NUMBERS_SETTINGS_ROUTES,
      "/v1/agents": [{ id: "agent-1", name: "Reception", status: "live", direction: "both" }],
      "/v1/campaigns/numbers": () =>
        bought
          ? [
              {
                id: "n1",
                e164: NUMBER,
                series: "standard",
                dlt_status: "registered",
                supplied_by_us: true,
                answerable: true,
                agent_id: "agent-1",
                inbound_line_id: "l1",
                inbound_line_name: "Front desk",
                direction: "both",
                places_calls: true,
                held: false,
                releasable: true,
              },
            ]
          : [],
      "/v1/inbound-lines": { lines: [LINE] },
      "/v1/inbound-lines/l1": LINE,
      [OWN_NUMBERS_PATHS.status]: {
        available: true,
        paid: true,
        trial: null,
        kyc_status: "verified",
        business_status: "accepted",
        step: "ready",
        inr_per_month: "499.00",
      },
      [OWN_NUMBERS_PATHS.cities]: [{ name: "Hyderabad", available: 12 }],
      [OWN_NUMBERS_PATHS.available("Hyderabad", "")]: {
        numbers: [{ number: NUMBER.slice(1), e164: NUMBER, city: "Hyderabad", inr_per_month: "499.00" }],
      },
      [`POST ${OWN_NUMBERS_PATHS.purchase}`]: () => {
        bought = true;
        return {
          number_id: "n1",
          e164: NUMBER,
          inr_per_month: "499.00",
          attachment: "unchanged",
          replayed: false,
          first_period: "charged",
          inbound_line_id: "l1",
          calling_number_confirmed: true,
        };
      },
      ...over,
    };
  }
  const LINE = { id: "l1", name: "Front desk", agent_id: "agent-1", script: { opening_line: "Hello" }, live: false, numbers: [{ id: "n1", e164: NUMBER }] };

  async function buy() {
    fireEvent.change(await screen.findByLabelText("City"), { target: { value: "Hyderabad" } });
    fireEvent.click(screen.getByRole("button", { name: "Show numbers" }));
    const offer = (await screen.findByRole("button", { name: "Buy +91 80123 45671" })) as HTMLButtonElement;
    await waitFor(() => expect(offer.disabled).toBe(false));
    fireEvent.click(offer);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Buy this number" }));
  }

  it("keeps saying what was bought and charged once the number is in the list", async () => {
    at.search = "from=go-live";
    await renderClientPage(<PhoneNumberPage />, buying());
    expect((await screen.findByRole("link", { name: "Back to going live" })).getAttribute("href")).toBe("/c/acme/go-live");
    await buy();
    // The number is in the list, and the notice above it stands.
    expect(await screen.findByText("Your numbers")).toBeTruthy();
    expect(screen.getByText("+91 80123 45671 is yours")).toBeTruthy();
    expect(screen.getByText("₹499 charged now, then monthly.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Put it live" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Continue going live" }).getAttribute("href")).toBe("/c/acme/go-live");
    // Its line is a draft, so nothing on the page calls the number ready.
    expect(screen.getByText("Line not live yet")).toBeTruthy();
    expect(screen.queryByText("Ready")).toBeNull();
  });

  it("asks a colleague to ask the owner where only credit is missing", async () => {
    await renderClientPage(
      <PhoneNumberPage />,
      buying({
        "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["org:read", "calls:read"] },
        [OWN_NUMBERS_PATHS.status]: { available: true, paid: false, trial: "running", kyc_status: "not_started", business_status: null, step: "add_credit", inr_per_month: "499.00" },
      }),
    );
    expect(await screen.findByText("Ask the account owner to add credit.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Add credit" })).toBeNull();
  });
});
