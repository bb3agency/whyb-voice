import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { describe, expect, it } from "vitest";

const WEB = path.resolve(__dirname, "..");
// The postcss that builds the site, not a second copy.
const postcss = createRequire(createRequire(path.join(WEB, "package.json")).resolve("@tailwindcss/postcss"))("postcss");
const phoneType = createRequire(import.meta.url)(path.join(WEB, "postcss-phone-type.cjs"));

const built = (css: string): string => postcss([phoneType]).process(css, { from: undefined }).css;

describe("text on a phone (D-1328)", () => {
  it("takes the trim off a size however it is written, and never goes under 11px", () => {
    for (const size of ["13px", "0.9375rem", "var(--type-body)", "clamp(1.75rem, 8vw, 2.25rem)"])
      expect(built(`a{font-size:${size}}`)).toBe(`a{font-size:max(min(11px, ${size}), calc(${size} - var(--type-trim, 0px)))}`);
  });

  it("leaves a size that follows its parent, and a typing box an iPhone would zoom into", () => {
    for (const size of ["inherit", "0.9em", "80%", "max(16px, 1rem)"]) expect(built(`a{font-size:${size}}`)).toBe(`a{font-size:${size}}`);
  });

  it("is part of the site's build, with 2px under 640px and nothing above", () => {
    const names = execFileSync(process.execPath, ["-e", "import('./postcss.config.mjs').then((m) => console.log(Object.keys(m.default.plugins).join('\\n')))"], { cwd: WEB, encoding: "utf8" });
    expect(names).toContain("postcss-phone-type.cjs");
    const css = readFileSync(path.join(WEB, "src/app/globals.css"), "utf8").replace(/\s+/g, " ");
    expect(css).toContain("--type-trim: 0px;");
    expect(css).toContain("@media (max-width: 39.9375rem) { :root { --type-trim: 2px; } }");
  });

  // The sign-in and sign-up boxes ask for `text-base!`, which beats the 16px floor: trimmed, they
  // were 14px and an iPhone zoomed into each one.
  it("takes nothing off a box somebody types into, whatever size it forces", () => {
    const css = readFileSync(path.join(WEB, "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    expect(css).toContain('select, textarea { font-size: max(16px, 1rem); --type-trim: 0px; }');
  });

  // Padding round a line of text was 44px until the line itself became shorter.
  it("holds a public page's links to 44px by name, not by the height of their words", () => {
    const short = ["src/components/marketing", "src/lib/legal", "src/app/(public)"]
      .flatMap((folder) => readdirSync(path.join(WEB, folder), { recursive: true, encoding: "utf8" }).map((file) => path.join(folder, file)))
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) =>
      (readFileSync(path.join(WEB, file), "utf8").match(/["`][^"`]*\binline-block\b[^"`]*touch:py-(?:2\.5|3)\b[^"`]*["`]/g) ?? []).filter((classes) => !classes.includes("touch:min-h-11")).map(() => file),
    );
    expect(short).toEqual([]);
  });

  // The reach is measured from inside the button's 1px border: 34px and 5px each way.
  it("lets the header's button be pressed over 44px", () => {
    expect(readFileSync(path.join(WEB, "src/components/authn/marketingAccountNav.tsx"), "utf8")).toMatch(/h-\[min\(2\.25rem,44px\)\][^"]*before:-inset-y-\[5px\]/);
  });
});
