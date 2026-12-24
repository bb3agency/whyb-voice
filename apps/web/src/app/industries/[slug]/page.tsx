import type { Metadata } from "next";

import { ContentPage, contentMetadata } from "@/components/marketing/estate/contentPage";
import { firstNoted, STARTING_FIELDS, StartingFields } from "@/components/marketing/estate/contentParts";
import { AnswerScene } from "@/components/marketing/scenes/scenes";
import { TRADES } from "@/lib/marketing/content";

/** `/industries/<slug>`: one trade in depth, only where its calls differ from every other's (D-1180). */
type Props = { params: Promise<{ slug: string }> };

const find = async (params: Props["params"]) => {
  const { slug } = await params;
  return TRADES.find((page) => page.slug === slug);
};

export function generateStaticParams(): { slug: string }[] {
  return TRADES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return contentMetadata("trades", await find(params));
}

export default async function TradePage({ params }: Props) {
  const page = await find(params);
  return ContentPage({
    kind: "trades",
    page,
    scene: page ? <AnswerScene noted={firstNoted(page.vertical)} /> : null,
    aside: page ? { ...STARTING_FIELDS, body: <StartingFields vertical={page.vertical} /> } : undefined,
  });
}
