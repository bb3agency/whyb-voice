import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";

import { describe, expect, it } from "vitest";

const FONTS = resolve(dirname(fileURLToPath(import.meta.url)), "../src/fonts");
/** The first of the format's known table names, by number (WOFF2, "Known Table Tags"); `head` is all that is read. */
const HEAD = 1;
const [GLYF, LOCA, OWN_NAME] = [10, 11, 63];

/** The `head` table of a woff2 file. */
function head(file: string): Buffer {
  const woff = readFileSync(join(FONTS, file));
  let at = 48;
  const length = () => {
    let value = 0;
    for (;;) {
      const byte = woff[at++]!;
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
  };
  let start = 0;
  let found: [number, number] | null = null;
  for (let left = woff.readUInt16BE(12); left > 0; left--) {
    const flags = woff[at++]!;
    const [table, transform] = [flags & 63, flags >> 6];
    if (table === OWN_NAME) at += 4;
    let size = length();
    if (table === GLYF || table === LOCA ? transform !== 3 : transform !== 0) size = length();
    if (table === HEAD) found = [start, size];
    start += size;
  }
  const tables = brotliDecompressSync(woff.subarray(at, at + woff.readUInt32BE(20)));
  return tables.subarray(found![0], found![0] + found![1]);
}

/** xMin, yMin, xMax, yMax. */
const bounds = (file: string) => [36, 38, 40, 42].map((at) => head(file).readInt16BE(at));

describe("the Latin part of our typefaces (scripts/latin-fonts.py)", () => {
  // A browser sizes a text box without a width of its own by its typeface's widest letter, read here.
  it.each(["Nilo-Regular", "Nilo-SemiBold", "JetBrainsMono-Regular", "JetBrainsMono-Medium"])(
    "%s says the same bounds as the whole file, so a text box is as wide as with it",
    (face) => {
      expect(bounds(`${face}-latin.woff2`)).toEqual(bounds(`${face}.woff2`));
    },
  );
});
