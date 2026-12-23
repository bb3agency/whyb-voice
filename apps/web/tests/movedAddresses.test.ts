import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";
import { STEPS_MODE } from "@/lib/businessProfileMode";
import { OPEN_SETTINGS } from "@/lib/openAgentSettings";
import { EXISTING_SECTION } from "@/lib/phoneNumbersSection";

describe("client addresses that moved", () => {
  it("are answered with a redirect before any page is drawn, to the place their own file names", async () => {
    const moved = ((await nextConfig.redirects?.()) ?? []).filter((r) => r.source.startsWith("/c/"));
    const to = Object.fromEntries(moved.map((r) => [r.source.replace("/c/:slug/", ""), r.destination.replace("/c/:slug", "")]));
    expect(to).toEqual({
      credits: "/billing?tab=credits",
      usage: "/billing?tab=usage",
      spend: "/billing?tab=usage",
      invoice: "/billing?tab=statements",
      verification: "/verify-business",
      "settings/phone-numbers": `/phone-number?section=${EXISTING_SECTION}`,
      "setup/existing-number": "/phone-number/existing-number",
      setup: `/settings/business?mode=${STEPS_MODE}`,
      "settings/call-handling": `/agents?${OPEN_SETTINGS.param}=${OPEN_SETTINGS.callHandling}`,
      "agents/:agentId/script": "/agents/:agentId?section=overview",
      "agents/:agentId/test": "/agents/:agentId?section=training",
    });
    expect(moved.every((r) => "permanent" in r && r.permanent === false)).toBe(true);
    for (const from of Object.keys(to)) {
      const page = join(process.cwd(), "src/app/c/[slug]", from.replace(":agentId", "[agentId]"), "page.tsx");
      expect(existsSync(page)).toBe(true);
      expect(readFileSync(page, "utf8")).toMatch(/redirectWithin|redirectToBillingTab|redirectToAgentTab|permanentRedirect/);
    }
  });

  it("does the same for the operator pages that became one", async () => {
    const moved = ((await nextConfig.redirects?.()) ?? []).filter((r) => r.source.startsWith("/admin/"));
    expect(moved.length).toBeGreaterThan(0);
    for (const { source, destination } of moved) {
      expect(readFileSync(join(process.cwd(), "src/app", source, "page.tsx"), "utf8")).toContain(`redirect("${destination}")`);
    }
  });
});
