import type { Metadata } from "next";

import { CLINIC_IN_TELUGU } from "@/components/marketing/home/mockups/exampleCalls";
import { TalkScene } from "@/components/marketing/scenes/scenes";
import { ContentPage, contentMetadata } from "@/components/marketing/estate/contentPage";
import { PLACES } from "@/lib/marketing/content";

/** `/telugu/<city>`: what answering the phone is like in one city (D-1180). */
type Props = { params: Promise<{ slug: string }> };

const find = async (params: Props["params"]) => {
  const { slug } = await params;
  return PLACES.find((page) => page.slug === slug);
};

export function generateStaticParams(): { slug: string }[] {
  return PLACES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return contentMetadata("places", await find(params));
}

export default async function PlacePage({ params }: Props) {
  return ContentPage({ kind: "places", page: await find(params), scene: <TalkScene turns={CLINIC_IN_TELUGU} label="A caller asks a clinic in Telugu for the doctor tomorrow. The AI agent offers 10:30 in the morning and asks the name." /> });
}
