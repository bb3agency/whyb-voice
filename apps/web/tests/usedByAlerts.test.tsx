import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { UsedBy, WhatStops } from "@/app/c/[slug]/integrations/UsedBy";
import type { CredentialUsage } from "@/lib/api/actions";

/** A connected WhatsApp that only alerts the team or sends a Follow-up is in use, and
 *  disconnecting it says so. */

afterEach(cleanup);

const usage = (over: Partial<CredentialUsage>): CredentialUsage[] => [
  { credential_id: "w1", agents: [], actions: [], sheets: 0, caller_messages: [], team_numbers: 0, follow_ups: 0, bookings: false, ...over },
];

describe("what a connected account is used for", () => {
  it("names the team's alerts and the Follow-ups", () => {
    render(<UsedBy usage={usage({ team_numbers: 2, follow_ups: 1 })} ids={["w1"]} />);
    expect(screen.getByText("Used by your team's alerts, and a Follow-up")).toBeTruthy();
  });

  it("says what a disconnect stops", () => {
    render(<WhatStops usage={usage({ team_numbers: 1, follow_ups: 3 })} id="w1" />);
    expect(screen.getByText("Alerts about calls stop on one of your team's phones.")).toBeTruthy();
    expect(screen.getByText("3 Follow-ups can no longer send WhatsApp messages.")).toBeTruthy();
    expect(screen.queryByText("No agent uses it.")).toBeNull();
  });
});
