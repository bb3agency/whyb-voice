import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import PipQualityPage from "@/app/admin/ops/pip-quality/page";
import { pipQualityUrl, toolLabel } from "@/lib/api/pipQuality";

import { todayIST } from "@/components/arc/ist-dates";
import { pipQualityReport } from "./fixtures/pipQuality";
import { problem, renderAdminPage, type Routes } from "./harness";

const OPERATOR: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-00000000ad09",
  role: "superadmin",
  permissions: ["org:read", "ops:manage"],
};

function routes(over: Routes = {}): Routes {
  return {
    [ADMIN_ME_PATH]: OPERATOR,
    [pipQualityUrl("client", 7, todayIST())]: pipQualityReport(),
    [pipQualityUrl("admin", 7, todayIST())]: pipQualityReport({ realm: "admin", by_area: [], by_tool: [] }),
    [pipQualityUrl("client", 30, todayIST())]: pipQualityReport({ window_days: 30 }),
    ...over,
  };
}

/** The tables stand in folded rows. */
async function openRow(title: string) {
  const head = await screen.findByRole("button", { name: title });
  if (head.getAttribute("aria-expanded") === "false") fireEvent.click(head);
  return head.closest("section") as HTMLElement;
}

describe("Pip quality (D-937)", () => {
  it("says what each folded row holds, and opens it", async () => {
    renderAdminPage(<PipQualityPage />, routes());
    const review = await openRow("Answers to review");
    expect(review.textContent).toContain("It missed the booking");
    expect((await openRow("By area")).textContent).toContain("Leads is rated low1 low");
    expect(screen.getByText(/6 of 10 answers did the job/)).toBeTruthy();
    expect((await openRow("By tool")).textContent).toContain("1 tool");
    expect(screen.getByRole("table", { name: "Pip's scores by tool" })).toBeTruthy();
    expect((await openRow("Why people rated it down")).textContent).toContain("1 reason");
    const limits = await openRow("Limits and backups");
    expect(limits.textContent).toContain("2 hit the daily limit, 1 on backup");
    expect(within(limits).getByText("Proposals accepted")).toBeTruthy();
  });

  it("shows the server's scores by area with the low ones flagged", async () => {
    const { container } = renderAdminPage(<PipQualityPage />, routes());

    await openRow("By area");
    const areas = screen.getByRole("table", { name: "Pip's scores by area" });
    const leads = within(areas)
      .getAllByRole("row")
      .find((row) => (row.textContent ?? "").includes("Leads"));
    expect(leads?.textContent).toContain("Rated down");
    expect(leads?.textContent).toContain("1 up4 down");
    expect(container.textContent).toContain("60%");
    expect(container.textContent).toContain("0.6 s");
    expect(container.textContent).toContain("Daily limit");
    expect(container.textContent).toContain("Didn't do it: 3");
  });

  it("links each low score to example answers, ids only", async () => {
    const { container } = renderAdminPage(<PipQualityPage />, routes());

    await openRow("Answers to review");
    expect(container.textContent).toContain("0192f0aa-2222-7000-8000-0000000000b1");
    expect(container.textContent).toContain("it missed the booking");
    expect(screen.getByRole("link", { name: "Open the client" }).getAttribute("href")).toBe(
      "/admin/tenants/0192f0aa-3333-7000-8000-0000000000c1",
    );
    expect(screen.getByRole("button", { name: "Copy the answer's id" })).toBeTruthy();
    expect(container.textContent).toContain("Of 10 answers: 9 Google");
    expect(container.textContent).toContain("1 low");
  });

  it("counts an answer once that is low both by area and by tool", async () => {
    const report = pipQualityReport();
    const area = report.by_area.find((row) => row.figures.low.length > 0)!;
    renderAdminPage(
      <PipQualityPage />,
      routes({
        [pipQualityUrl("client", 7, todayIST())]: pipQualityReport({
          by_tool: [{ tool: "lead_set_status", area: area.area, is_action: true, figures: area.figures }],
        }),
      }),
    );
    const review = await openRow("Answers to review");
    expect(within(review).getAllByRole("button", { name: "Copy the answer's id" })).toHaveLength(2);
    expect(review.textContent).toMatch(/It missed the booking1(?!\d)/);
  });

  it("switches between the client Pip and the admin Pip, and between dates", async () => {
    const { calls } = renderAdminPage(<PipQualityPage />, routes());
    await screen.findByRole("button", { name: "By area" });

    fireEvent.click(screen.getByRole("radio", { name: "Admin Pip" }));
    await waitFor(() =>
      expect(calls.some((call) => call.path === pipQualityUrl("admin", 7, todayIST()))).toBe(true),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Client Pip" }));
    fireEvent.click(screen.getByRole("button", { name: /^Dates/ }));
    fireEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
    await waitFor(() =>
      expect(calls.some((call) => call.path === pipQualityUrl("client", 30, todayIST()))).toBe(true),
    );
  });

  it("names a tool in words, with its code beside it", () => {
    expect(toolLabel("lead_set_status")).toBe("Set lead status");
    expect(toolLabel("calls_place_bulk")).toBe("Place calls in bulk");
    expect(toolLabel("dnc_add")).toBe("Add DNC");
    expect(toolLabel("needs_attention")).toBe("Needs attention");
  });

  it("says a refusal once, with no retry that could never work", async () => {
    renderAdminPage(
      <PipQualityPage />,
      routes({
        [pipQualityUrl("client", 7, todayIST())]: problem(403, {
          type: "urn:whyb:error/permission_denied",
          kind: "permission",
          title: "Not allowed",
          detail: "Your admin account cannot see this.",
        }),
      }),
    );
    await screen.findByText(/cannot see this/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says so when there were no questions", async () => {
    renderAdminPage(
      <PipQualityPage />,
      routes({
        [pipQualityUrl("client", 7, todayIST())]: pipQualityReport({
          questions: 0,
          by_area: [],
          by_tool: [],
          refusals: [],
        }),
      }),
    );
    await screen.findByText("No questions in this window.");
  });
});
