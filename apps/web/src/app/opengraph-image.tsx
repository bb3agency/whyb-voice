import { OG_IMAGE, OG_IMAGE_ALT } from "@/lib/seo/metadata";
import { shareCard } from "@/lib/seo/shareCard";
import { SITE_DESCRIPTION } from "@/lib/seo/structuredData";

/**
 * THE LINK PREVIEW CARD — `app/opengraph-image.tsx`, the Metadata Route file convention.
 *
 * Generated rather than committed as a PNG, for the reason CLAUDE.md's supply-chain and
 * "one way per problem" rules both point at: a binary in the tree is a copy of the brand
 * that no rebrand can reach, that nobody can diff, and that quietly goes stale the first
 * time the wordmark or the green moves. This renders from the SAME font files the site
 * ships (`src/fonts/Nilo-*.otf`), the same brand hexes `globals.css` declares, and the
 * same sentence the hero says — so the card cannot disagree with the page it previews.
 *
 * `size` and `contentType` are the file convention's own exports; Next reads them to write
 * `og:image:width`/`height` and `og:image:type`. 1200x630 is the size every consumer of
 * Open Graph documents (it is 1.91:1, which is also what `summary_large_image` wants), and
 * it is what `lib/seo/metadata.ts` sets `twitter.card` on the strength of.
 *
 * How it is drawn, and why the fonts are read from disk, is `lib/seo/shareCard.tsx`.
 *
 * ## LIGHT ONLY (D-471)
 *
 * Painted with the light palette's own hexes, and there is no dark variant and no branch
 * on the OS theme preference — this file is under `src/`, where `tests/lightOnly.test.ts`
 * forbids reading that media query at all, and it scans COMMENTS as well as code, so the
 * query is not spelled here either. A link preview has no viewer preference to read in any
 * case: it is a PNG rendered once on our server, and every consumer gets the same bytes.
 */

export const size = { width: OG_IMAGE.width, height: OG_IMAGE.height };
/** `og:image:alt` where the file is served; pages name the same text (`lib/seo/metadata`). */
export const alt = OG_IMAGE_ALT;
export const contentType = "image/png";

/** The card's own words. Deliberately the site's name and nothing a page could contradict. */
const HEADLINE = "AI phone agents for Indian businesses";

export default function OpengraphImage() {
  return shareCard({ headline: HEADLINE, body: SITE_DESCRIPTION });
}
