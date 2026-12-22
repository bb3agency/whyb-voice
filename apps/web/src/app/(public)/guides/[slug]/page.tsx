import type { Metadata } from "next";

import { ContentPage, contentMetadata } from "@/components/marketing/estate/contentPage";
import { GUIDES } from "@/lib/marketing/content";

/** `/guides/<slug>`: one question an owner searches for, answered with its sources (D-1180). */
type Props = { params: Promise<{ slug: string }> };

const find = async (params: Props["params"]) => {
  const { slug } = await params;
  return GUIDES.find((page) => page.slug === slug);
};

export function generateStaticParams(): { slug: string }[] {
  return GUIDES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return contentMetadata("guides", await find(params));
}

export default async function GuidePage({ params }: Props) {
  return ContentPage({ kind: "guides", page: await find(params) });
}
