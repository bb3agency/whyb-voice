import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ADMIN_ME_PATH } from "@/app/admin/access";

import { CallCapacityPanel } from "@/app/admin/ops/CallCapacityPanel";
import { FoldGroup, openFold } from "@/app/c/[slug]/campaigns/FoldSection";
import { CALL_CAPACITY_PATH } from "@/lib/api/callCapacity";

import { capacityFixture } from "./fixtures/callCapacity";
import { problem, renderAdminPage, type Routes } from "./harness";

const WAITS = "0192f0aa-1111-7000-8000-000000000001";

const panel = (answer: Routes[string], names = false) =>
  renderAdminPage(
    <FoldGroup rows>
      <CallCapacityPanel access={{ allowed: true, reason: null }} />
    </FoldGroup>,
    {
      [ADMIN_ME_PATH]: { user_id: "op", role: "superadmin", permissions: ["ops:manage", "admin:tenants"] },
      [CALL_CAPACITY_PATH]: answer,
      ...(names ? { "/v1/admin/tenants?limit=100": { rows: [{ id: WAITS, slug: "sri-clinic", name: "Sri Clinic" }], total: 1 } } : {}),
    },
  );

describe("the phone lines every client shares", () => {
  it("says while folded how many are in use", async () => {
    panel(capacityFixture());
    expect(await screen.findByText("5 of 10 in use")).toBeTruthy();
  });

  it("says while folded that a client cannot have what it is promised", async () => {
    panel(capacityFixture({ clients_short: 3 }));
    expect(await screen.findByText("Too few lines for 3 clients")).toBeTruthy();
  });

  it("names the clients that wait, and both limits once the phone company gave us fewer", async () => {
    const base = capacityFixture();
    const { container } = panel(
      capacityFixture({
        clients_waiting: 1,
        waiting: [{ tenant_id: WAITS, calls_on: 2, calls_waiting: 5, most: 10 }],
        carrier: { ...base.carrier!, working: 8, working_until: "2026-12-26T01:00:00Z", last_refused_at: "2026-12-26T00:45:00Z" },
      }),
      true,
    );
    expect(await screen.findByText("The phone company gives us fewer")).toBeTruthy();
    openFold("phone-lines");
    expect(await screen.findByText("2 of 10 on, 5 waiting")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Sri Clinic" })).toBeTruthy();
    expect(container.textContent).toContain("Set to 50, working to 8 until");
  });

  it("does not read a failed answer as free lines", async () => {
    panel(problem(503, { title: "Service unavailable" }));
    expect((await screen.findAllByText(/did not load/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/in use/)).toBeNull();
  });
});
