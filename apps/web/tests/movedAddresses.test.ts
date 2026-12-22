import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";
import { STEPS_MODE } from "@/lib/businessProfileMode";
import { EXISTING_SECTION } from "@/lib/phoneNumbersSection";

describe("client addresses that moved", () => {
  it("are answered with a redirect before any page is drawn, to the place their own file names", async () => {
    const moved = (await nextConfig.redirects?.()) ?? [];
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
    });
    expect(moved.every((r) => "permanent" in r && r.permanent === false)).toBe(true);
    for (const from of Object.keys(to)) {
      const page = join(process.cwd(), "src/app/c/[slug]", from, "page.tsx");
      expect(existsSync(page)).toBe(true);
      expect(readFileSync(page, "utf8")).toMatch(/redirectWithin|redirectToBillingTab/);
    }
  });
});
