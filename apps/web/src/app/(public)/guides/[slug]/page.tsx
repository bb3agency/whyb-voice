import type { Metadata } from "next";
import type { ReactElement } from "react";

import { ContentPage, contentMetadata } from "@/components/marketing/estate/contentPage";
import {
  AnswerScene,
  LeadScene,
  ListScene,
  ReminderScene,
  RulesScene,
  SortScene,
  TalkScene,
} from "@/components/marketing/scenes/scenes";
import { GUIDES } from "@/lib/marketing/content";
import { lookup } from "@/lib/lookup";

/** `/guides/<slug>`: one question an owner searches for, answered with its sources (D-1180). */
/** The picture that answers the guide's question, where one does. */
const SCENES: Readonly<Record<string, (() => ReactElement) | undefined>> = {
  "is-ai-calling-legal-in-india": RulesScene,
  "is-call-recording-legal-in-india": RulesScene,
  "how-to-check-dnd-numbers": ListScene,
  "ai-telecaller-vs-hiring-a-telecaller": SortScene,
  "ivr-vs-ai-phone-agent": () => <TalkScene />,
  "auto-dialer-vs-ai-calling-agent": ListScene,
  "ai-receptionist-for-small-business": () => <AnswerScene />,
  "choosing-a-telugu-ai-voice-agent": () => <TalkScene />,
  "forward-your-number-to-an-ai-agent": () => <AnswerScene />,
  "how-fast-to-call-a-new-lead": () => <LeadScene />,
  "appointment-reminder-call-script": ReminderScene,
  "payment-reminder-call-script": ReminderScene,
};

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
  const page = await find(params);
  const Scene = page ? lookup(SCENES, page.slug) : undefined;
  return ContentPage({ kind: "guides", page, scene: Scene ? <Scene /> : null });
}
