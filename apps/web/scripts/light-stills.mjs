/**
 * Draws `public/brand/light/`: each light's first moment, and the grain that lies over all of them.
 * Run it after a colour in `src/lib/light/palettes.ts` or the shader changes:
 *
 *   node scripts/light-stills.mjs      (Node 24, which reads the TypeScript it imports as it is)
 */
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

import { FRAGMENT, PLACE, VERTEX, lightPainter } from "../src/lib/light/painter.ts";
import { LIGHT_NAMES, lightStops } from "../src/lib/light/palettes.ts";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../public/brand/light");
const STILL = 256;
const GRAIN = 192;

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage();
const save = (name, url) => writeFileSync(resolve(OUT, `${name}.webp`), Buffer.from(url.split(",")[1], "base64"));

for (const name of LIGHT_NAMES) {
  const url = await page.evaluate(
    ({ painter, constants, stops, size }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
      // The page has none of this module's names, so the painter is made again there with them.
      const make = new Function(...Object.keys(constants), `return ${painter}`);
      make(...Object.values(constants))(canvas)(new Float32Array(stops), 0);
      return canvas.toDataURL("image/webp", 0.86);
    },
    { painter: lightPainter.toString(), constants: { VERTEX, FRAGMENT, PLACE }, stops: [...lightStops(name)], size: STILL },
  );
  save(name, url);
}

// Black and white specks, each as clear as it is faint, so the same tile darkens and lightens any
// colour. Few steps of clearness, because each one more is a larger file.
save(
  "grain",
  await page.evaluate((size) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
    const context = canvas.getContext("2d");
    const image = context.createImageData(size, size);
    let seed = 7;
    // mulberry32: the same grain every time this is run.
    const random = () => {
      let t = (seed += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let at = 0; at < image.data.length; at += 4) {
      const speck = random() + random() - 1;
      const shade = speck > 0 ? 255 : 0;
      // Black tells far more than white on colours this light, so it is the fainter one.
      image.data.set([shade, shade, shade, Math.round(Math.abs(speck) * 5) * (speck > 0 ? 13 : 6)], at);
    }
    context.putImageData(image, 0, 0);
    // At full quality Chrome writes WebP without loss; with any, the specks run together into blots.
    return canvas.toDataURL("image/webp", 1);
  }, GRAIN),
);
await browser.close();
