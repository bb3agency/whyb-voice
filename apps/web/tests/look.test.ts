import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lookFor, lookIn, type LookRoute } from "@/lib/look";

/** Which routes wear the WHYB look, and that its stylesheet can reach no other (D-1129). */

const EVERYTHING: LookRoute[] = [{ path: "/c/*" }, { path: "/admin" }];
const ID = "0190a1b2-c3d4-7e5f-8a9b-100000000001";

describe("the WHYB look", () => {
  it.each([
    "/c/acme/campaigns",
    "/c/acme/campaigns/new",
    `/c/acme/campaigns/${ID}`,
    `/c/acme/campaigns/${ID}/edit`,
    "/c/campaigns/campaigns",
    `/admin/tenants/${ID}/campaigns`,
  ])("reaches every campaign screen, the client's and ours (D-1199): %s", (path) => {
    expect(lookFor(path)).toBe("whyb");
  });

  it("reads segments, never a part of a word", () => {
    expect(lookIn(EVERYTHING, "/c/campaigns")).toBe("whyb");
    expect(lookIn([{ path: "/jobs" }], "/jobs/campaigns")).toBe("whyb");
    expect(lookIn([{ path: "/c/*/calls" }], "/c/acme/calls-old")).toBeUndefined();
  });

  it("covers the pages under a route, or the one page when it says exact", () => {
    expect(lookIn([{ path: "/c/*/calls" }], `/c/acme/calls/${ID}`)).toBe("whyb");
    expect(lookIn([{ path: "/c/*", exact: true }], "/c/acme")).toBe("whyb");
    expect(lookIn([{ path: "/c/*", exact: true }], "/c/acme/calls")).toBeUndefined();
    expect(lookIn(EVERYTHING, null)).toBeUndefined();
  });
});

const SRC = join(process.cwd(), "src");
const LOOK = readFileSync(join(SRC, "app", "look.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("look.css", () => {
  it("scopes every rule to a marked page", () => {
    const loose: string[] = [];
    // Looked behind, not consumed: the first rule inside an at-rule is read like any other.
    for (const [, prelude] of LOOK.matchAll(/(?<=^|[{};])\s*([^{};]+)\{/g)) {
      if (/^@(utility chip|media |layer base)/.test(prelude.trim())) continue;
      // Split on the commas between selectors, not the ones inside :not(...).
      for (const selector of prelude.split(/,(?![^(]*\))/)) {
        if (!selector.trim().startsWith(':root[data-look="whyb"]')) loose.push(selector.trim());
      }
    }
    expect(LOOK).toContain(':root[data-look="whyb"]');
    expect(loose).toEqual([]);
  });

  it("is worn by every page there is, so the document says it once", () => {
    const APP = join(SRC, "app");
    const pages: string[] = [];
    const walk = (dir: string, path: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name), /^\(.*\)$/.test(entry.name) ? path : `${path}/${entry.name}`);
        else if (entry.name === "page.tsx" && !/^import \{ (permanentR|r)edirect \}/m.test(readFileSync(join(dir, entry.name), "utf8"))) pages.push(path || "/");
      }
    };
    walk(APP, "");
    expect(pages.length).toBeGreaterThan(100);
    // The kit's own page answers 404 outside development, and a page not found wears it too.
    expect(pages.filter((path) => lookFor(path) !== "whyb" && path !== "/look-kit")).toEqual([]);
  });

  it("is never found by asking the document, its body or <main> what they hold", () => {
    // Such a rule has the browser restyle the whole page whenever anything in it comes or goes: `DocumentMark`
    // and `usePageMark` write it down instead. Only paper asks, once.
    const deep = /(?<![\w-])(?::root|html|body|main)[^\s,{>]*:has\(/;
    const asking: string[] = [];
    const read = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) read(full);
        else if (/\.(css|tsx?)$/.test(entry.name)) {
          const code = readFileSync(full, "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/@media print \{[\s\S]*?\n\}/g, "");
          for (const line of code.split("\n")) if (deep.test(line) && !/print:/.test(line)) asking.push(`${entry.name}: ${line.trim().slice(0, 120)}`);
        }
      }
    };
    read(SRC);
    expect(asking).toEqual([]);
  });

  it("has the document as the one writer of the marker", () => {
    const writers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx$/.test(entry.name) && /data-look=[{"]/.test(readFileSync(full, "utf8"))) writers.push(entry.name);
      }
    };
    walk(SRC);
    expect(writers.sort()).toEqual(["global-error.tsx", "layout.tsx"]);
  });
});
