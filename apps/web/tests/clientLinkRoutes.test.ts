import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { WEB_ROOT, tsSources } from "./copyScan";

/**
 * EVERY CLIENT-CONSOLE PATH THE APP BUILDS NAMES A SCREEN THAT EXISTS.
 *
 * A link is a template literal such as `/c/${slug}/integrations#whatsapp`, and nothing
 * between that string and the browser checks it: a path with no `page.tsx` behind it
 * renders the 404 page, which no render test of the linking screen notices because the
 * test never follows the link. This reads every template that starts `/c/${…}/` and
 * resolves its segments against the route folders under `src/app/c/[slug]`, a `${…}`
 * segment matching a `[param]` folder. The query, the fragment and a `${…}` glued to the
 * end of a segment (`/make-a-call${query}`) are not part of the route.
 */

const SRC = join(WEB_ROOT, "src");
const CLIENT_ROOT = join(SRC, "app", "c", "[slug]");
const ADMIN_ROOT = join(SRC, "app", "admin");
/** Stands for a `${…}` substitution in a template's text. */
const SUB = "\u0000";

function templateText(node: ts.TemplateExpression): string {
  return node.head.text + node.templateSpans.map((span) => SUB + span.literal.text).join("");
}

/** The route segments a client path names: a static name, or `SUB` for a dynamic one. */
function routeSegments(text: string): string[] {
  const rest = text.slice(`/c/${SUB}`.length).split(/[?#]/, 1)[0] ?? "";
  return rest
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => segment.split(SUB, 1)[0] || SUB);
}

function hasPage(dir: string, segments: readonly string[]): boolean {
  if (segments.length === 0) return existsSync(join(dir, "page.tsx"));
  const [head, ...tail] = segments;
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const next = head === SUB ? folders.filter((name) => name.startsWith("[")) : folders.filter((name) => name === head);
  return next.some((name) => hasPage(join(dir, name), tail));
}

/** True when the path names a screen, or names its screen only at run time (`/c/${slug}/${path}`). */
function resolves(text: string): boolean {
  const segments = routeSegments(text);
  return segments[0] === SUB || hasPage(CLIENT_ROOT, segments);
}

function clientPaths(file: string): { line: number; text: string }[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: { line: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node)) {
      const text = templateText(node);
      if (text.startsWith(`/c/${SUB}/`)) {
        found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every address of the operator's console a file spells, whole or with a `${…}` in it. */
function adminPaths(file: string): { line: number; text: string }[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: { line: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    const text = ts.isTemplateExpression(node) ? templateText(node) : ts.isStringLiteralLike(node) ? node.text : null;
    if (text !== null && /^\/admin(\/|$)/.test(text))
      found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("operator console links", () => {
  it("names only screens that exist", () => {
    const seen: string[] = [];
    const broken: string[] = [];
    for (const file of tsSources(SRC)) {
      if (/\.test\.tsx?$/.test(file)) continue;
      for (const { line, text } of adminPaths(file)) {
        seen.push(text);
        const segments = (text.slice("/admin".length).split(/[?#]/, 1)[0] ?? "")
          .split("/")
          .filter((segment) => segment !== "")
          // `{id}` is how a screen names its own address to Pip.
          .map((segment) => (segment.startsWith("{") ? SUB : segment.split(SUB, 1)[0] || SUB));
        // A path that ends in what a caller adds, or a prefix compared with `startsWith`.
        const open = text.endsWith("/") || /[^/]\u0000$/.test(text);
        if (!hasPage(ADMIN_ROOT, segments) && !(open && segments.length <= 1))
          broken.push(`${relative(WEB_ROOT, file).split(sep).join("/")}:${line} ${text.split(SUB).join("${…}")}`);
      }
    }
    expect(seen.length).toBeGreaterThan(60);
    expect(broken).toEqual([]);
  });
});

describe("client console links", () => {
  it("resolves a path's segments against the route folders", () => {
    expect(resolves(`/c/${SUB}/leads/${SUB}`)).toBe(true);
    expect(resolves(`/c/${SUB}/integrations#whatsapp`)).toBe(true);
    expect(resolves(`/c/${SUB}/make-a-call${SUB}`)).toBe(true);
    expect(resolves(`/c/${SUB}/inbound/${SUB}/callers?show=x`)).toBe(true);
    expect(resolves(`/c/${SUB}/integrations/whatsapp`)).toBe(false);
    expect(resolves(`/c/${SUB}/no-such-screen`)).toBe(false);
  });

  it("names only screens that exist", () => {
    const broken: string[] = [];
    for (const file of tsSources(SRC)) {
      if (/\.test\.tsx?$/.test(file)) continue;
      for (const { line, text } of clientPaths(file)) {
        if (!resolves(text)) {
          broken.push(`${relative(WEB_ROOT, file).split(sep).join("/")}:${line} ${text.split(SUB).join("${…}")}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});
