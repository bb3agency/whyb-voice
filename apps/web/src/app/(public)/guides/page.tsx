import type { Metadata } from "next";

import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { PageCards } from "@/components/marketing/estate/contentParts";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { GUIDES } from "@/lib/marketing/content";
import { GUIDE_GROUPS } from "@/lib/marketing/content/guides";
import { HUBS } from "@/lib/marketing/hubs";
import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

const HUB = HUBS["/guides"];

/** `/guides`: the index of guides, grouped by what the reader is trying to settle (D-1180). */
export const metadata: Metadata = publicPageMetadata({
  path: "/guides",
  title: "Guides to business calling in India — WHYB Voice",
  description: HUB.description,
  image: contentShareImage("/guides", HUB.heading),
});

export default function GuidesPage() {
  return (
    <MarketingPage>
      <PageHero
        label="Guides"
        title={HUB.heading}
        lede="The rules, the number series, the costs and the scripts. Each guide opens with the answer, and a guide about a rule links to the rule."
      />
      {GUIDE_GROUPS.map((group, index) => (
        <Chapter key={group.id} tone={index % 2 === 0 ? "app" : "raised"}>
          <Band id={group.id} title={group.heading}>
            <div className={HOME.contentGap}>
              <PageCards base="/guides" pages={GUIDES.filter((page) => group.slugs.includes(page.slug))} />
            </div>
          </Band>
        </Chapter>
      ))}
      <ClosingCta line="Hear it answer your own phone" tone="raised" />
    </MarketingPage>
  );
}
