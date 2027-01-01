import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";
import { STEPS_MODE } from "@/lib/businessProfileMode";
import { OPEN_SETTINGS } from "@/lib/openAgentSettings";
import { EXISTING_SECTION } from "@/lib/phoneNumbersSection";

/**
 * Bookmarks, emails already sent and the server's own links name addresses that moved.
 * `next.config.ts` alone answers them, so a row lost there is a page not found.
 */

const pageOf = (address: string) =>
  join(process.cwd(), "src/app", address.split(/[?#]/)[0]!.replace(/:(\w+)/g, "[$1]"), "page.tsx");

async function movedUnder(root: string) {
  const moved = ((await nextConfig.redirects?.()) ?? []).filter((r) => r.source.startsWith(`${root}/`));
  // The page an address moved to is there, and none is left where nobody can reach it.
  for (const { source, destination } of moved) {
    expect(existsSync(pageOf(destination)), destination).toBe(true);
    expect(existsSync(pageOf(source)), source).toBe(false);
  }
  expect(moved.every((r) => "permanent" in r && r.permanent === false)).toBe(true);
  return Object.fromEntries(moved.map((r) => [r.source.slice(root.length), r.destination.slice(root.length)]));
}

describe("addresses that moved", () => {
  it("send a client to the screen that answers now", async () => {
    expect(await movedUnder("/c/:slug")).toEqual({
      "/credits": "/billing?tab=credits",
      "/usage": "/billing?tab=usage",
      "/spend": "/billing?tab=usage",
      "/invoice": "/billing?tab=statements",
      "/verification": "/verify-business",
      "/settings/models": "/settings",
      "/settings/phone-numbers": `/phone-number?section=${EXISTING_SECTION}`,
      "/setup/existing-number": "/phone-number/existing-number",
      "/setup": `/settings/business?mode=${STEPS_MODE}`,
      "/settings/call-handling": `/agents?${OPEN_SETTINGS.param}=${OPEN_SETTINGS.callHandling}`,
      "/agents/:agentId/script": "/agents/:agentId?section=overview",
      "/agents/:agentId/test": "/agents/:agentId?section=training",
    });
  });

  it("send an operator to the part of the page that answers now", async () => {
    expect(await movedUnder("/admin")).toEqual({
      "/ops/call-lines": "/ops/how-agents-speak#lines",
      "/ops/call-words": "/ops/how-agents-speak#listening",
      "/ops/spoken-style": "/ops/how-agents-speak#words",
      "/ops/engine": "/ops/call-loop",
      "/ops/engine/:engine": "/ops/call-loop",
    });
  });
});
