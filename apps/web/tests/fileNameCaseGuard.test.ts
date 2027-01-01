import { readdirSync } from "node:fs";
import { join, parse } from "node:path";

import { expect, it } from "vitest";

/**
 * `SimpleSteps.tsx` beside `simpleSteps.ts`: on Windows and macOS an import of either finds the other,
 * so the page does not compile there while Linux says nothing. Two names in one folder that differ
 * only in capitals, whatever their endings, are one name.
 */
it("no two files of a folder differ only in capitals", () => {
  const clashes: string[] = [];
  const walk = (folder: string) => {
    const seen = new Map<string, string>();
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const at = join(folder, entry.name);
      if (entry.isDirectory()) walk(at);
      const bare = entry.isDirectory() ? entry.name : parse(entry.name).name;
      const before = seen.get(bare.toLowerCase());
      if (before !== undefined && before !== bare) clashes.push(`${folder}: ${before}, ${bare}`);
      seen.set(bare.toLowerCase(), bare);
    }
  };
  for (const root of ["src", "tests"]) walk(join(process.cwd(), root));
  expect(clashes).toEqual([]);
});
