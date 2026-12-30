import type { Metadata, Viewport } from "next";
import { Noto_Sans_Devanagari, Noto_Sans_Telugu } from "next/font/google";
import localFont from "next/font/local";

import { AnchorHistory } from "@/components/anchorHistory";
import { DeadPageGuard } from "@/components/deadPage";
import { EarlySubmitGuard } from "@/components/earlySubmit";
import { StructuredData } from "@/components/structuredData";
import { SITE_LOCALE, SITE_NAME } from "@/lib/seo/metadata";
import { SITE_ORIGIN } from "@/lib/site";
import { TranslatedPage } from "@/lib/translatedPage";

// Nilo, the product typeface (SIL OFL 1.1, Nilo-OFL.txt), self-hosted: no CDN, no CSP egress.
// Fetched ahead of the page: the Latin part of the two upright weights, which is all but a few
// pages need and under half of the whole files (`scripts/latin-fonts.py`). The OTF files beside
// them are for the share pictures only (`lib/seo/shareCard`).
const nilo = localFont({
  src: [
    { path: "../fonts/Nilo-Regular-latin.woff2", weight: "400", style: "normal" },
    { path: "../fonts/Nilo-SemiBold-latin.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-nilo",
  // Nilo's own metrics (750 above the line, 200 below, capitals 700) set words about 2px high
  // in every button, chip and field. Above minus below equal to the capital's height puts a
  // capital's middle on the box's middle.
  declarations: [
    { prop: "ascent-override", value: "82%" },
    { prop: "descent-override", value: "12%" },
    { prop: "line-gap-override", value: "0%" },
  ],
});

// The whole files, for the characters the Latin part leaves out (`unicode-range`): a name with an
// accent from another alphabet, a square root. Named before `nilo` in `globals.css`, because the
// fallback that follows `nilo` is Arial, which has them too.
const niloMore = localFont({
  src: [
    { path: "../fonts/Nilo-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/Nilo-SemiBold.woff2", weight: "600", style: "normal" },
  ],
  preload: false,
  adjustFontFallback: false,
  variable: "--font-nilo-more",
  declarations: [
    { prop: "ascent-override", value: "82%" },
    { prop: "descent-override", value: "12%" },
    { prop: "line-gap-override", value: "0%" },
    {
      prop: "unicode-range",
      value:
        "U+100-130, U+134, U+136-137, U+139-13E, U+141-148, U+14A-151, U+154-17E, U+1CD-1DC, U+218-21B, U+2C7, U+2D8-2D9, U+2DD, U+300-304, U+306-308, U+30A-30C, U+326-328, U+1E80-1E85, U+1E9E, U+1EF2-1EF3, U+2070, U+2074-2079, U+2080-2089, U+2116, U+212E, U+2194, U+2196-2199, U+21B0-21B3, U+2202, U+2205, U+220F, U+2211, U+221A, U+222B, U+2248, U+2260, U+2264-2265, U+23CE, U+2460-2468, U+24EA, U+24FF, U+25CA, U+2600, U+263C, U+2776-277E, U+3010-3011, U+301C, U+FB01-FB02, U+1F311-1F318",
    },
  ],
});

// The italics are a family of their own because `next/font` preloads every file of a family, and
// few pages hold any; `globals.css` sets italic text in it.
const niloItalic = localFont({
  src: [
    { path: "../fonts/Nilo-RegularItalic.woff2", weight: "400", style: "italic" },
    { path: "../fonts/Nilo-SemiBoldItalic.woff2", weight: "600", style: "italic" },
  ],
  preload: false,
  variable: "--font-nilo-italic",
});

// JetBrains Mono for keys, IDs, codes and any fixed-width value an operator reads or
// pastes. Chosen over the system monospace stack because it disambiguates the glyphs
// those values collide on — a dotted zero distinct from O, and 1/l/I all distinct — so
// a mistyped or misread API key is caught by the eye, not by a failed call later.
// Self-hosted (SIL OFL 1.1, JetBrainsMono-OFL.txt) like Nilo, and in the same two parts.
// Only the two weights the UI uses are bundled — Regular for values, Medium for the rare
// emphasised token.
const jetbrainsMono = localFont({
  src: [
    { path: "../fonts/JetBrainsMono-Regular-latin.woff2", weight: "400", style: "normal" },
    { path: "../fonts/JetBrainsMono-Medium-latin.woff2", weight: "500", style: "normal" },
  ],
  // Codes and keys: most pages show none, so the browser fetches it only where one does.
  preload: false,
  variable: "--font-jetbrains-mono",
});
const jetbrainsMonoMore = localFont({
  src: [
    { path: "../fonts/JetBrainsMono-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/JetBrainsMono-Medium.woff2", weight: "500", style: "normal" },
  ],
  preload: false,
  adjustFontFallback: false,
  variable: "--font-jetbrains-mono-more",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+100-130, U+134-151, U+154-259, U+2B9-2BA, U+2C7-2D9, U+2DB, U+2DD-4F5, U+AEA, U+1E80-1EF9, U+2070-20AB, U+20AE-20B4, U+20BD-20BF, U+2102-211D, U+2124-2140, U+218A-218B, U+2194-2211, U+2213, U+2218-2424, U+2500-25F6, U+266D-26A1, U+2713-27F7, U+2916-2988, U+2A00-2A06, U+2B58, U+E0A0-E0B3, U+FE62, U+FF5B-FF5D, U+16910, U+1D538-1D56B",
    },
  ],
});

// Noto Sans Telugu and Devanagari, for what callers and agents say (first-call review,
// founder decision 13). `next/font/google` fetches the files at BUILD time and serves them
// from our own origin, so no request leaves the browser for Google (same CSP and cookie
// posture as the local faces above). One weight to a call: asked for one weight Google sends a
// file of that weight (36 kB of Telugu), and for two or more its variable file (124 kB), which
// every page with a line of Telugu then fetched for its one or two weights. The calls share the
// family's name, so the browser sees one family. `preload: false`: each @font-face keeps Google's
// unicode-range, so a browser downloads a script's file only on a page that shows that script.
const notoTelugu = Noto_Sans_Telugu({
  weight: "400",
  subsets: ["telugu"],
  display: "swap",
  preload: false,
  variable: "--font-noto-telugu",
});
/* eslint-disable @typescript-eslint/no-unused-vars -- a call is what puts the weight in the style sheet; nothing sets a class from it. */
const notoTelugu500 = Noto_Sans_Telugu({ weight: "500", subsets: ["telugu"], display: "swap", preload: false });
const notoTelugu600 = Noto_Sans_Telugu({ weight: "600", subsets: ["telugu"], display: "swap", preload: false });
const notoTelugu700 = Noto_Sans_Telugu({ weight: "700", subsets: ["telugu"], display: "swap", preload: false });
/* eslint-enable @typescript-eslint/no-unused-vars */
const notoDevanagari = Noto_Sans_Devanagari({
  weight: "400",
  subsets: ["devanagari"],
  display: "swap",
  preload: false,
  variable: "--font-noto-devanagari",
});
/* eslint-disable @typescript-eslint/no-unused-vars -- as above. */
const notoDevanagari500 = Noto_Sans_Devanagari({ weight: "500", subsets: ["devanagari"], display: "swap", preload: false });
const notoDevanagari600 = Noto_Sans_Devanagari({ weight: "600", subsets: ["devanagari"], display: "swap", preload: false });
const notoDevanagari700 = Noto_Sans_Devanagari({ weight: "700", subsets: ["devanagari"], display: "swap", preload: false });

/* eslint-enable @typescript-eslint/no-unused-vars */

/**
 * The site-wide metadata every route inherits, and the ONE thing here that is load-bearing
 * beyond the title: `metadataBase`.
 *
 * Without it Next resolves `openGraph.url`, `alternates.canonical` and the generated
 * `opengraph-image` as RELATIVE URLs and logs *"metadataBase property in metadata export
 * is not set... using default"* at build time. A relative `og:image` is not a defect the
 * page shows — every link preview simply fails to render an image, which is discovered by
 * somebody pasting the URL into WhatsApp, not by a gate. It resolves against
 * `lib/site.SITE_ORIGIN`, the same constant `sitemap.ts`, `robots.ts` and every canonical
 * tag use, so the four cannot name different sites.
 *
 * ⚠ NO `alternates.canonical` HERE, deliberately. Canonical inherits down the segment
 * tree, so one set at the root would make every page that did not override it declare `/`
 * as its canonical — which asks a search engine to drop nine pages and keep the homepage.
 * Each public route states its own through `lib/seo/metadata.publicPageMetadata`, and
 * `tests/seo.test.ts` fails if one does not.
 *
 * The title and description below are the FALLBACK, for the realms that are not public
 * pages (the two consoles, the auth screens). Every public page overrides both.
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: "WHYB Voice",
  description: "AI phone agents for Indian businesses",
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: SITE_LOCALE,
    url: SITE_ORIGIN,
  },
  twitter: { card: "summary_large_image" },
};

/**
 * THE MOBILE KEYBOARD MUST MOVE `position: fixed`, NOT SIT ON TOP OF IT.
 *
 * `width`/`initialScale` are Next's own defaults, restated because declaring this export
 * REPLACES the default tag rather than extending it — dropping them here would ship a page
 * with no `width=device-width` and break every responsive layout in both consoles. There is
 * deliberately no `maximumScale` and no `userScalable: false`: pinch-zoom stays available
 * (WCAG 2.1 SC 1.4.4), and `tests/a11y.test.tsx` already reads the absence as correct.
 *
 * `interactiveWidget` is the whole reason this export exists. Its default is
 * `resizes-visual`, under which a virtual keyboard resizes only the VISUAL viewport, so
 * "elements with `position: fixed` will remain in place and can be obscured by the
 * keyboard". `CopilotPanel` is exactly that: a fixed card anchored to `bottom-20` whose
 * only control is a textarea. `resizes-content` resizes the LAYOUT viewport too, so a
 * fixed element is pushed up above the keyboard instead.
 *
 * It is set on the root rather than per-realm because the hazard is not the copilot's: the
 * five modals, `ReceiptSheet` and the toast stack are all fixed and several hold inputs.
 * A viewport key cannot be scoped to a subtree in any case — there is one meta tag.
 *
 * EVIDENCE. The FIELD and its three accepted values are VERIFIED from the installed
 * framework's own types — `next/dist/lib/metadata/types/extra-types.d.ts:53` in next
 * 15.5.21, read 7 Sep 2026. The BEHAVIOUR (which of the three is the default, and what each
 * does to a fixed element) is MDN's description of the `interactive-widget` viewport key,
 * VENDOR-PUBLISHED, RELAYED (7 Sep 2026): `developer.mozilla.org` is egress-blocked here,
 * so the page has not been read at source. Support is reported as Chrome 108+ / Firefox
 * 132+ on the same footing. Nothing depends on that being exact — a browser that does not
 * implement the key ignores it — so a wrong reading costs no change rather than a
 * regression. UNVERIFIED: the effect on a real handset.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
  // The browser chrome and status bar take this colour. It is white, the
  // ground of the header at the top of every realm, and there is ONE value because the product is
  // light-only (D-471) — a dark-scheme value would paint a black bar over a light page.
  themeColor: "#ffffff",
  colorScheme: "light",
  // No `viewportFit: "cover"`: it lets content paint under the notch, and none of the
  // fixed chrome (shell headers, drawer, copilot) pads itself by `env(safe-area-inset-*)`
  // yet. Enabling it before they do would put the console's header under the status bar.
};

/**
 * EVERY PAGE RENDERS PER REQUEST, AND THE CSP IS THE ONLY REASON.
 *
 * `middleware.ts` mints a fresh nonce per request and `script-src` names it with no
 * `'unsafe-inline'` beside it. Under CSP3 a nonce SUPPRESSES `'self'` for inline scripts,
 * and Next emits its RSC payload as bare inline `<script>self.__next_f.push(...)` tags —
 * so the nonce has to reach the HTML or none of them run. Next can only stamp it while
 * RENDERING A REQUEST; a statically prerendered route is built once, before any nonce
 * exists, and ships those scripts bare.
 *
 * That combination served a BLANK WHITE SCREEN in production: the document and the
 * external `/_next/static` bundles loaded (both allowed by `'self'`), every inline script
 * carrying the hydration data was refused, and React had nothing to mount. It was
 * invisible until the policy went enforcing (D-541), because report-only reports and
 * then permits.
 *
 * The cost is real and accepted deliberately: the marketing pages were static and are now
 * rendered per request. The alternatives were worse — dropping the nonce for
 * `'unsafe-inline'` gives up exactly the XSS protection the policy exists for, and adding
 * `'unsafe-inline'` ALONGSIDE the nonce fixes nothing, because a nonce-capable browser
 * ignores it. Next's own guidance is that nonce-based CSP requires dynamic rendering.
 */
export const dynamic = "force-dynamic";

/** No style sheet here: the public site and everything else have one each (`site.css`, `console.css`). */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      // The look every route wears (`lib/look.ts`), for `look.css`.
      data-look="whyb"
      className={`${nilo.variable} ${niloMore.variable} ${niloItalic.variable} ${jetbrainsMono.variable} ${jetbrainsMonoMore.variable} ${notoTelugu.variable} ${notoDevanagari.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* First, so it is listening before any file of the page can fail. */}
        <DeadPageGuard />
        <EarlySubmitGuard />
        <TranslatedPage />
        <AnchorHistory />
        {children}
        {/* Organization + WebSite JSON-LD. Last in the body because it renders nothing and
            reads the per-request CSP nonce; see `components/structuredData.tsx`. */}
        <StructuredData />
      </body>
    </html>
  );
}
