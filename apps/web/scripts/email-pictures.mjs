/**
 * Draws `public/brand/email/`: the logo and the strip that stands over each kind of email. Run it
 * after a light, an icon or `LOOKS` in `apps/api/core/email_layout.py` changes:
 *
 *   node scripts/email-pictures.mjs      (Node 24, which reads the TypeScript it imports as it is)
 *
 * Pictures and not markup, because Outlook and Gmail draw neither an SVG nor a picture behind words.
 * No strip holds a word, so an email whose pictures are blocked loses none.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as lucide from "lucide-react";
import { chromium } from "playwright-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LIGHT_NAMES } from "../src/lib/light/palettes.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = resolve(HERE, "../public");
const OUT = resolve(PUBLIC, "brand/email");
const REPO = resolve(HERE, "../../..");

/** The colours of the site's own look, by name. */
const css = readFileSync(resolve(HERE, "../src/app/look.css"), "utf8");
const token = (name) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))[1];
const TONES = {
  danger: [token("danger-soft"), token("danger")],
  warn: [token("warn-soft"), token("warn")],
  plain: [token("surface-muted"), token("brand-strong")],
  good: [token("brand-soft"), token("brand-strong")],
};

/** Every strip: what it stands on (a light, or a tone where a light would be out of place) and its icon.
 *  The names are `LOOKS`' own, read out of the Python so the two lists cannot differ. */
const python = readFileSync(resolve(REPO, "apps/api/core/email_layout.py"), "utf8");
const looks = [...python.matchAll(/^ {4}"([a-z_]+)": Look\("([a-z]+)", "([a-z0-9-]+)"\),$/gm)].map((m) => m.slice(1));
if (looks.length < 20) throw new Error("LOOKS was not found in email_layout.py");

const pascal = (name) => name.split("-").map((part) => part[0].toUpperCase() + part.slice(1)).join("");
const data = (path, type) => `data:${type};base64,${readFileSync(resolve(PUBLIC, path)).toString("base64")}`;

mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) rmSync(resolve(OUT, old));

const browser = await chromium.launch();
const page = await (await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 600, height: 112 } })).newPage();
const grain = data("brand/light/grain.webp", "image/webp");

for (const [name, ground, icon] of looks) {
  const light = LIGHT_NAMES.includes(ground);
  const [fill, ink] = light ? ["", token("brand-strong")] : TONES[ground];
  const height = light ? 112 : 96;
  const behind = light
    ? `background-image:url(${grain}),url(${data(`brand/light/${ground}.webp`, "image/webp")});background-size:128px,cover;background-position:0 0,50% 60%`
    : `background:${fill}`;
  const drawn = renderToStaticMarkup(createElement(lucide[pascal(icon)], { size: 30, strokeWidth: 1.9 }));
  await page.setViewportSize({ width: 600, height });
  // The tile has the shape of the logo's bubble, as the site's icon tiles do.
  await page.setContent(
    `<body style="margin:0;width:600px;height:${height}px;position:relative;${behind}"><div style="position:absolute;left:34px;top:${(height - 60) / 2}px;width:60px;height:60px;border-radius:20px 20px 5px 20px;background:#fff;color:${ink};display:grid;place-items:center;box-shadow:0 1px 2px rgb(0 0 0/.06),0 10px 22px -10px rgb(0 0 0/.3)">${drawn}</div></body>`,
  );
  await page.waitForTimeout(60);
  await page.screenshot(light ? { path: resolve(OUT, `${name}.jpg`), type: "jpeg", quality: 84 } : { path: resolve(OUT, `${name}.png`) });
}

// The logo, cut to its ink, four times the size it is shown at, on nothing.
const logo = readFileSync(resolve(REPO, "docs/design/whyb-logo/whyb-full-logo-without-tagline.svg"), "utf8").replace(
  /width="2172" height="724" viewBox="0 0 2172 724"/,
  'width="150" height="28" viewBox="87 175 1997 373"',
);
const sharp = await (await browser.newContext({ deviceScaleFactor: 4, viewport: { width: 150, height: 28 } })).newPage();
await sharp.setContent(`<style>svg{display:block}</style><body style="margin:0">${logo}</body>`);
await sharp.screenshot({ path: resolve(OUT, "logo.png"), omitBackground: true });
await browser.close();
