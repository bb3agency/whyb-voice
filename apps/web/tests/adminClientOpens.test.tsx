import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { isOldBoard, useTenant, useTenants, type TenantSummary } from "@/lib/api/admin";
import type { ClientHealthBoard } from "@/lib/api/clientHealth";

import { renderAdminPage, stillLoading } from "./harness";

const TENANT = "0192f0aa-7777-7000-8000-0000000000d1";
const ROW = { id: TENANT, name: "Sri Traders", slug: "sri-traders", status: "active", plan_tier: "prepaid", holds: [] } as unknown as TenantSummary;

const List = () => <p>{useTenants().data?.rows.length ?? "no"} listed</p>;
function Client() {
  const { data, isPlaceholderData } = useTenant(TENANT);
  return <p>{data ? `${data.name}${isPlaceholderData ? " (from the list)" : ""}` : "waiting"}</p>;
}

describe("opening a client from the list", () => {
  it("starts with the row just pressed, and still reads the client", async () => {
    const page = renderAdminPage(<List />, {
      "/v1/admin/tenants": { rows: [ROW], total: 1, limit: 25, offset: 0 },
      [`/v1/admin/tenants/${TENANT}`]: stillLoading(),
    });
    await screen.findByText("1 listed");
    render(<QueryClientProvider client={page.client}><Client /></QueryClientProvider>);
    expect(screen.getByText("Sri Traders (from the list)")).toBeTruthy();
    await waitFor(() => expect(page.calls.some((call) => call.path === `/v1/admin/tenants/${TENANT}`)).toBe(true));
  });

  it("waits for the client's own answer when no list named it", () => {
    renderAdminPage(<Client />, { [`/v1/admin/tenants/${TENANT}`]: stillLoading() });
    expect(screen.getByText("waiting")).toBeTruthy();
  });
});

describe("a health board from a quiet time", () => {
  const board = (minutes: number) =>
    ({ computed_at: new Date(Date.now() - minutes * 60_000).toISOString(), accounts: [] }) as ClientHealthBoard;

  it("is asked for again soon, and one the worker keeps up is not", () => {
    expect(isOldBoard(board(30))).toBe(true);
    expect(isOldBoard(board(2))).toBe(false);
    expect(isOldBoard(undefined)).toBe(false);
  });
});
