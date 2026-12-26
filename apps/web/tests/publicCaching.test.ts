import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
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

  it("leaves a share picture's own answer alone, and keeps the site's for a day", async () => {
    // `app/share` sends its own; a rule here is laid over it, and drew each one again for every reader.
    expect(await cacheControl("whybvoice.com", "/share/guides/is-ai-calling-legal-in-india")).toBeUndefined();
    expect(await cacheControl("whybvoice.com", "/opengraph-image")).toBe("public, max-age=86400");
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

describe("what a search engine is told to leave out", () => {
  // Next's own matcher: the rule is written with named parts, which a plain RegExp cannot read.
  const listed = async (path: string) => {
    const rules = ((await nextConfig.headers?.()) ?? []) as Rule[];
    return !rules.some(
      (rule) => rule.headers.some((header) => header.key === "X-Robots-Tag") && pathToRegexp(rule.source).test(path),
    );
  };

  it.each(["/c", "/c/a-business/calls", "/admin", "/admin/ops", "/auth/sign-in", "/oauth/callback/google", "/invite"])(
    "%s",
    async (path) => expect(await listed(path)).toBe(false),
  );

  it.each(["/", "/pricing", "/compare/ivr", "/signup", "/legal/cookies", "/industries/clinics"])("and not %s", async (path) =>
    expect(await listed(path)).toBe(true),
  );
});
