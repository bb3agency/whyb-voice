import type { Metadata } from "next";

import { ContentPage, contentMetadata } from "@/components/marketing/estate/contentPage";
import { ServiceMark } from "@/components/marketing/estate/contentParts";
import { ServiceScene } from "@/components/marketing/scenes/scenes";
import { INTEGRATIONS } from "@/lib/marketing/content";

/** `/integrations/<slug>`: what one connected service does before, during or after a call (D-1180). */
type Props = { params: Promise<{ slug: string }> };

const find = async (params: Props["params"]) => {
  const { slug } = await params;
  return INTEGRATIONS.find((page) => page.slug === slug);
};

export function generateStaticParams(): { slug: string }[] {
  return INTEGRATIONS.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return contentMetadata("integrations", await find(params));
}

export default async function IntegrationPage({ params }: Props) {
  const page = await find(params);
  return ContentPage({
    kind: "integrations",
    page,
    scene: page ? (
      <ServiceScene
        when={page.group}
        name={page.service}
        mark={<ServiceMark page={page} className="size-10 rounded-full" />}
      />
    ) : null,
  });
}
