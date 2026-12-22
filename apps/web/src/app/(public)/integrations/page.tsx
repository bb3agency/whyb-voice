import type { Metadata } from "next";

import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { PageCards } from "@/components/marketing/estate/contentParts";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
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
  { id: "leads-in", title: "Before the call: where leads come from", lede: "A new enquiry reaches your agent the moment the portal sends it." },
  { id: "during-the-call", title: "During the call: what the agent can do", lede: "It checks, books and sends while the caller is still on the line." },
  { id: "after-the-call", title: "After the call: where the result goes", lede: "The details land where your team already works." },
];

export default function IntegrationsPage() {
  return (
    <MarketingPage>
      <PageHero
        label="Integrations"
        title={HUB.heading}
        lede="You connect an account one time. Then each agent is allowed to use it, or not."
      />
      {GROUPS.map((group, index) => (
        <Chapter key={group.id} tone={index % 2 === 0 ? "app" : "raised"}>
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
      <ClosingCta line="Bring the tools you already use" tone="raised" />
    </MarketingPage>
  );
}
