import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { focusManager } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import { AdminCommandPalette } from "@/app/admin/AdminCommandPalette";
import CallingNumbersPage from "@/app/admin/calling-numbers/page";
import NewNumbersPage from "@/app/admin/new-numbers/page";
import AdminClientsPage from "@/app/admin/page";
import ClosurePage from "@/app/admin/tenants/[tenantId]/closure/page";
import TenantLayout from "@/app/admin/tenants/[tenantId]/layout";
import LifecyclePage from "@/app/admin/tenants/[tenantId]/lifecycle/page";
import type { TenantSummary } from "@/lib/api/admin";
import { FILING_BOARD_PATH, markFiledPath, type FilingBoard } from "@/lib/api/callingNumberFilings";
import type { Closure } from "@/lib/api/closure";
import { tenantStatusPath } from "@/lib/api/commercials";
import { NEW_NUMBERS_PATH } from "@/lib/api/newNumbers";

import { renderAdminRoute, routeParams } from "./adminRoute";
import { NO_UNFINISHED } from "./businessProfileFixture";
import { journey } from "./fixtures/newNumbers";
import { noReply, problem, renderAdminPage, stillLoading } from "./harness";

/**
 * The record behind an operator's screen changes while they work on it: the answer to a press was
 * lost, a colleague did the same in another tab, or a re-read failed. A second press must mean what
 * the first one meant, and nothing typed may go.
 */
let pathname = "/admin";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const TENANT = "0192f0aa-7777-7000-8000-0000000000d1";
const TENANT_PATH = `/v1/admin/tenants/${TENANT}`;
const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-0000000000d2",
  role: "operator",
  permissions: ["org:read", "admin:tenants"],
};

function tenant(over: Partial<TenantSummary> = {}): TenantSummary {
  return {
    id: TENANT,
    name: "Sri Traders",
    slug: "sri-traders",
    status: "active",
    plan_tier: "prepaid",
    vertical_template: "clinic",
    live_agents: 1,
    calls_7d: 12,
    leads: 3,
    last_call_at: null,
    holds: [],
    capped: false,
    ...over,
  };
}

/** The window was left and is looked at again, so every read on it is asked again. */
async function comeBack(): Promise<void> {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((done) => setTimeout(done, 20));
  });
}

afterEach(() => {
  focusManager.setFocused(undefined);
  pathname = "/admin";
});

const DOWN = problem(503, { title: "Down", retryable: true });

describe("a client's page whose re-read failed", () => {
  function Typing() {
    const [typed, setTyped] = useState("");
    return <input aria-label="Why" value={typed} onChange={(event) => setTyped(event.target.value)} />;
  }

  it("keeps what is half typed and says the client did not refresh", async () => {
    let answer: unknown = tenant();
    await renderAdminRoute(
      <TenantLayout params={routeParams({ tenantId: TENANT })}>
        <Typing />
      </TenantLayout>,
      { [ADMIN_ME_PATH]: ME, [TENANT_PATH]: () => answer },
    );
    fireEvent.change(await screen.findByLabelText("Why"), { target: { value: "They asked us to" } });
    answer = DOWN;
    await comeBack();
    expect(await screen.findByText("This client did not refresh.")).toBeTruthy();
    expect((screen.getByLabelText("Why") as HTMLInputElement).value).toBe("They asked us to");
    answer = problem(404, { title: "Not found" });
    await comeBack();
    expect(await screen.findByText("Client not available")).toBeTruthy();
  });

  it("keeps the reason for closing it", async () => {
    const open = {
      tenant_id: TENANT, status: "active", closed_at: null, erase_after: null, reason: null, closed_by: null,
      erased_at: null, restorable: false, days_remaining: null, signups_blocked: false, forfeited_credit_inr: "0.00",
    } satisfies Closure;
    let answer: unknown = open;
    await renderAdminRoute(<ClosurePage params={routeParams({ tenantId: TENANT })} />, {
      [ADMIN_ME_PATH]: ME,
      [TENANT_PATH]: tenant(),
      [`${TENANT_PATH}/closure`]: () => answer,
    });
    const why = await screen.findByLabelText("Why this account is closing");
    await waitFor(() => expect(why.matches(":disabled")).toBe(false));
    fireEvent.change(why, { target: { value: "They shut the shop" } });
    answer = DOWN;
    await comeBack();
    expect(await screen.findByText("The closing record did not refresh.")).toBeTruthy();
    expect((screen.getByLabelText("Why this account is closing") as HTMLTextAreaElement).value).toBe("They shut the shop");
  });
});

describe("the operator's rights", () => {
  it("stay as last read when a re-read gets no answer, and go when it is a refusal", async () => {
    let answer: unknown = ME;
    await renderAdminRoute(<LifecyclePage params={routeParams({ tenantId: TENANT })} />, {
      [ADMIN_ME_PATH]: () => answer,
      [TENANT_PATH]: tenant(),
    });
    const why = await screen.findByLabelText("Why");
    await waitFor(() => expect(why.matches(":disabled")).toBe(false));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 6 * 60_000 });
    answer = DOWN;
    await comeBack();
    expect(screen.getByLabelText("Why").matches(":disabled")).toBe(false);
    answer = problem(403, { title: "Not allowed" });
    await comeBack();
    expect(screen.getByLabelText("Why").matches(":disabled")).toBe(true);
    vi.useRealTimers();
  });
});

describe("suspending an account whose answer was lost", () => {
  it("never leaves a Try again that would do the opposite", async () => {
    let status = "active";
    const { calls } = await renderAdminRoute(<LifecyclePage params={routeParams({ tenantId: TENANT })} />, {
      [ADMIN_ME_PATH]: ME,
      [TENANT_PATH]: () => tenant({ status }),
      [`POST ${tenantStatusPath(TENANT)}`]: () => {
        status = "suspended";
        return noReply();
      },
    });
    const why = await screen.findByLabelText("Why");
    await waitFor(() => expect(why.matches(":disabled")).toBe(false));
    fireEvent.change(why, { target: { value: "Unpaid for two months" } });
    fireEvent.click(screen.getByRole("button", { name: "Suspend" }));
    await screen.findByRole("alert");
    await comeBack();
    const back = await screen.findByRole("button", { name: "Reactivate" });
    expect(back.getAttribute("data-status")).toBe("idle");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });
});

describe("giving up an old number", () => {
  it("asks about the number that was pressed, whatever the list says since", async () => {
    const one = { id: "old-1", e164: "+918035001234", held_by: "Exotel", answers: true };
    const two = { id: "old-2", e164: "+918035009999", held_by: "Exotel", answers: true };
    let old = [one, two];
    const board = () => ({ clients: [journey("t1", "Sri Clinic", "release", { old_numbers: old })], total: 1 });
    const { calls } = renderAdminPage(<NewNumbersPage />, {
      "/v1/admin/me": { user_id: "a1", realm: "admin", role: "operator", impersonating: false, permissions: ["org:read", "admin:tenants"] },
      "/v1/admin/numbers/accounts": [{ engine: "pipecat", label: "our own call loop", in_use: true, buying_blocked: null, answering_blocked: null }],
      [NEW_NUMBERS_PATH]: board,
      [`${NEW_NUMBERS_PATH}?engine=pipecat`]: board,
      [`POST ${NEW_NUMBERS_PATH}/t1/numbers/old-1/release`]: noReply(),
    });
    const press = await screen.findByRole("button", { name: "Give up the old number: Sri Clinic" });
    await waitFor(() => expect(press.matches(":disabled")).toBe(false));
    fireEvent.click(press);
    const dialog = await screen.findByRole("dialog", { name: "Give up +91 80350 01234 for good?" });
    old = [two];
    await comeBack();
    expect(screen.getByRole("dialog", { name: "Give up +91 80350 01234 for good?" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Give it up" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.path.includes("old-1"))).toBe(true));
    expect(calls.some((call) => call.path.includes("old-2"))).toBe(false);
  });
});

describe("marking calling numbers filed", () => {
  it("leaves a number the client added meanwhile unticked", async () => {
    const id = "0192f0aa-7777-7000-8000-000000000001";
    let numbers = ["+919848022338"];
    const board = (): FilingBoard => ({
      enforced_from: "2026-11-17",
      alarm_from: "2026-11-10",
      alarm: true,
      clients: [{
        tenant_id: id, name: "Sri Traders", slug: "sri-traders", authorised_on: "2026-10-30",
        numbers: numbers.map((number) => ({ number, filed_on: null, filing_reference: null })), unfiled: numbers.length,
      }],
    });
    const { calls } = renderAdminPage(<CallingNumbersPage />, {
      "/v1/admin/me": { user_id: "a1", realm: "admin", role: "operator", impersonating: false, permissions: ["org:read", "admin:tenants"] },
      [FILING_BOARD_PATH]: board,
      [`POST ${markFiledPath(id)}`]: () => board().clients[0],
    });
    await screen.findByText("Sri Traders");
    await waitFor(() => expect(screen.getByLabelText("Reference").matches(":disabled")).toBe(false));
    fireEvent.change(screen.getByLabelText("Reference"), { target: { value: "ACK-9" } });
    numbers = [...numbers, "+914049001234"];
    await comeBack();
    expect((await screen.findByRole("checkbox", { name: /4900 1234|40490 01234/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Mark 1 filed" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}") as { numbers: string[] };
    expect(sent.numbers).toEqual(["+919848022338"]);
  });
});

describe("finding the right client", () => {
  const page = (rows: TenantSummary[]) => ({ rows, total: rows.length, limit: 25, offset: 0 });

  it("does not offer a client of the search before under the new words", async () => {
    renderAdminPage(<AdminCommandPalette />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/tenants": page([tenant()]),
      "/v1/admin/tenants?q=godavari&limit=8": stillLoading(),
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Find a client or page" })));
    await screen.findByRole("option", { name: /Sri Traders/ });
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "godavari" } });
      await new Promise((done) => setTimeout(done, 260));
    });
    expect(screen.queryByRole("option", { name: /Sri Traders/ })).toBeNull();
  });

  it("tells two clients with one name apart by their address, and keeps the list when a re-read fails", async () => {
    let answer: unknown = page([
      tenant(),
      tenant({ id: "0192f0aa-7777-7000-8000-0000000000d9", name: "sri  traders", slug: "sri-traders-2" }),
      tenant({ id: "0192f0aa-7777-7000-8000-0000000000d8", name: "Om Foods", slug: "om-foods" }),
    ]);
    renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      "/v1/admin/tenants": () => answer,
    });
    expect(await screen.findByText("/c/sri-traders")).toBeTruthy();
    expect(screen.getByText("/c/sri-traders-2")).toBeTruthy();
    expect(screen.queryByText("/c/om-foods")).toBeNull();
    answer = DOWN;
    await comeBack();
    expect(await screen.findByText("The client list did not refresh.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Om Foods" })).toBeTruthy();
  });
});
