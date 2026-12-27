import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import { OutboxReplayPanel } from "@/app/admin/ops/OutboxReplayPanel";
import { FoldGroup } from "@/app/c/[slug]/campaigns/FoldSection";

import { renderAdminPage } from "./harness";

describe("Operations for an admin who may not see its queue", () => {
  it("says it is not shown to them, not that a read failed", async () => {
    const { container } = renderAdminPage(
      <FoldGroup rows>
        <OutboxReplayPanel access={{ allowed: false, reason: "Ask a super admin." }} queue={{ status: "unreadable" }} />
      </FoldGroup>,
      { [ADMIN_ME_PATH]: { user_id: "op", role: "operator", permissions: [] } },
    );
    expect(await screen.findByText("Not shown to your account")).toBeTruthy();
    expect(container.textContent).not.toContain("did not load");
    expect(container.textContent).not.toContain("Did not load");
    expect(container.textContent).not.toContain("We do not know how many");
  });
});
