import { CONTENT_BY_PATH, CONTENT_KINDS } from "@/lib/marketing/content";
import { shareCard } from "@/lib/seo/shareCard";

/**
 * A search page's own share picture (D-1180). A route and not an `opengraph-image` file,
 * because Next adds a hash to that file's address inside a route group, and the page names its
 * picture by address (`lib/seo/metadata.contentShareImage`).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string; slug: string }> },
): Promise<Response> {
  const { kind, slug } = await params;
  const base = Object.values(CONTENT_KINDS).find((entry) => entry.base === `/${kind}`)?.base;
  const page = base ? CONTENT_BY_PATH.get(`${base}/${slug}`) : undefined;
  if (page === undefined) return new Response(null, { status: 404 });
  const image = await shareCard({ headline: page.heading, body: page.description });
  image.headers.set("Cache-Control", "public, max-age=86400");
  return image;
}
