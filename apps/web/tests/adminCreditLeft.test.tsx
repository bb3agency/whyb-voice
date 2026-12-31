import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CreditAmount, creditLine, type TenantCredit } from "@/components/admin/credit";

describe("the credit as one amount, in the list of clients", () => {
  const CLIENT: TenantCredit = { plan_tier: "prepaid", credit_inr: "210.00", minutes_left: [{ voice_tier: "clear", label: "Clear", minutes: 40 }] };
  const said = (over: Partial<TenantCredit>) =>
    render(<CreditAmount credit={{ ...CLIENT, ...over }} />).container.textContent;

  it("says in words what an operator scans the list for", () => {
    expect(said({})).toBe("₹210");
    expect(said({ credit_inr: "-1200.50" })).toBe("Overdrawn: -₹1,200.50");
    expect(said({ minutes_left: [{ voice_tier: "clear", label: "Clear", minutes: 0 }] })).toBe("₹210, no minutes");
    expect(said({ credit_inr: "0.00", minutes_left: null })).toBe("On trial");
    expect(said({ plan_tier: "managed", credit_inr: null, minutes_left: null })).toBe("Moving to credits");
  });

  it("says what the balance buys, and money that is in no pack", () => {
    expect(creditLine({ ...CLIENT, credit_unpacked_inr: "50.00" })).toBe("Clear 40 min, ₹50.00 not in a pack yet");
    expect(creditLine({ ...CLIENT, minutes_left: null })).toBeNull();
  });
});
