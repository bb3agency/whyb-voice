import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { DialRulesBand, NextReads, WorkedMonthBand } from "@/components/marketing/estate/blocks";
import { ClosingCta, INLINE_LINK, MarketingPage, SHELL } from "@/components/marketing/pageShell";
import { JsonLd } from "@/components/structuredData";
import { ScrollRegion } from "@/components/ui";
import { fetchPublicRateCard, type PublicRateCard } from "@/lib/api/rateCard";
import { CONTENT_BY_PATH, CONTENT_KINDS, contentPath, type ContentKind } from "@/lib/marketing/content";
import { fillTokens, inlineParts } from "@/lib/marketing/content/fill";
import type { ContentBlock, ContentPageCopy, ContentSection } from "@/lib/marketing/content/types";
import { contentShareImage, publicPageMetadata, SITE_NAME } from "@/lib/seo/metadata";
import { contentJsonLd } from "@/lib/seo/structuredData";

/** The one renderer behind `/guides/*`, `/industries/*` and `/integrations/*` (D-1180). */

export function contentMetadata(kind: ContentKind, page: ContentPageCopy | undefined): Metadata {
  if (page === undefined) return { robots: { index: false, follow: false } };
  return publicPageMetadata({
    path: contentPath(kind, page.slug),
    title: `${page.title} — ${SITE_NAME}`,
    description: page.description,
    image: contentShareImage(contentPath(kind, page.slug), page.heading),
  });
}

/** "23 December 2026", from a `YYYY-MM-DD` that is a day and not an instant. */
export function longDate(day: string): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** Prose with its links and live prices in place. */
export function Prose({ text, card }: { text: string; card: PublicRateCard | null }) {
  return (
    <>
      {inlineParts(fillTokens(text, card)).map((part, index) =>
        part.href === undefined ? (
          part.text
        ) : part.href.startsWith("https://") ? (
          <a key={index} href={part.href} rel="noopener" className={INLINE_LINK}>
            {part.text}
          </a>
        ) : (
          <Link key={index} href={part.href} className={INLINE_LINK}>
            {part.text}
          </Link>
        ),
      )}
    </>
  );
}

const PROSE = "text-lg leading-[1.7] text-pretty text-ink";

/** The side of a written-out call that is the business's: the agent, or whoever speaks first. */
function answerer(lines: readonly { readonly who: string }[]): string | undefined {
  return (lines.find((line) => /agent/i.test(line.who)) ?? lines[0])?.who;
}

/** A call written out as a conversation. The caption always says it is an example. */
export function ExampleCall({
  caption,
  lines,
}: {
  caption: string;
  lines: readonly { readonly who: string; readonly says: string }[];
}) {
  return (
    <figure className="overflow-hidden rounded-xl border border-line bg-surface">
      <figcaption className="border-b border-line bg-surface-muted px-4 py-3 text-base text-pretty text-ink-muted sm:px-5">
        {caption}
      </figcaption>
      <dl className="flex flex-col gap-y-1.5 p-4 sm:p-6">
        {lines.map((line, index) => {
          const answering = line.who === answerer(lines);
          const goesOn = index > 0 && lines[index - 1].who === line.who;
          return (
            <div
              key={index}
              className={`flex max-w-[88%] flex-col ${goesOn ? "" : "not-first:mt-4"} ${answering ? "items-start self-start" : "items-end self-end"}`}
            >
              <dt className={goesOn ? "sr-only" : "mb-1 px-1 text-base font-semibold text-ink-muted"}>{line.who}</dt>
              <dd
                className={`rounded-2xl px-4 py-2.5 text-lg leading-[1.5] text-pretty text-ink ${
                  answering ? "rounded-tl-md bg-brand-soft" : "rounded-tr-md border border-line bg-app"
                }`}
              >
                {line.says}
              </dd>
            </div>
          );
        })}
      </dl>
    </figure>
  );
}

function Block({ block, card }: { block: ContentBlock; card: PublicRateCard | null }) {
  switch (block.kind) {
    case "p":
      return (
        <p className={PROSE}>
          <Prose text={block.text} card={card} />
        </p>
      );
    case "list":
      return (
        <ul className={`${PROSE} list-disc space-y-2.5 pl-6 marker:text-brand-strong`}>
          {block.items.map((item) => (
            <li key={item} className="pl-1">
              <Prose text={item} card={card} />
            </li>
          ))}
        </ul>
      );
    case "steps":
      return (
        <ol className="space-y-6">
          {block.items.map((step, index) => (
            <li key={step.title} className="flex gap-x-4">
              <span
                aria-hidden
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-base font-semibold text-brand-strong tabular-nums"
              >
                {index + 1}
              </span>
              <div className="min-w-0">
                <h3 className="text-lg leading-8 font-semibold text-balance text-ink">{step.title}</h3>
                <p className={`mt-1 ${PROSE}`}>
                  <Prose text={step.body} card={card} />
                </p>
              </div>
            </li>
          ))}
        </ol>
      );
    case "table":
      return (
        <ScrollRegion label={block.caption} className="rounded-xl border border-line bg-surface">
          {/* On a phone each row stacks, with the column's name above each answer, so no column is
              off the edge. The roles are stated because `display: block` takes a table's away. */}
          <table role="table" className="w-full border-collapse text-left text-base max-sm:block sm:min-w-[36rem]">
            <caption className="max-sm:block max-sm:border-b max-sm:border-line px-4 pt-4 pb-3 text-left text-base font-semibold text-ink sm:px-5">
              {block.caption}
            </caption>
            <thead className="border-y border-line bg-surface-muted text-ink-muted max-sm:sr-only">
              <tr role="row">
                {block.head.map((cell) => (
                  <th key={cell} role="columnheader" scope="col" className="px-4 py-3 font-semibold sm:px-5">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line max-sm:block">
              {block.rows.map((row) => (
                <tr key={row[0]} role="row" className="max-sm:block max-sm:px-4 max-sm:py-4">
                  {row.map((cell, index) =>
                    index === 0 ? (
                      <th
                        key={index}
                        role="rowheader"
                        scope="row"
                        className="align-top font-semibold text-ink max-sm:block sm:px-5 sm:py-3.5"
                      >
                        <Prose text={cell} card={card} />
                      </th>
                    ) : (
                      <td
                        key={index}
                        // eslint-disable-next-line jsx-a11y/no-interactive-element-to-noninteractive-role -- a stacked cell is no longer a cell unless it says so
                        role="cell"
                        className="align-top text-pretty text-ink-muted max-sm:mt-2 max-sm:block sm:px-5 sm:py-3.5"
                      >
                        {row.length > 2 && block.head[index] !== "" ? (
                          <span aria-hidden className="block font-medium text-ink sm:hidden">
                            {block.head[index]}
                          </span>
                        ) : null}
                        <Prose text={cell} card={card} />
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      );
    case "script":
      return <ExampleCall caption={block.caption} lines={block.lines} />;
    case "note":
      return (
        <div className="rounded-xl bg-brand-soft/60 p-5 sm:p-6">
          <p className="text-lg font-semibold text-ink">{block.title}</p>
          <p className={`mt-1.5 ${PROSE}`}>
            <Prose text={block.text} card={card} />
          </p>
        </div>
      );
  }
}

function Section({ section, card }: { section: ContentSection; card: PublicRateCard | null }) {
  return (
    <section id={section.id} className="scroll-mt-24">
      <h2 className="text-[1.625rem] leading-[1.2] font-semibold tracking-tight text-balance text-ink sm:text-[2rem]">
        {section.heading}
      </h2>
      <div className="mt-5 space-y-6">
        {section.blocks.map((block, index) => (
          <Block key={index} block={block} card={card} />
        ))}
      </div>
    </section>
  );
}

/** Where a page sits, as links: the same trail its `BreadcrumbList` states. */
export function Breadcrumb({ trail }: { trail: readonly { href: string; label: string }[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-2 text-base text-ink-muted">
        {trail.map((step, index) => (
          <li key={step.href} className="flex items-center gap-x-2">
            <Link
              href={step.href}
              className="inline-block rounded-sm py-1 underline-offset-4 hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:outline-none touch:py-2.5"
            >
              {step.label}
            </Link>
            {index < trail.length - 1 ? <span aria-hidden>/</span> : null}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A "Read next" entry for any page on this site, by its path. */
function nextRead(path: string): { href: string; title: string; body: string } {
  const page = CONTENT_BY_PATH.get(path);
  if (page) return { href: path, title: page.heading, body: page.description };
  const known = SITE_READS.find((read) => read.href === path);
  if (known) return known;
  throw new Error(`content page links on to ${path}, which has no description here`);
}

/** The pages of the site a content page may send a reader on to. */
const SITE_READS: readonly { href: string; title: string; body: string }[] = [
  { href: "/pricing", title: "What it costs", body: "The whole rate card, and a month worked out." },
  { href: "/roi", title: "Work out your own numbers", body: "Your calls and your costs, against doing it by hand." },
  { href: "/telugu", title: "Calls in Telugu", body: "What an agent does in Telugu, and what we have and have not measured." },
  { href: "/trust", title: "The rules on every dial", body: "Each rule a call keeps, and the document that says it." },
  { href: "/security", title: "What happens to your callers’ data", body: "Where each part of a call runs, and who can see what." },
  { href: "/developers", title: "For your developer", body: "Every request your own software can make, and every event it can receive." },
  { href: "/business-types", title: "Every kind of business", body: "What an agent writes down for each one at signup." },
  { href: "/industries", title: "Your line of work", body: "One call opened up for each trade." },
  { href: "/integrations", title: "What it connects to", body: "Portals, calendars, sheets, WhatsApp and CRMs, and what each does on a call." },
  { href: "/guides", title: "All the guides", body: "The rules, the costs and the scripts of business calling in India." },
  { href: "/solutions", title: "What an agent does for you", body: "The six jobs, and what each one does not do." },
  { href: "/jobs/receptionist", title: "Answering your phone", body: "The agent on your own line, every hour you choose." },
  { href: "/jobs/missed-call-call-back", title: "Calling back a missed call", body: "One call, five minutes later." },
  { href: "/jobs/lead-call", title: "Calling a new lead", body: "Every enquiry called as it arrives, inside calling hours." },
  { href: "/jobs/campaigns", title: "Calling a list", body: "Upload, check, launch, and stop when you say." },
  { href: "/jobs/reminders", title: "Reminding before a date", body: "A message the day before, then a call." },
];

export async function ContentPage({
  kind,
  page,
  mark,
  aside,
}: {
  kind: ContentKind;
  page: ContentPageCopy | undefined;
  /** The service's own icon beside the heading, on an integration page. */
  mark?: ReactNode;
  /** What only this kind of page carries, between the answer and the sections. */
  aside?: ReactNode;
}) {
  if (page === undefined) notFound();
  const card = await fetchPublicRateCard();
  const hub = CONTENT_KINDS[kind];
  const path = contentPath(kind, page.slug);
  return (
    <MarketingPage>
      <JsonLd graph={contentJsonLd({ kind, hub, path, page })} />
      <article>
        <header className="border-b border-line">
          <div className={`${SHELL} pt-8 pb-12 sm:pt-10 sm:pb-16`}>
            <Breadcrumb trail={[{ href: "/", label: "Home" }, { href: hub.base, label: hub.label }]} />
            <div className="mt-8 grid gap-x-16 gap-y-6 lg:grid-cols-2">
              <div>
                {mark}
                <h1 className="max-w-2xl text-[2.125rem] leading-[1.1] font-semibold tracking-tight text-balance text-ink sm:text-5xl sm:leading-[1.06]">
                  {page.heading}
                </h1>
              </div>
              <div className="max-w-2xl">
                <p className="text-xl leading-[1.5] text-pretty text-ink">
                  <Prose text={page.answer} card={card} />
                </p>
                <p className="mt-4 text-base text-ink-muted">
                  Updated <time dateTime={page.updated}>{longDate(page.updated)}</time>
                  {page.legal ? ". General information, not legal advice." : null}
                </p>
              </div>
            </div>
          </div>
        </header>

        <div className={`${SHELL} grid gap-x-16 gap-y-10 py-12 sm:py-16 lg:grid-cols-[14rem_minmax(0,1fr)]`}>
          <nav aria-label="On this page" className="lg:sticky lg:top-24 lg:self-start">
            <p className="text-base font-semibold text-ink">On this page</p>
            <ul className="mt-2 space-y-0.5 text-base">
              {page.sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="inline-block rounded-sm py-1 text-pretty text-ink-muted underline-offset-4 hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:outline-none touch:py-2.5"
                  >
                    {section.heading}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="max-w-[46rem] min-w-0 space-y-14">
            {aside}
            {page.sections.map((section) => (
              <Section key={section.id} section={section} card={card} />
            ))}
            {page.sources.length > 0 ? (
              <section id="sources" className="scroll-mt-24 border-t border-line pt-8">
                <h2 className="text-xl font-semibold text-ink">Where this comes from</h2>
                <ul className="mt-4 space-y-3 text-base text-ink-muted">
                  {page.sources.map((source) => (
                    <li key={source.href} className="text-pretty">
                      <a href={source.href} rel="noopener" className={INLINE_LINK}>
                        {source.label}
                      </a>
                      , read {longDate(source.read)}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </div>
      </article>

      {kind === "guides" ? null : <WorkedMonthBand card={card} />}
      {kind === "trades" ? <DialRulesBand /> : null}
      <NextReads links={page.related.map(nextRead)} />
      <ClosingCta line={page.closing} />
    </MarketingPage>
  );
}
