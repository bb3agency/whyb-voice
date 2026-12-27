import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import { PlatformActivityPanel, actWords } from "@/app/admin/ops/PlatformActivityPanel";
import { FoldGroup, openFold } from "@/app/c/[slug]/campaigns/FoldSection";
import { PLATFORM_ACTIVITY_PAGE_SIZE, type PlatformActivityEntry } from "@/lib/api/platformActivity";

import { problem, renderAdminPage, type Routes } from "./harness";

const path = (offset: number) => `/v1/ops/activity?limit=${PLATFORM_ACTIVITY_PAGE_SIZE}&offset=${offset}`;

function act(over: Partial<PlatformActivityEntry> = {}): PlatformActivityEntry {
  return {
    id: "0192f0aa-1111-7000-8000-000000000001",
    at: "2026-12-26T05:30:00Z",
    action: "platform.config_set",
    object_type: "platform_settings",
    object_id: "call_nudge_count",
    object_label: "Times to ask a quiet caller",
    actor_label: "Asha",
    reason: null,
    ...over,
  };
}

const panel = (routes: Routes, allowed = true) =>
  renderAdminPage(
    <FoldGroup rows>
      <PlatformActivityPanel access={{ allowed, reason: null }} />
    </FoldGroup>,
    {
      [ADMIN_ME_PATH]: { user_id: "op", role: "superadmin", permissions: ["ops:manage"] },
      ...routes,
    },
  );

describe("what admins did to the platform", () => {
  it("says who acted last, then what each did and to what", async () => {
    panel({
      [path(0)]: {
        entries: [act({ reason: "Callers hung up before we asked" }), act({ id: "0192f0aa-1111-7000-8000-000000000002", action: "platform.secret_set", object_label: null, object_type: "platform_secrets", actor_label: null }), act({ id: "0192f0aa-1111-7000-8000-000000000003", action: "auth.login_failed", object_label: "Ravi", object_type: "auth_subject", actor_label: null })],
        total: 3,
        limit: PLATFORM_ACTIVITY_PAGE_SIZE,
        offset: 0,
      },
    });
    expect(await screen.findByText(/^Last: Asha/)).toBeTruthy();
    openFold("admin-activity");
    const list = await screen.findByRole("list", { name: "What admins did" });
    expect(list.textContent).toContain("Config set: Times to ask a quiet caller");
    expect(list.textContent).toContain("“Callers hung up before we asked”");
    expect(list.textContent).toContain("Secret set: Platform secrets");
    expect(list.textContent).toContain("An admin no longer here");
    // Whoever failed to sign in as Ravi is not an admin who left.
    expect(list.textContent).toContain("Login failed: RaviNot known who");
  });

  it("goes on to the older ones", async () => {
    const page = (offset: number, label: string) => ({
      entries: [act({ id: `0192f0aa-1111-7000-8000-0000000000${offset + 10}`, object_label: label })],
      total: PLATFORM_ACTIVITY_PAGE_SIZE + 1,
      limit: PLATFORM_ACTIVITY_PAGE_SIZE,
      offset,
    });
    panel({ [path(0)]: page(0, "The newest"), [path(PLATFORM_ACTIVITY_PAGE_SIZE)]: page(PLATFORM_ACTIVITY_PAGE_SIZE, "An older one") });
    await screen.findByText(/^Last: Asha/);
    openFold("admin-activity");
    fireEvent.click(await screen.findByRole("button", { name: /Older/ }));
    expect(await screen.findByText(/An older one/)).toBeTruthy();
  });

  it("does not read a failed answer as nothing done", async () => {
    panel({ [path(0)]: problem(503, { title: "Service unavailable" }) });
    expect((await screen.findAllByText(/did not load/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Nothing yet")).toBeNull();
  });

  it("asks nothing for somebody who may not read it", () => {
    const { container } = panel({}, false);
    expect(container.textContent).not.toContain("What admins did");
  });

  it("names an act without where it happened", () => {
    expect(actWords("admin.operator_created")).toBe("Operator created");
    expect(actWords("auth.login_succeeded")).toBe("Login succeeded");
  });
});
