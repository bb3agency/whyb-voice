import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import CostPerMinutePage from "@/app/admin/spend/cost-per-minute/page";
import { withMonth } from "@/components/monthField";
import { COST_PER_MINUTE_PATH } from "@/lib/api/costPerMinute";

import { renderAdminRoute } from "./adminRoute";
import { NONE, costPerMinute, minute, months } from "./costPerMinuteData";

/**
 * Cost per minute (D-1325). What matters: a figure is never shown where no minute was sold, a voice
 * sold below its cost says so, the reason for a change is said only where the server knows it, and
 * an older month can be chosen.
 */

const ME = {
  realm: "admin",
  user_id: "0192f0aa-8888-7000-8000-0000000000a2",
  role: "superadmin",
  permissions: ["ops:manage", "billing:read", "org:read"],
};
const MONTHS = `${COST_PER_MINUTE_PATH}?unit=month`;
const show = (data: unknown = costPerMinute(), more: Record<string, unknown> = {}) =>
  renderAdminRoute(<CostPerMinutePage />, { [ADMIN_ME_PATH]: ME, [MONTHS]: data, ...more });
const figures = () => screen.findByRole("region", { name: /^A minute, / });

beforeEach(() => cleanup());

describe("the figures", () => {
  it("say this month, how it moved and what is kept of each minute", async () => {
    await show();
    const text = (await figures()).textContent ?? "";
    expect(text).toContain("All calls, December 2026 so far");
    expect(text).toContain("₹3.78");
    expect(text).toContain("6.9% less than November");
    expect(text).toContain("69 calls, 70.5 minutes sold");
    expect(text).toContain("Clear, sold at ₹4.50");
    expect(text).toContain("You keep ₹0.72");
  });

  it("mark a voice sold below its cost", async () => {
    await show();
    const text = (await figures()).textContent ?? "";
    expect(text).toContain("Below cost");
    expect(text).toContain("₹0.25 lost on each minute");
  });

  it("show no rupees where nobody called", async () => {
    await show(costPerMinute({ periods: months({ clear: { ...NONE, sells_inr_per_min: "4.5000" } }) }));
    const text = (await figures()).textContent ?? "";
    expect(text).toContain("No calls");
    expect(text).not.toContain("₹0.00");
  });
});

describe("the bars", () => {
  it("choose an older month, and the page is about it", async () => {
    await show();
    const october = await screen.findByRole("button", { name: "October 2026: ₹4.22 a minute" });
    expect(screen.getByRole("button", { name: /^December 2026/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(october);
    expect(october.getAttribute("aria-pressed")).toBe("true");
    expect((await figures()).textContent).toContain("All calls, October 2026");
    // The months before anybody called are left out, down to six bars.
    expect(screen.queryByRole("button", { name: /^June 2026/ })).toBeNull();
    expect(screen.getByRole("button", { name: "July 2026: no calls" })).toBeTruthy();
  });

  it("follow the voice chosen", async () => {
    await show();
    fireEvent.click(await screen.findByRole("radio", { name: "Studio" }));
    expect(await screen.findByRole("button", { name: "December 2026: ₹6.25 a minute" })).toBeTruthy();
    expect(screen.getByText("Studio, December 2026")).toBeTruthy();
  });

  it("read weeks when weeks are asked for", async () => {
    const weeks = costPerMinute({
      unit: "week",
      periods: [{ ...months()[11]!, start: "2026-12-28", end: "2027-01-03" }],
    });
    await show(undefined, { [`${COST_PER_MINUTE_PATH}?unit=week`]: weeks });
    fireEvent.click(await screen.findByRole("radio", { name: "Week" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^28 Dec to 3 Jan 2027: / })).toBeTruthy());
    expect((await figures()).textContent).toContain("less than the 4 weeks before");
  });
});

describe("where the money goes", () => {
  it("names each part, how it moved and why", async () => {
    await show();
    const table = await screen.findByRole("table", { name: /^Where the money goes/ });
    const row = (name: string) => within(table).getByText(name).closest("tr")!.textContent ?? "";
    expect(row("Voice")).toContain("Agents spoke less in each minute.");
    expect(row("Voice")).toContain("8.3% less");
    expect(row("Phone line and call service")).toContain("Same");
    expect(row("Thinking")).toContain("The price we pay went up.");
    expect(row("Hearing the caller")).toContain("New");
    expect(row("After the call")).toContain("None");
    expect(screen.getByText("Mostly voice. Agents spoke less in each minute.")).toBeTruthy();
    expect(screen.getByText(/Number rent, ₹200.00, is not in these figures/)).toBeTruthy();
  });

  it("says more calls on Studio rather than blaming a part", async () => {
    await show(costPerMinute({ periods: months({ all: minute({ change_pct: "14.0", because: "mix", moved: null }) }) }));
    expect(await screen.findByText("More of the calls were on Studio.")).toBeTruthy();
  });

  it("says when some calls had no recorded price", async () => {
    await show(costPerMinute({ periods: months({ all: minute({ unpriced_calls: 2 }) }) }));
    expect(await screen.findByText("2 calls had a part with no recorded price")).toBeTruthy();
  });
});

describe("the warning", () => {
  it("says what rose and opens the calls behind it", async () => {
    const calls = {
      calls: [
        // 1 December, 1:30 in the morning in India.
        { call_id: "c1", tenant_id: "t1", client: "Rytu", ended_at: "2026-11-30T20:00:00Z", voice: "studio", minutes: "2", inr: "15.0000", inr_per_min: "7.5000" },
      ],
    };
    await show(undefined, {
      [`${COST_PER_MINUTE_PATH}/calls?start=2026-12-22&end=2026-12-28&voice=studio`]: calls,
    });
    expect(await screen.findByText("On Studio, voice costs 18.2% more than usual")).toBeTruthy();
    expect(screen.getByText(/The price is the same: agents spoke more in each minute/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See those calls" }));
    const link = await screen.findByRole("link", { name: "Rytu" });
    expect(link.getAttribute("href")).toBe(withMonth("/admin/tenants/t1/spend", "2026-12"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("link", { name: "Rytu" })).toBeNull();
  });

  it("is not there when nothing rose, and the setting is a press away", async () => {
    await show(costPerMinute({ rise: null }));
    const setting = await screen.findByRole("link", { name: /Warn me when it rises/ });
    expect(setting.getAttribute("href")).toContain("setting=call_cost_rise_pct");
    expect(setting.textContent).toContain("By 10%");
    expect(screen.queryByText(/more than usual/)).toBeNull();
  });
});

describe("before there is anything to show", () => {
  it("says when the first figures come, and does not say ₹0", async () => {
    const empty = months().map((each) => ({ ...each, all: NONE, clear: NONE, studio: NONE }));
    await show(costPerMinute({ periods: empty, rise: null, computed_at: null }));
    expect(await screen.findByText("The first figures are added up within the hour.")).toBeTruthy();
    cleanup();
    await show(costPerMinute({ periods: empty, rise: null }));
    expect(await screen.findByText(/^No calls yet\./)).toBeTruthy();
  });

  it("says a failed read plainly", async () => {
    await show(() => new Response("{}", { status: 500 }));
    expect(await screen.findByText(/The costs did not load/)).toBeTruthy();
  });
});
