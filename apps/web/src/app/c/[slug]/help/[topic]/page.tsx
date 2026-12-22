"use client";

import Link from "next/link";
import { use } from "react";

import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { PRIMARY_BUTTON } from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";
import { helpPage } from "@/lib/helpPages";

import { TopicList } from "../TopicList";

/** `/c/{slug}/help/{topic}`: one "How WHYB Voice works" page, with the date it was checked. */
export default function HelpTopicPage({ params }: { params: Promise<{ slug: string; topic: string }> }) {
  const { slug, topic } = use(params);
  const { session, href } = useClientRealm();
  const agents = useAgents(session);
  const page = helpPage(topic);
  const back = { href: href(`/c/${slug}/help`), label: "How WHYB Voice works" };
  if (!page) {
    return (
      <>
        <PageTop back={back} title="That page is not here" summary="Pick one of these." />
        <Panel>
          <TopicList slug={slug} />
        </Panel>
      </>
    );
  }
  const Points = page.steps ? "ol" : "ul";
  // With no agent yet, the page about the first one leads to making it.
  const next =
    page.id === "first-agent" && agents.data?.length === 0
      ? { path: "/agents/first", label: "Meet your agent" }
      : page.next;
  return (
    <>
      <PageTop back={back} title={page.title} summary={page.line} />
      <PageStack>
        <Panel as="section">
          {/* Numbered only where the points are steps, done in this order. */}
          <Points className="grid grid-cols-1 gap-x-8 gap-y-4 lg:auto-cols-fr lg:grid-flow-col">
            {page.points.map((point, index) => (
              <li key={point} className={`flex gap-3 text-body text-ink ${page.steps ? "lg:flex-col lg:gap-2" : ""}`}>
                {page.steps ? (
                  <span
                    aria-hidden
                    className="flex size-6 shrink-0 items-center justify-center rounded-md bg-brand-soft text-meta font-semibold tabular-nums text-brand-strong"
                  >
                    {index + 1}
                  </span>
                ) : (
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-strong" />
                )}
                <span className="min-w-0 [text-wrap:pretty]">{point}</span>
              </li>
            ))}
          </Points>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line pt-4">
            <Link href={href(`/c/${slug}${next.path}`)} className={PRIMARY_BUTTON}>
              {next.label}
            </Link>
            <p className="text-meta text-ink-muted">Updated {page.updated}</p>
          </div>
        </Panel>
        <Section title="More answers" panel>
          <nav aria-label="More answers">
            <TopicList slug={slug} except={page.id} />
          </nav>
        </Section>
      </PageStack>
    </>
  );
}
