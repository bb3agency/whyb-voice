// Spacing check for a converted page (docs/design/redesign-whyb/HOW-TO-CONVERT.md, "Spacing").
//   node docs/design/ui-pass/preview/padding.mjs <full url> [widths=1440,1024,375] [--click "css selector"] [--shot dir] [--list]   (--list prints where each panel's words begin)
// In Git Bash set MSYS_NO_PATHCONV=1 only if you pass a bare path. Exit 1 when something is found.
import { createRequire } from "module"; import fs from "fs"; import path from "path";
const require = createRequire(new URL("../../../../apps/web/package.json", import.meta.url));
const { chromium } = require("playwright-core");
const args = process.argv.slice(2); const opt = (n) => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const plant = opt("--plant"), list = args.includes("--list") && args.splice(args.indexOf("--list"), 1); const click = opt("--click"), shot = opt("--shot"); const [url, widths = "1440,1024,375"] = args;
if (!url) { console.error("usage: padding.mjs <url> [1440,1024,375] [--click selector] [--shot dir]"); process.exit(2); }
// CHROMIUM overrides the browser playwright-core would pick (`pnpm -C apps/web exec playwright-core install chromium`).
const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});

const check = () => {
  const out = [], rows = []; const px = (v) => Number.parseFloat(v) || 0;
  const words = (e) => (e.getAttribute("aria-label") || e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 50);
  const name = (e) => `<${e.tagName.toLowerCase()}${e.dataset.slot ? ` ${e.dataset.slot}` : ""}> "${words(e)}"`;
  const say = (kind, e, detail) => out.push(`${kind}: ${name(e)} ${detail}`);
  const shown = (e) => { if (e.closest("details:not([open]) > :not(summary)")) return false; const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false;
    for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false; const q = p.getBoundingClientRect(); if (q.width <= 1 && s.overflow !== "visible") return false; } return true; };
  const scroller = (e, stop) => { for (let p = e.parentElement; p && p !== stop; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return p; return null; };
  const framed = (e) => { const s = getComputedStyle(e); return px(s.borderLeftWidth) > 0 && px(s.borderRightWidth) > 0 && px(s.borderTopWidth) > 0 && px(s.borderBottomWidth) > 0; };
  const filled = (e) => { const c = getComputedStyle(e).backgroundColor; return c !== "transparent" && !/, 0\)$|\/ 0\)$/.test(c); };
  const main = document.querySelector('[role="dialog"]') || document.querySelector("main") || document.body;
  if (!document.querySelector('[data-look="whyb"]')) out.push("NOT CONVERTED: this route has no look marker; add it to CONVERTED in lib/look.ts first");

  // Sheets: anything drawn as a panel.
  const sheets = [...document.querySelectorAll('[data-slot="panel"],[data-slot="card"],[data-slot="table"],[role="dialog"]')].filter((e) => shown(e) && (framed(e) || e.matches('[role="dialog"]')));
  for (const sheet of sheets) {
    const box = sheet.getBoundingClientRect(), s = getComputedStyle(sheet);
    const L = box.left + px(s.borderLeftWidth), R = box.right - px(s.borderRightWidth), T = box.top + px(s.borderTopWidth), B = box.bottom - px(s.borderBottomWidth);
    if (Math.abs(px(s.paddingLeft) - px(s.paddingRight)) > 1) say("UNEQUAL", sheet, `padding left ${s.paddingLeft}, right ${s.paddingRight}`);
    if (sheet.parentElement?.closest('[data-slot="panel"]')) say("BOX IN BOX", sheet, "is a framed sheet inside a panel");
    // Every word and control keeps 12px from the edge it could touch.
    const seen = new Set(); let left = Infinity, right = Infinity, top = Infinity, foot = Infinity;
    const touch = (r, e) => { const gaps = { left: r.left - L, right: R - r.right, top: r.top - T, bottom: B - r.bottom };
      const inScroll = scroller(e, sheet); left = Math.min(left, gaps.left); top = Math.min(top, gaps.top); foot = Math.min(foot, gaps.bottom); if (!inScroll) right = Math.min(right, gaps.right);
      for (const [side, gap] of Object.entries(gaps)) { const need = side === "left" || side === "right" ? 12 : 8;
        if (inScroll && (side === "right" || (gap < -1 && side === "left"))) continue;
        if (sheet.scrollHeight > sheet.clientHeight + 1 && (side === "top" || side === "bottom")) continue;
        if (gap < need - 0.5 && !seen.has(side + words(e))) { seen.add(side + words(e)); say("TOUCHES EDGE", e, `is ${gap.toFixed(1)}px from the ${side} of ${name(sheet)}`); } } };
    const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const n = walk.currentNode, e = n.parentElement; if (!n.textContent.trim() || !e || /STYLE|SCRIPT/.test(e.tagName) || e.closest("svg") || !shown(e)) continue; const r = document.createRange(); r.selectNodeContents(n); for (const q of r.getClientRects()) if (q.width > 1) touch(q, e); }
    for (const e of sheet.querySelectorAll("button,input,select,textarea,svg[viewBox]")) { if (!shown(e) || e.closest('[data-slot="table"]') !== (sheet.matches('[data-slot="table"]') ? sheet : null)) continue; const q = getComputedStyle(e); if (q.position === "absolute" || (e.tagName === "BUTTON" && !framed(e) && !filled(e))) continue; touch(e.getBoundingClientRect(), e); }
    rows.push(`${name(sheet)} words begin ${left.toFixed(1)} from the left, ${top.toFixed(1)} from the top, end ${foot.toFixed(1)} from the foot`);
    if (!sheet.matches('[role="dialog"]') && foot - top > 14 && foot !== Infinity) say("EMPTY FOOT", sheet, `${top.toFixed(1)}px over the first words, ${foot.toFixed(1)}px under the last`);
    // Words start where the heading starts.
    const want = sheet.matches('[data-slot="table"]') ? null : px(s.paddingLeft);
    if (want && left !== Infinity && Math.abs(left - want) > 2 && !sheet.querySelector('input[type="checkbox"]')) say("OFF THE EDGE LINE", sheet, `words begin ${left.toFixed(1)}px in, padding is ${want}px`);
    // Padding on top of the panel's own, with nothing drawn to explain it.
    for (const e of sheet.querySelectorAll("div,section,ul,dl,form,header")) { if (!shown(e) || framed(e) || filled(e)) continue; const q = getComputedStyle(e); if (px(q.borderLeftWidth) || px(q.paddingLeft) < 8 || px(q.paddingRight) < 8) continue; const r = e.getBoundingClientRect(); if (Math.abs(r.left - L - px(s.paddingLeft)) < 1.5 && r.width > box.width * 0.6 && px(s.paddingLeft) >= 8 && !/auto|scroll/.test(q.overflowX)) say("DOUBLED", e, `adds ${q.paddingLeft} inside the ${s.paddingLeft} of ${name(sheet)}`); }
  }
  // Any other drawn box: both sides the same.
  for (const e of main.querySelectorAll("div,section,li,a,button,span")) { if (!framed(e) || sheets.includes(e) || !shown(e)) continue; const q = getComputedStyle(e), d = Math.abs(px(q.paddingLeft) - px(q.paddingRight)); if (d > 4) say("UNEQUAL", e, `padding left ${q.paddingLeft}, right ${q.paddingRight}`); }
  // Blocks stacked on the canvas stand 20px apart, in a column or side by side.
  for (const e of sheets) { let n = e.nextElementSibling; if (!n || !sheets.includes(n)) continue; const a = e.getBoundingClientRect(), z = n.getBoundingClientRect(); const gap = z.top >= a.bottom - 1 ? z.top - a.bottom : z.left >= a.right - 1 ? z.left - a.right : null; if (gap !== null && Math.abs(gap - 20) > 1 && Math.abs(gap - 12) > 1) say("GAP", e, `${gap.toFixed(1)}px to the next panel, expected 20 (12 between folding panels)`); }
  // Words cut off.
  for (const e of main.querySelectorAll("*")) { if (!shown(e) || !e.textContent.trim() || /INPUT|SELECT|TEXTAREA/.test(e.tagName)) continue; const q = getComputedStyle(e); if (!/hidden|clip/.test(q.overflowX + q.overflowY)) continue; const wide = e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(q.overflowX), tall = e.scrollHeight > e.clientHeight + 2 && /hidden|clip/.test(q.overflowY) && q.webkitLineClamp !== "none"; if (wide || tall) say("CUT", e, e.title ? "(whole text in its title)" : "and no title gives the whole text"); }
  // A short word or a figure split over two lines ("₹1,250.0" / "0").
  const all = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  while (all.nextNode()) { const n = all.currentNode, e = n.parentElement; if (!e || e.closest("svg,style,script") || !n.textContent.trim() || !shown(e)) continue;
    for (const m of n.textContent.matchAll(/\S{2,24}/g)) { if (/[-/@–—]/.test(m[0])) continue; const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); const tops = new Set([...r.getClientRects()].filter((q) => q.width > 0.5).map((q) => Math.round(q.top / 4))); if (tops.size > 1 && r.getBoundingClientRect().height > Number.parseFloat(getComputedStyle(e).lineHeight) * 1.5) { say("WORD BROKEN", e, `"${m[0]}" is split over lines`); break; } } }
  // Wider than the window.
  const W = innerWidth, page = document.documentElement; if (page.scrollWidth > W + 1) out.push(`PAGE SCROLLS SIDEWAYS by ${page.scrollWidth - W}px`);
  const own = document.querySelector("main"); if (own && own.scrollWidth > own.clientWidth + 1) out.push(`MAIN SCROLLS SIDEWAYS by ${own.scrollWidth - own.clientWidth}px`);
  for (const e of main.querySelectorAll("*")) { const r = e.getBoundingClientRect(); if (r.right > W + 1 && shown(e) && !scroller(e, null) && !e.closest("svg") && !(e.parentElement && e.parentElement.getBoundingClientRect().right > W + 1)) say("PAST THE WINDOW", e, `by ${(r.right - W).toFixed(0)}px`); }
  const lines = sheets.map((e) => { const q = getComputedStyle(e); return `${e.dataset.slot ?? "dialog"} ${q.paddingTop}/${q.paddingRight}/${q.paddingBottom}/${q.paddingLeft}`; });
  return { rows, out: [...new Set(out)], sheets: Object.entries(lines.reduce((m, l) => ((m[l] = (m[l] ?? 0) + 1), m), {})).map(([l, n]) => `${n} x ${l}`) };
};

let bad = 0;
for (const w of widths.split(",").map(Number)) {
  const ctx = await b.newContext({ viewport: { width: w, height: w < 500 ? 812 : 900 }, reducedMotion: "reduce", ...(w < 500 ? { hasTouch: true, isMobile: true } : {}) });
  const p = await ctx.newPage(); await p.goto(url, { waitUntil: "domcontentloaded", timeout: 240000 });
  let last = "", same = 0; for (let i = 0; i < 40 && same < 4; i++) { await p.waitForTimeout(500); const n = String(await p.evaluate(() => document.body.innerHTML.length)); same = n === last && i > 3 ? same + 1 : 0; last = n; }
  if (click) { await p.click(click); await p.waitForTimeout(600); }
  if (plant) await p.evaluate(plant);
  const r = await p.evaluate(check); bad += r.out.length;
  console.log(`\n== ${w}px: ${r.out.length} found. Sheets (top/right/bottom/left): ${r.sheets.join("; ") || "none"}`); for (const l of r.out) console.log("  " + l); if (list) for (const l of r.rows) console.log("    " + l);
  if (shot) { await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }); fs.mkdirSync(shot, { recursive: true }); await p.screenshot({ path: `${shot}/${new URL(url).pathname.replace(/\W+/g, "_").slice(1) || "home"}-${w}.png`, fullPage: true }); }
  await ctx.close();
}
await b.close(); process.exit(bad ? 1 : 0);
