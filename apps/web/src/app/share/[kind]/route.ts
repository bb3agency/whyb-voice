import { HUBS } from "@/lib/marketing/hubs";
import { lookup } from "@/lib/lookup";
import { shareCard } from "@/lib/seo/shareCard";

/** The share picture of a page that leads to others, beside its pages' own (`./[slug]`). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string }> },
): Promise<Response> {
  const { kind } = await params;
  const hub = lookup(HUBS, `/${kind}`);
  if (hub === undefined) return new Response(null, { status: 404 });
  const image = await shareCard({ headline: hub.heading, body: hub.description });
  image.headers.set("Cache-Control", "public, max-age=86400");
  return image;
}
