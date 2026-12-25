import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CreditAmount, CreditLeft, creditLine, minutesLine } from "@/components/admin/credit";
import type { TenantSummary } from "@/lib/api/admin";

/**
 * Credit in the operator console is stated MINUTES FIRST, RUPEES SECOND (founder,
 * 10 Oct 2026), and never invents a zero: an invoiced client has no wallet, a trial has a
 * balance but no minutes figure, and a row without credit fields says nothing.
 */
const TIERS = [
  { voice_tier: "clear", label: "Clear", minutes: 240 },
  { voice_tier: "studio", label: "Studio", minutes: 80 },
];

describe("credit left", () => {
  it("puts the minutes before the rupees", () => {
    const { container } = render(
      <CreditLeft compact credit={{ plan_tier: "prepaid", credit_inr: "3400.00", minutes_left: TIERS }} />,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("Clear 240 min or Studio 80 min");
    expect(text.indexOf("240 min")).toBeLessThan(text.indexOf("₹"));
  });

  it("keeps each figure on one line with its words but lets the line break between figures", () => {
    const { container } = render(
      <CreditLeft compact credit={{ plan_tier: "prepaid", credit_inr: "3400.00", minutes_left: TIERS }} />,
    );
    const unbreakable = [...container.querySelectorAll(".whitespace-nowrap")].map((el) => el.textContent);
    expect(unbreakable).toEqual(["Clear 240 min", "Studio 80 min", "₹3,400.00 balance"]);
  });

  it("says Moving to credits for an account still on the retired invoiced motion, never ₹0", () => {
    const { container } = render(
      <CreditLeft credit={{ plan_tier: "managed", credit_inr: null, minutes_left: null }} />,
    );
    expect(container.textContent).toBe("Moving to credits");
  });

  it("says On trial when the balance is known but no minutes may be quoted", () => {
    const { container } = render(
      <CreditLeft credit={{ plan_tier: "prepaid", credit_inr: "50.00", minutes_left: null }} />,
    );
    expect(container.textContent).toContain("On trial");
    expect(container.textContent).toContain("₹50");
  });

  it("marks an overdrawn balance in words as well as colour", () => {
    const { container } = render(
      <CreditLeft credit={{ plan_tier: "prepaid", credit_inr: "-12.00", minutes_left: TIERS }} />,
    );
    expect(container.textContent).toContain("Overdrawn:");
  });

  it("names rupees held in no pack, so 0 min beside a balance is not a contradiction (A7-18)", () => {
    const zero = TIERS.map((tier) => ({ ...tier, minutes: 0 }));
    const { container } = render(
      <CreditLeft
        credit={{
          plan_tier: "prepaid",
          credit_inr: "5000.00",
          minutes_left: zero,
          credit_unpacked_inr: "5000.00",
        }}
      />,
    );
    expect(container.textContent).toContain("₹5,000.00 not in a pack yet");
  });

  it("has no minutes line without tiers", () => {
    expect(minutesLine({ plan_tier: "prepaid", credit_inr: "1.00", minutes_left: [] })).toBeNull();
  });
});

describe("the credit as one amount, in the list of clients", () => {
  const CLIENT = { plan_tier: "prepaid", credit_inr: "210.00", minutes_left: [{ voice_tier: "clear", label: "Clear", minutes: 40 }] };
  const said = (over: Partial<TenantSummary>) =>
    render(<CreditAmount credit={{ ...CLIENT, ...over } as TenantSummary} />).container.textContent;

  it("says in words what an operator scans the list for", () => {
    expect(said({})).toBe("₹210");
    expect(said({ credit_inr: "-1200.50" })).toBe("Overdrawn: -₹1,200.50");
    expect(said({ minutes_left: [{ voice_tier: "clear", label: "Clear", minutes: 0 }] })).toBe("₹210, no minutes");
    expect(said({ credit_inr: "0.00", minutes_left: null })).toBe("On trial");
    expect(said({ plan_tier: "managed", credit_inr: null, minutes_left: null })).toBe("Moving to credits");
  });

  it("says what the balance buys, and money that is in no pack", () => {
    expect(creditLine({ ...CLIENT, credit_unpacked_inr: "50.00" } as TenantSummary)).toBe("Clear 40 min, ₹50.00 not in a pack yet");
    expect(creditLine({ ...CLIENT, minutes_left: null } as TenantSummary)).toBeNull();
  });
});
