import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InsightsCard, insightRowsOf } from "@/app/c/[slug]/calls/[callId]/InsightsCard";
import { TURN_DETECTION_LABELS } from "@/app/admin/tenants/[tenantId]/agents/[agentId]/prompt/sections/turnDetection";
import { UNKNOWN_CAPABILITIES } from "@/lib/businessCapabilities";
import type { CallDetail } from "@/lib/api/client";

/**
 * D-940. The call's reading in short lines (how it ended, objections, problems, next step)
 * naming no provider; and Timer v2 offered to an operator in plain words.
 */

type Insights = NonNullable<CallDetail["insights"]>;

const READING: Insights = {
  outcome: "not_interested",
  no_reason: "price",
  objections: [{ text: "The EMI is too high", kind: "price" }],
  issues: [{ text: "Payment link does not open", kind: "payment" }],
  next_step: {
    kind: "callback",
    at: "2026-10-31T04:30:00Z",
    note: "After salary day",
    status: "open",
  },
};

describe("InsightsCard", () => {
  it("gives the page's opening lines how it ended and the next step, once each", () => {
    const rows = insightRowsOf(READING, UNKNOWN_CAPABILITIES);
    expect(rows.cameTo).toBe("Not interested (price)");
    expect(rows.step?.text).toMatch(/^Call back, /);
    expect(rows.step?.note).toBe("After salary day");
    expect(insightRowsOf({ ...READING, outcome: "interested", next_step: null }, UNKNOWN_CAPABILITIES)).toMatchObject({
      cameTo: "Interested",
      step: null,
    });
  });

  it("shows the objections and the problems, and does not repeat how it ended", () => {
    render(<InsightsCard insights={READING} />);
    expect(screen.queryByText("Not interested (price)")).toBeNull();
    expect(screen.getByText("The EMI is too high")).toBeTruthy();
    expect(screen.getByText("Payment link does not open")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/bolna/i);
  });

  it("is not drawn when they raised nothing", () => {
    const { container } = render(<InsightsCard insights={{ ...READING, objections: [], issues: [] }} />);
    expect(container.textContent).toBe("");
  });
});

describe("turn detection options", () => {
  it("offers Timer v2 in plain words", () => {
    expect(TURN_DETECTION_LABELS.timer_v2).toBe("Silence + check");
  });
});
