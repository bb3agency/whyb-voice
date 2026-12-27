import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import { OperatorsWay } from "@/components/admin/operatorsWay";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";

import { renderAdminPage } from "./harness";

const REFUSED = new ApiProblem(503, {
  kind: "engine",
  title: "The voice platform could not complete this operation.",
  remediation: "Wait a minute. If it keeps happening, contact us.",
});

function me(permissions: string[]) {
  return { [ADMIN_ME_PATH]: { user_id: "op", role: "operator", permissions } };
}

describe("a refusal in the operator's console", () => {
  it("sends the person who runs WHYB Voice to Alerts, not to our own mailbox", async () => {
    const { container } = renderAdminPage(<OperatorsWay><ProblemNotice error={REFUSED} /></OperatorsWay>, me(["ops:manage"]));
    const link = await screen.findByRole("link", { name: "open Alerts" });
    expect(link.getAttribute("href")).toBe("/admin/ops/alerts");
    expect(container.textContent).not.toContain("contact us");
  });

  it("tells an admin who may not open Alerts who may", async () => {
    const { container } = renderAdminPage(<OperatorsWay><ProblemNotice error={REFUSED} /></OperatorsWay>, me([]));
    expect(await screen.findByText(/If it keeps happening, tell a super admin\./)).toBeTruthy();
    expect(container.querySelector("a")).toBeNull();
  });

  it("still gives a client our mailbox", () => {
    renderAdminPage(<ProblemNotice error={REFUSED} />, me([]));
    expect(screen.getByRole("link", { name: "contact us" }).getAttribute("href")).toMatch(/^mailto:/);
  });
});
