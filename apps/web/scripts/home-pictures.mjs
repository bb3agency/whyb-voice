/**
 * The home page's pictures of the console (`public/brand/home/{calls,call,leads}*.webp`): the
 * real screens, photographed on made-up people.
 *
 *   node scripts/home-pictures.mjs <console origin> <out folder> <slug> <call id> [browser path]
 *
 * The origin is a site whose API answers sample data (`docs/design/ui-pass/preview/mock.cjs`), never a
 * client's account; the slug and the finished call are that sample's own. Writes PNGs; convert them to
 * WebP at 1680px (computer) and 640px (phone) wide, and change `TAKEN` in
 * `components/marketing/home/screens.tsx`. Also writes the menu the pictures show, `menu.json`: copy it
 * to `tests/fixtures/homePicturesMenu.json`, whose test says when the pictures have grown old. Phone
 * numbers are masked in the page before the picture is taken, so none can be dialled.
 */
import { writeFileSync } from "node:fs";

import { chromium } from "playwright-core";

const [origin, out, slug, call, browserPath] = process.argv.slice(2);
if (!call) throw new Error("usage: node scripts/home-pictures.mjs <console origin> <out folder> <slug> <call id> [browser path]");
const SCREENS = { calls: "calls", call: `calls/${call}`, leads: "leads" };
const SIZES = {
  "": { viewport: { width: 1120, height: 760 } },
  "-phone": { viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true },
};
/** The sample API leaves a few fields holding their own names; these are the words a clinic sees. */
const WORDS = [
  ["caller nouns?", "callers"],
  ["\\+91 ?9\\d{4} ?(\\d{2})(\\d{3})", "+91 98XXX XX$2"],
  ["\\b\\d{2,}:\\d\\d:\\d\\d\\b", "0:42"],
];

const browser = await chromium.launch({ executablePath: browserPath });
for (const [suffix, size] of Object.entries(SIZES)) {
  const context = await browser.newContext({ ...size, deviceScaleFactor: 2, colorScheme: "light", reducedMotion: "reduce" });
  await context.route(/\/v1\/.*announcements/, (route) =>
    route.fulfill({
      json: { items: [], announcements: [] },
      headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" },
    }),
  );
  await Promise.all(
    Object.entries(SCREENS).map(async ([name, path]) => {
      const page = await context.newPage();
      await page.goto(`${origin}/c/${slug}/${path}`, { waitUntil: "load", timeout: 60_000 });
      await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), { timeout: 30_000 });
      await page.waitForTimeout(3_000);
      await page.evaluate((words) => {
        const reword = () => {
          const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (text.nextNode()) {
            const node = text.currentNode;
            const said = words.reduce((line, [from, to]) => line.replace(new RegExp(from, "g"), to), node.nodeValue ?? "");
            if (said !== node.nodeValue) node.nodeValue = said;
          }
        };
        reword();
        // A running call's clock writes its own time again every second.
        new MutationObserver(reword).observe(document.body, { subtree: true, childList: true, characterData: true });
      }, WORDS);
      await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
      await page.screenshot({ path: `${out}/${name}${suffix}.png` });
      if (name === "calls" && suffix === "") {
        const menu = await page.locator('nav[aria-label="Main menu"] a').evaluateAll((rows) => rows.map((row) => row.innerText.split("\n")[0].trim()));
        writeFileSync(`${out}/menu.json`, `${JSON.stringify(menu, null, 2)}\n`);
      }
    }),
  );
  await context.close();
}
await browser.close();
