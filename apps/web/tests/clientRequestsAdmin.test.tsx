import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ClientRequestsScreen } from "@/app/admin/client-requests/ClientRequestsScreen";
import type { OpenClientRequest } from "@/lib/api/clientRequests";

import { problem, renderAdminPage } from "./harness";

/** What clients asked us for: one list, each answered with a yes or a no (D-1225). */

const ME = { id: "a1", email: "ops@example.com", role: "superadmin", permissions: ["org:read", "admin:tenants", "ops:manage"], realm: "admin" };

function request(over: Partial<OpenClientRequest> = {}): OpenClientRequest {
  return {
    id: "r1",
    tenant_id: "t1",
    name: "Kaveri Foods",
    kind: "older_credit_history",
    title: "Older credit history",
    subject: null,
    note: null,
    asked_by: "Lakshmi",
    created_at: "2026-12-26T06:30:00Z",
    how: "opens",
    then: "They can open every entry in Billing, not only the latest 50.",
    admin_href: null,
    answer_required: false,
    ...over,
  };
}

const base = (rows: OpenClientRequest[]) => ({
  "/v1/admin/me": ME,
  "/v1/admin/client-requests": rows,
  "/v1/admin/call-line-requests": [],
});
const press = (name: string | RegExp) => act(async () => void fireEvent.click(await screen.findByRole("button", { name })));

describe("Client requests", () => {
  it("approves in two presses, saying what a yes does", async () => {
    const { calls } = renderAdminPage(<ClientRequestsScreen />, {
      ...base([request()]),
      "POST /v1/admin/organizations/t1/client-requests/r1/approve": { id: "r1", status: "done" },
    });
    await press("Approve Kaveri Foods: Older credit history");
    const box = await screen.findByRole("dialog", { name: "Say yes to Kaveri Foods?" });
    expect(box.textContent).toContain("They can open every entry in Billing");
    expect(within(box).queryByRole("textbox")).toBeNull();
    await act(async () => void fireEvent.click(within(box).getByRole("button", { name: "Approve" })));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/approve"))).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says which service each row's buttons answer, when a client waits on two", async () => {
    renderAdminPage(<ClientRequestsScreen />, base([
      request({ id: "r1", kind: "connect_service", title: "A service to connect", subject: "Zoho CRM", how: "work" }),
      request({ id: "r2", kind: "connect_service", title: "A service to connect", subject: "HubSpot", how: "work" }),
    ]));
    expect(await screen.findByRole("button", { name: "Decline Kaveri Foods: A service to connect: Zoho CRM" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done Kaveri Foods: A service to connect: HubSpot" })).toBeTruthy();
  });

  it("asks why before a no, and sends the reason", async () => {
    const { calls } = renderAdminPage(<ClientRequestsScreen />, {
      ...base([request()]),
      "POST /v1/admin/organizations/t1/client-requests/r1/decline": { id: "r1", status: "declined" },
    });
    await press(/^Decline Kaveri Foods/);
    const box = await screen.findByRole("dialog", { name: "Say no to Kaveri Foods?" });
    await act(async () => void fireEvent.click(within(box).getByRole("button", { name: "Decline" })));
    expect(within(box).getByText("Write one short sentence.")).toBeTruthy();
    fireEvent.change(within(box).getByRole("textbox", { name: /Why not/ }), { target: { value: "Ask in January" } });
    // The button lets go of its last press on the next tick.
    await act(async () => void (await new Promise((next) => setTimeout(next, 10))));
    await act(async () => void fireEvent.click(within(box).getByRole("button", { name: "Decline" })));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/decline"))).toBe(true));
    expect(JSON.parse(calls.find((c) => c.path.endsWith("/decline"))?.body ?? "{}")).toEqual({ reason: "Ask in January" });
  });

  it("opens the client's page for work a person does, and marks it done", async () => {
    renderAdminPage(<ClientRequestsScreen />, base([
      request({ kind: "phone_number", title: "A phone number", note: "Guntur", how: "work", then: "Add the number to their account, then mark this done.", admin_href: "/admin/tenants/t1/numbers" }),
    ]));
    const open = await screen.findByRole("link", { name: "Open Kaveri Foods: A phone number" });
    expect(open.getAttribute("href")).toBe("/admin/tenants/t1/numbers");
    expect(screen.getByText("“Guntur”")).toBeTruthy();
    await press("Done Kaveri Foods: A phone number");
    expect(await screen.findByRole("textbox", { name: /Anything to tell them/ })).toBeTruthy();
  });

  it("wants what was checked where the approval is ours to defend", async () => {
    const { calls } = renderAdminPage(<ClientRequestsScreen />, base([request({ kind: "not_finance", title: "Calling out: not a finance business", how: "applies", answer_required: true })]));
    await press(/^Approve Kaveri Foods/);
    const box = await screen.findByRole("dialog");
    await act(async () => void fireEvent.click(within(box).getByRole("button", { name: "Approve" })));
    expect(within(box).getByText("Write one short sentence.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/approve"))).toBe(false);
  });

  it("keeps requests for more calls at once in the same list", async () => {
    renderAdminPage(<ClientRequestsScreen />, {
      ...base([request()]),
      "/v1/admin/call-line-requests": [{ tenant_id: "t2", name: "Sunrise Clinic", lines_at_request: 2, wanted_lines: 5, created_at: "2026-12-25T06:30:00Z" }],
    });
    const list = await screen.findByRole("list", { name: "What clients asked us for" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("5 calls at once (has 2)");
    expect(screen.getByRole("link", { name: "Answer Sunrise Clinic: more calls at once" })).toBeTruthy();
  });

  it("says nobody waits only when both lists answered", async () => {
    const page = renderAdminPage(<ClientRequestsScreen />, base([]));
    expect(await screen.findByText("Nobody is waiting for an answer.")).toBeTruthy();
    page.unmount();
    renderAdminPage(<ClientRequestsScreen />, {
      ...base([]),
      "/v1/admin/client-requests": problem(400, { kind: "business_rule", type: "urn:whyb:x", title: "No", detail: "No", retryable: false }),
    });
    expect(await screen.findByText("What clients asked for did not load.")).toBeTruthy();
    expect(screen.queryByText("Nobody is waiting for an answer.")).toBeNull();
  });
});
