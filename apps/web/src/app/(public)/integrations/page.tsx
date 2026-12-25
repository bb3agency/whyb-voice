import type { Metadata } from "next";

import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { PageCards } from "@/components/marketing/estate/contentParts";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { ToolsScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { INTEGRATIONS } from "@/lib/marketing/content";
import type { IntegrationPageCopy } from "@/lib/marketing/content/types";
import { HUBS } from "@/lib/marketing/hubs";
import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

const HUB = HUBS["/integrations"];

/** `/integrations`: the index, in the order a call meets them: before, during and after (D-1180). */
export const metadata: Metadata = publicPageMetadata({
  path: "/integrations",
  title: "Integrations for AI phone calls — WHYB Voice",
  description: HUB.description,
  image: contentShareImage("/integrations", HUB.heading),
});

const GROUPS: readonly { id: IntegrationPageCopy["group"]; title: string; lede: string }[] = [
  { id: "leads-in", title: "Before the call", lede: "Where new leads come from." },
  { id: "during-the-call", title: "During the call", lede: "What the agent uses while the caller is on the line." },
  { id: "after-the-call", title: "After the call", lede: "Where the caller’s details go." },
];

export default function IntegrationsPage() {
  return (
    <MarketingPage>
      <PageHero
        label="Integrations"
        title={HUB.heading}
        lede="Connect once, then choose which agents use each one."
        scene={<ToolsScene />}
        light="sea"
      />
      {GROUPS.map((group) => (
        <Chapter key={group.id}>
          <Band id={group.id} title={group.title} lede={group.lede}>
            <div className={HOME.contentGap}>
              <PageCards
                base="/integrations"
                pages={INTEGRATIONS.filter((page) => page.group === group.id)}
              />
            </div>
          </Band>
        </Chapter>
      ))}
      <ClosingCta line="Connect your first tool" />
    </MarketingPage>
  );
}
