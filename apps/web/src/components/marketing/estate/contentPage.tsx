import type { Metadata } from "next";
import Link from "next/link";
import { StackedName } from "@/components/marketing/estate/stackedName";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { ChevronDown } from "lucide-react";

import { FOLD_MARK } from "@/components/marketing/fold";
import { OpenFromHash } from "@/components/marketing/openFromHash";
import { NextReads } from "@/components/marketing/estate/blocks";
import { ClosingCta, INLINE_LINK, MarketingPage, SHELL } from "@/components/marketing/pageShell";
import { JsonLd } from "@/components/structuredData";
import { KeptWords } from "@/components/marketing/keptWords";
import { ScrollRegion } from "@/components/ui";
import { fetchPublicRateCard, type PublicRateCard } from "@/lib/api/rateCard";
import { CONTENT_BY_PATH, CONTENT_KINDS, contentPath, type ContentKind } from "@/lib/marketing/content";
import { fillTokens, inlineParts } from "@/lib/marketing/content/fill";
import type { ContentBlock, ContentPageCopy, ContentSection } from "@/lib/marketing/content/types";
import { contentShareImage, NOT_FOUND_METADATA, publicPageMetadata, SITE_NAME } from "@/lib/seo/metadata";
import { contentJsonLd } from "@/lib/seo/structuredData";

/** The one renderer behind `/guides/*`, `/industries/*` and `/integrations/*` (D-1180). */

export function contentMetadata(kind: ContentKind, page: ContentPageCopy | undefined): Metadata {
  if (page === undefined) return NOT_FOUND_METADATA;
  return publicPageMetadata({
    path: contentPath(kind, page.slug),
    title: `${page.title} — ${SITE_NAME}`,
    description: page.description,
    image: contentShareImage(contentPath(kind, page.slug), page.heading),
    article: kind === "guides" ? { published: page.published, updated: page.updated } : undefined,
  });
}

/** "23 December 2026", from a `YYYY-MM-DD` that is a day and not an instant. */
export function longDate(day: string): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** Prose with its links, its code and the live prices in place. */
export function Prose({ text, card }: { text: string; card: PublicRateCard | null }) {
  return (
    <>
      {inlineParts(fillTokens(text, card)).map((part, index) =>
        part.code ? (
          <code key={index} className="font-mono text-base wrap-anywhere [font-variant-ligatures:none]">
            <KeptWords text={part.text} />
          </code>
        ) : part.href === undefined ? (
          <KeptWords key={index} text={part.text} />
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

/** A line of prose is about 70 letters; a table beside it takes the whole column. */
const MEASURE = "max-w-[38rem]";
const PROSE = `${MEASURE} text-lg leading-[1.7] text-pretty text-ink`;

/** A cell that is one figure lines up by its units; one that is a time or a date stays on a line. */
const FIGURE = /^₹?\d[\d,.]*%?$/;
const ONE_LINE = /^(?=.{1,16}$)(?:\d[\d,.]* ?[a-z]+(?: \d+ ?[a-z]+)*|\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)$/i;

function cellLook(rows: readonly (readonly string[])[], column: number, cell: string): string {
  if (column > 0 && rows.every((row) => row[column] === "" || FIGURE.test(row[column]!)))
    return "tabular-nums sm:text-right";
  return ONE_LINE.test(cell) ? "whitespace-nowrap" : "";
}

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
    <figure className="max-w-[46rem] overflow-hidden rounded-2xl border border-line bg-app">
      <figcaption className="border-b border-line bg-surface-muted px-4 py-3 text-base text-balance text-ink-muted sm:px-5">
        {caption}
      </figcaption>
      <dl className="flex flex-col gap-y-1.5 p-4 sm:p-6">
        {lines.map((line, index) => {
          const answering = line.who === answerer(lines);
          const goesOn = index > 0 && lines[index - 1].who === line.who;
          return (
            <div
              key={index}
              className={`flex max-w-[88%] flex-col print:break-inside-avoid ${goesOn ? "" : "not-first:mt-4"} ${answering ? "items-start self-start" : "items-end self-end"}`}
            >
              <dt className={goesOn ? "sr-only" : "mb-1 px-1 text-base font-semibold text-ink-muted"}>{line.who}</dt>
              <dd
                className={`rounded-2xl px-4 py-2.5 text-lg leading-[1.5] text-pretty wrap-anywhere text-ink ${
                  answering ? "rounded-tl-md bg-brand-soft" : "rounded-tr-md border border-line bg-app"
                }`}
              >
                <Prose text={line.says} card={null} />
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
            <li key={step.title} className="flex gap-x-4 print:break-inside-avoid">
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
            <caption className="max-sm:block max-sm:border-b max-sm:border-line px-4 pt-4 pb-3 text-left text-base font-semibold text-balance text-ink sm:px-5">
              {block.caption}
            </caption>
            <thead className="border-y border-line bg-surface-muted text-ink-muted max-sm:sr-only">
              <tr role="row">
                {block.head.map((cell, index) => (
                  <th
                    key={cell}
                    role="columnheader"
                    scope="col"
                    className={`px-4 py-3 font-semibold sm:px-5 ${cellLook(block.rows, index, "")}`}
                  >
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line max-sm:block">
              {block.rows.map((row) => (
                <tr key={row[0]} role="row" className="max-sm:block max-sm:px-4 max-sm:py-4 print:break-inside-avoid">
                  {row.map((cell, index) =>
                    index === 0 ? (
                      <th
                        key={index}
                        role="rowheader"
                        scope="row"
                        className={`align-top font-semibold text-ink max-sm:block sm:px-5 sm:py-3.5 ${cellLook(block.rows, 0, cell)}`}
                      >
                        <Prose text={cell} card={card} />
                      </th>
                    ) : (
                      <td
                        key={index}
                        // eslint-disable-next-line jsx-a11y/no-interactive-element-to-noninteractive-role -- a stacked cell is no longer a cell unless it says so
                        role="cell"
                        className={`align-top text-pretty text-ink-muted max-sm:mt-2 sm:px-5 sm:py-3.5 ${cell === "" ? "max-sm:hidden" : "max-sm:block"} ${cellLook(block.rows, index, cell)}`}
                      >
                        <StackedName>{block.head[index] ?? ""}</StackedName>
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
        <div className="max-w-[46rem] rounded-xl bg-brand-soft/60 p-5 sm:p-6 print:break-inside-avoid">
          <p className="text-lg font-semibold text-balance text-ink">{block.title}</p>
          <p className={`mt-1.5 ${PROSE}`}>
            <Prose text={block.text} card={card} />
          </p>
        </div>
      );
  }
}

/**
 * The parts of a page, folded under their own headings: the headings are the contents list, and
 * a reader opens the one they came for. The answer above them is whole without any of it.
 */
function Sections({
  sections,
  sources,
  card,
}: {
  sections: readonly ContentSection[];
  sources: ReactNode;
  card: PublicRateCard | null;
}) {
  return (
    <div className="divide-y divide-line">
      {sections.map((section) => (
        <Fold key={section.id} id={section.id} heading={section.heading}>
          {section.blocks.map((block, at) => (
            <Block key={at} block={block} card={card} />
          ))}
        </Fold>
      ))}
      {sources}
    </div>
  );
}

function Fold({
  id,
  heading,
  children,
}: {
  id: string;
  heading: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20">
      <details className="group/fold">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-6 rounded-sm py-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong sm:py-6 [&::-webkit-details-marker]:hidden print:break-after-avoid">
          <h2 className="text-xl leading-snug text-balance text-ink sm:text-2xl">{heading}</h2>
          <ChevronDown aria-hidden className={`${FOLD_MARK} size-5 text-ink-faint`} />
        </summary>
        <div className="space-y-6 pb-10">{children}</div>
      </details>
    </section>
  );
}

/** Where a page sits: the same trail its `BreadcrumbList` states, the page itself last. */
export function Breadcrumb({
  trail,
  here,
}: {
  trail: readonly { href: string; label: string }[];
  here: string;
}) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-2 text-base text-ink-muted">
        {trail.map((step) => (
          <li key={step.href} className="flex items-center gap-x-2">
            <Link
              href={step.href}
              className="-mx-2 inline-block rounded-sm px-2 py-1 underline-offset-4 hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:outline-none touch:py-2.5"
            >
              {step.label}
            </Link>
            <span aria-hidden>/</span>
          </li>
        ))}
        <li aria-current="page" className="min-w-0 text-pretty">
          {here}
        </li>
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

/** The last step of the trail: the page's own name where it has a short one. */
function shortName(page: ContentPageCopy): string {
  if ("service" in page) return String(page.service);
  return "name" in page ? String(page.name) : page.heading;
}

const SOURCES_HEADING = "Where this comes from";

/** Under the closing line: what a reader of this kind of page does next. */
function closingBody(kind: ContentKind, page: ContentPageCopy): string {
  const name = "name" in page ? String(page.name) : "";
  switch (kind) {
    case "guides":
      return "Get an account and have an agent ring your own phone, or write to us with the question this page left open.";
    case "trades":
      return "Pick your trade when you sign up. The agent starts with the list above, and you change its questions before a customer hears one.";
    case "integrations":
      return "Hear the agent on your own phone first. Then set this connection up, and try it once before a customer’s call depends on it.";
    case "places":
      return `Have the agent ring your own phone in Telugu first. A caller in ${name} hears it only after you approve it.`;
  }
}

export async function ContentPage({
  kind,
  page,
  mark,
  scene,
  aside,
}: {
  kind: ContentKind;
  page: ContentPageCopy | undefined;
  /** The picture beside the answer. */
  scene?: ReactNode;
  /** The service's own icon beside the heading, on an integration page. */
  mark?: ReactNode;
  /** What only this kind of page carries, between the answer and the sections. */
  aside?: { readonly id: string; readonly heading: string; readonly body: ReactNode };
}) {
  if (page === undefined) notFound();
  const card = await fetchPublicRateCard();
  const hub = CONTENT_KINDS[kind];
  const path = contentPath(kind, page.slug);
  return (
    <MarketingPage>
      <JsonLd graph={contentJsonLd({ kind, hub, path, page })} />
      <article lang="en-IN">
        <header>
          <div className={`${SHELL} px-0! sm:px-0!`}>
            <div className={`grid grid-cols-1 ${scene ? "lg:min-h-[32rem] lg:grid-cols-2" : ""}`}>
              <div className="flex flex-col px-4 pt-6 pb-8 sm:px-8 lg:pb-12">
                <Breadcrumb
                  trail={[{ href: "/", label: "Home" }, { href: hub.base, label: hub.label }]}
                  here={shortName(page)}
                />
                <div className={scene ? "mt-10 lg:mt-auto lg:pt-16" : "mt-10 lg:mt-16"}>
                  {mark}
                  <h1 className="max-w-3xl text-[length:clamp(1.875rem,8vw,2.5rem)] leading-[1.1] font-normal tracking-[-0.02em] text-balance text-ink lg:text-[2.75rem]">
                    {page.heading}
                  </h1>
                  <p className="mt-4 max-w-2xl text-lg leading-7 text-pretty text-ink">
                    <Prose text={page.answer} card={card} />
                  </p>
                  <p className="mt-3 text-base text-ink-muted">
                    Updated <time dateTime={page.updated}>{longDate(page.updated)}</time>
                    {page.legal ? ". General information, not legal advice." : null}
                  </p>
                </div>
              </div>
              {scene ? (
                <div className="flex items-center justify-center border-line bg-app px-4 pt-10 pb-16 max-lg:border-t sm:px-8">
                  {scene}
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <div className="border-t border-line">
          <div className={`${SHELL} pt-4 pb-8 lg:pt-8`}>
            <OpenFromHash />
            {aside ? <div className="py-6">{aside.body}</div> : null}
            <Sections
              sections={page.sections}
              card={card}
              sources={
                page.sources.length > 0 ? (
                  <Fold id="sources" heading={SOURCES_HEADING}>
                    <ul className="space-y-3 text-base text-ink-muted">
                      {page.sources.map((source) => (
                        <li key={source.href} className="text-pretty">
                          <a href={source.href} rel="noopener" className={INLINE_LINK}>
                            {source.label}
                          </a>
                          , read {longDate(source.read)}
                        </li>
                      ))}
                    </ul>
                  </Fold>
                ) : null
              }
            />
          </div>
        </div>
      </article>

      <NextReads links={page.related.map(nextRead)} />
      <ClosingCta line={page.closing} body={closingBody(kind, page)} />
    </MarketingPage>
  );
}
