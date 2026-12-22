import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

/** A public page may be kept for the Back button; a console page may not be kept at all. */
type Rule = { source: string; has?: { type: string; value?: string }[]; headers: { key: string; value: string }[] };

async function cacheControl(host: string, path: string): Promise<string | undefined> {
  const rules = ((await nextConfig.headers?.()) ?? []) as Rule[];
  let value: string | undefined;
  for (const rule of rules) {
    const onHost = (rule.has ?? []).every((need) => new RegExp(`^${need.value}$`).test(host));
    if (onHost && new RegExp(`^${rule.source}$`).test(path)) {
      value = rule.headers.find((header) => header.key === "Cache-Control")?.value ?? value;
    }
  }
  return value;
}

describe("what a browser may keep", () => {
  it.each(["/", "/pricing", "/guides", "/industries/clinics", "/legal/privacy"])("%s is asked again, not refused", async (path) => {
    expect(await cacheControl("whybvoice.com", path)).toBe("private, no-cache");
  });

  it.each([
    ["app.whybvoice.com", "/c/a-business/calls"],
    ["admin.whybvoice.com", "/admin/tenants"],
    ["app.whybvoice.com", "/signup"],
    ["whybvoice.com", "/auth/sign-in"],
    ["whybvoice.com", "/version.json"],
    ["whybvoiceXcom", "/pricing"],
  ])("%s%s is never stored", async (host, path) => {
    expect(await cacheControl(host, path)).toContain("no-store");
  });
});
