import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, matchesGlob, relative, resolve, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * WHAT A STRANGER'S PHONE DOWNLOADS BEFORE A PUBLIC PAGE WORKS.
 *
 * Two things grow back one import at a time, and neither shows on a developer's screen:
 *
 * - `app/site.css` holds the classes of the files it names. A public page that starts to use a file
 *   it does not name is drawn without that file's classes.
 * - A shared file that needs a library brings it to every page that uses any part of the file. The
 *   motion, floating-panel and query libraries once reached the home page this way: 300 kB of
 *   script, compressed, for a page that needs half of it.
 */
const SRC = resolve(__dirname, "../src");
const APP = join(SRC, "app");

const read = new Map<string, string>();
function code(file: string): string {
  const known = read.get(file) ?? readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  read.set(file, known);
  return known;
}

/** What a file imports at run time: a path of ours, or a package's name. */
const found = new Map<string, string[]>();
function imports(file: string): string[] {
  const known = found.get(file) ?? readImports(file);
  found.set(file, known);
  return known;
}
function readImports(file: string): string[] {
  const out: string[] = [];
  const text = code(file);
  for (const [, clause, from] of text.matchAll(/^(?:import|export)\s+(?!type\b)([^;]*?)\s*from\s*"([^"]+)";/gm)) {
    const names = /^\{([\s\S]*)\}$/.exec(clause!.trim())?.[1];
    if (names?.split(",").every((name) => name.trim() === "" || name.trim().startsWith("type "))) continue;
    out.push(from!);
  }
  for (const [, from] of text.matchAll(/^import\s+"([^"]+)";/gm)) out.push(from!);
  return out.map((from) => {
    const base = from.startsWith("@/") ? join(SRC, from.slice(2)) : from.startsWith(".") ? resolve(dirname(file), from) : null;
    if (base === null) return from;
    const path = ["", ".tsx", ".ts", "/index.ts", "/index.tsx"].map((end) => base + end).find((at) => existsSync(at) && statSync(at).isFile());
    if (path === undefined) throw new Error(`${file} imports ${from}, which is not there`);
    return path;
  });
}

const ours = (file: string) => /\.tsx?$/.test(file) && file.startsWith(SRC);
const inBrowser = (file: string) => ours(file) && /^\s*"use client"/.test(code(file));

/** Everything reached from `entries`, and by whom it was reached first. */
function reached(entries: string[], stop: (file: string) => boolean = () => false): Map<string, string | null> {
  const by = new Map<string, string | null>(entries.map((entry) => [entry, null]));
  for (const file of by.keys()) {
    if (!ours(file) || stop(file)) continue;
    for (const next of imports(file)) if (!by.has(next)) by.set(next, file);
  }
  return by;
}

function road(by: Map<string, string | null>, to: string): string {
  const steps = [to];
  for (let at = by.get(to); at; at = by.get(at)) steps.push(relative(SRC, at));
  return steps.join(" <- ");
}

const PAGES = readdirSync(APP, { recursive: true, encoding: "utf8" })
  .filter((path) => /(^|[\\/])page\.tsx$/.test(path))
  .map((path) => join(APP, path));

/** A page and the layouts it stands in. */
function withLayouts(page: string): string[] {
  const out = [page];
  for (let dir = dirname(page); dir.startsWith(APP); dir = dirname(dir)) {
    const layout = join(dir, "layout.tsx");
    if (existsSync(layout)) out.push(layout);
  }
  return out;
}

const SITE = join(APP, "site.css");
const CONSOLE = join(APP, "console.css");
const SHELL = join(SRC, "components", "marketing", "pageShell.tsx");
const PUBLIC_PAGES = PAGES.filter((page) => reached([page]).has(SHELL));
const WHEREVER = ["layout", "error", "global-error", "not-found"].map((name) => join(APP, `${name}.tsx`));

describe("the public site's style sheet", () => {
  it("finds the public pages", () => {
    expect(PUBLIC_PAGES.length).toBeGreaterThan(20);
    expect(PUBLIC_PAGES).toContain(join(APP, "page.tsx"));
  });

  it("names every file a public page is drawn from", () => {
    const named = [...readFileSync(SITE, "utf8").matchAll(/^@source "([^"]+)";$/gm)].map(([, glob]) =>
      resolve(APP, glob!).split(sep).join("/"),
    );
    expect(named.length).toBeGreaterThan(5);
    const missing = [...reached([...PUBLIC_PAGES, ...WHEREVER]).keys()]
      .filter((file) => file.startsWith(SRC) && /\.tsx?$/.test(file))
      .filter((file) => {
        const path = file.split(sep).join("/");
        return !named.some((glob) => matchesGlob(path, glob) || matchesGlob(path, `${glob}/**`));
      })
      .map((file) => relative(SRC, file));
    expect(missing, "name these in src/app/site.css, or the public pages lose their classes").toEqual([]);
  });

  it("every page has a style sheet, and only one", () => {
    const wrong = PAGES.flatMap((page) => {
      const by = reached(withLayouts(page));
      const sheets = [SITE, CONSOLE].filter((sheet) => by.has(sheet)).length;
      // `/login` only sends its reader on.
      return sheets === 1 || page === join(APP, "login", "page.tsx") ? [] : [`${relative(APP, page)}: ${sheets}`];
    });
    expect(wrong).toEqual([]);
  });
});

describe("the script a stranger waits for", () => {
  const HEAVY = ["motion/react", "@radix-ui/react-popover", "@radix-ui/react-tooltip", "lenis"];

  it.each([
    ["the public pages", PUBLIC_PAGES, [...HEAVY, "@tanstack/react-query"]],
    ["the screen for a page that stopped, which every page carries", WHEREVER, HEAVY],
    [
      "signing in and up",
      ["(auth)/auth/sign-in", "(auth)/auth/admin/sign-in", "(auth)/auth/forgot-password", "signup", "signup/business"].flatMap((path) => withLayouts(join(APP, path, "page.tsx"))),
      HEAVY,
    ],
  ])("%s bring no library they do not use", (_, entries, heavy) => {
    for (const entry of entries as string[]) {
      // The status page reads the state of the service again by itself, through the query client.
      const own = entry === join(APP, "status", "page.tsx") ? ["@tanstack/react-query"] : [];
      const by = reached([...reached([entry], inBrowser).keys()].filter(inBrowser));
      const brought = (heavy as string[]).filter((name) => by.has(name) && !own.includes(name)).map((name) => road(by, name));
      expect(brought).toEqual([]);
    }
  });
});
