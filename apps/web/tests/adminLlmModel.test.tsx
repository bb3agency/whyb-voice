import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import LlmModelPage from "@/app/admin/tenants/[tenantId]/llm-model/page";
import type { TenantSummary } from "@/lib/api/admin";
import { adminLlmDefaultsPath, type ClientLlmModels } from "@/lib/api/llmDefaults";

import { renderAdminRoute, routeParams } from "./adminRoute";
import { agentRow } from "./fixtures/sharedReads";
import { problem, type Routes } from "./harness";

/** Which language model one client's agents run: read by an operator, chosen by nobody (D-1411). */

const TENANT = "0192f0aa-9999-7000-8000-0000000000b1";
const DEFAULTS_PATH = adminLlmDefaultsPath(TENANT);

const CLIENT: TenantSummary = {
  id: TENANT,
  name: "Sri Traders",
  slug: "sri-traders",
  status: "active",
  plan_tier: "prepaid",
  vertical_template: "clinic",
  live_agents: 2,
  calls_7d: 0,
  leads: 0,
  last_call_at: null,
  holds: [],
  capped: false,
};

const OPERATOR: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-9999-7000-8000-0000000000b2",
  role: "operator",
  permissions: ["org:read", "admin:tenants"],
};

const MODELS: ClientLlmModels = {
  effective_default: "gemini-3.1-flash-lite",
  agents: [
    { agent_id: "agent-1", llm_model_effective: "gemini-3.1-flash-lite" },
    { agent_id: "agent-2", llm_model_effective: "gemini-3.5-flash-lite" },
  ],
};

function render(routes: Partial<Routes> = {}) {
  return renderAdminRoute(<LlmModelPage params={routeParams({ tenantId: TENANT })} />, {
    [`/v1/admin/tenants/${TENANT}`]: CLIENT,
    [ADMIN_ME_PATH]: OPERATOR,
    [DEFAULTS_PATH]: MODELS,
    "/v1/agents": [agentRow({ id: "agent-1", name: "Reception" }), agentRow({ id: "agent-2", name: "Overflow" })],
    ...routes,
  });
}

describe("the per-client language-model screen", () => {
  it("says where the model is set, and what each agent runs", async () => {
    const { container } = await render();

    await screen.findByText("gemini-3.5-flash-lite");
    expect(screen.getByRole("link", { name: "Open Call loop" }).getAttribute("href")).toBe("/admin/ops/call-loop?step=language_model");
    expect(screen.getByText("gemini-3.5-flash-lite").parentElement?.textContent).toContain("Overflow");
    expect(container.textContent).toContain("No extra charge.");
  });

  it("offers nothing to choose and prints no price", async () => {
    const { container } = await render();

    await screen.findByText("Reception");
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Save|Clear/ })).toBeNull();
    expect(container.textContent).not.toContain("₹");
  });

  it("names no model over a read that failed", async () => {
    const { container } = await render({
      [DEFAULTS_PATH]: problem(503, { title: "Upstream unavailable", detail: "We could not read this.", retryable: true }),
    });

    await screen.findByText("What each agent runs did not load.");
    expect(container.textContent).not.toMatch(/gemini/);
  });

  it("reads with the admin session, never through impersonation", async () => {
    const { calls } = await render();
    await screen.findByText("Reception");

    const read = calls.find((call) => call.path === DEFAULTS_PATH);
    expect(read, "the screen must read the models").toBeTruthy();
    expect(read!.headers["X-Impersonate-Org"]).toBeUndefined();
    expect(read!.headers["X-Org-Slug"]).toBeUndefined();
  });
});
