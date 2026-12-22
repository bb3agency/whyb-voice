import { GUIDES } from "./guides";
import { INTEGRATIONS } from "./integrations";
import { TRADES } from "./trades";
import type { ContentPageCopy } from "./types";

export { GUIDES, INTEGRATIONS, TRADES };

/** Where each kind of page lives, and what its hub is called in a breadcrumb. */
export const CONTENT_KINDS = {
  guides: { base: "/guides", label: "Guides" },
  trades: { base: "/industries", label: "Industries" },
  integrations: { base: "/integrations", label: "Integrations" },
} as const;

export type ContentKind = keyof typeof CONTENT_KINDS;

export function contentPath(kind: ContentKind, slug: string): string {
  return `${CONTENT_KINDS[kind].base}/${slug}`;
}

/** Every page's heading by path, for a "Read next" link that is never typed twice. */
export const CONTENT_BY_PATH: ReadonlyMap<string, ContentPageCopy> = new Map<string, ContentPageCopy>([
  ...GUIDES.map((page) => [contentPath("guides", page.slug), page] as const),
  ...TRADES.map((page) => [contentPath("trades", page.slug), page] as const),
  ...INTEGRATIONS.map((page) => [contentPath("integrations", page.slug), page] as const),
]);
