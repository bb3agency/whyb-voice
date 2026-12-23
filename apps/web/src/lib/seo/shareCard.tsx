import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

import { OG_IMAGE } from "@/lib/seo/metadata";

/**
 * The 1200x630 picture a pasted link previews as: the site's own (`app/opengraph-image.tsx`)
 * and one per search page (`app/share/[kind]/[slug]`), drawn from the page's heading.
 *
 * `readFile(join(process.cwd(), …))` because `fetch(new URL(…, import.meta.url))` resolves to a
 * root-relative path the server has no origin for; `pnpm dev`, `pnpm start` and the deployed
 * process all run with `apps/web` as the working directory (`ecosystem.config.cjs`). The faces
 * are the OTF files because satori does not read WOFF2.
 */

/** From `globals.css` `:root`: `--brand-strong`, `--surface`, `--text`. Light only (D-471). */
const BRAND_STRONG = "#0f6b3d";
const SURFACE = "#ffffff";
const INK = "#171a1c";
const INK_MUTED = "#475569";

/** A title of any length in this app takes one or two lines, so the picture keeps its margins. */
function headlineSize(headline: string): number {
  if (headline.length > 60) return 50;
  return headline.length > 43 ? 62 : 76;
}

export async function shareCard({ headline, body }: { headline: string; body: string }): Promise<ImageResponse> {
  const fonts = join(process.cwd(), "src", "fonts");
  const [semibold, regular, mark] = await Promise.all([
    readFile(join(fonts, "Nilo-SemiBold.otf")),
    readFile(join(fonts, "Nilo-Regular.otf")),
    readFile(join(process.cwd(), "public", "brand", "icon.png")),
  ]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: SURFACE,
          padding: "72px 80px",
          // satori has no cascade: every text node inherits from here or states its own.
          fontFamily: "Nilo",
          color: INK,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn into a PNG by satori */}
          <img src={`data:image/png;base64,${mark.toString("base64")}`} alt="" width={64} height={64} />
          <div style={{ fontSize: 40, fontWeight: 600, color: BRAND_STRONG }}>WHYB Voice</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div style={{ fontSize: headlineSize(headline), fontWeight: 600, lineHeight: 1.08, maxWidth: 1000 }}>
            {headline}
          </div>
          <div style={{ fontSize: 30, lineHeight: 1.4, color: INK_MUTED, maxWidth: 940 }}>{body}</div>
        </div>

        <div style={{ display: "flex", height: 10, background: BRAND_STRONG, borderRadius: 5 }} />
      </div>
    ),
    {
      width: OG_IMAGE.width,
      height: OG_IMAGE.height,
      fonts: [
        { name: "Nilo", data: semibold, weight: 600, style: "normal" },
        { name: "Nilo", data: regular, weight: 400, style: "normal" },
      ],
    },
  );
}
