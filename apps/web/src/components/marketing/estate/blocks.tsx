import Link from "next/link";
import type { ReactNode } from "react";

import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { KeptWords } from "@/components/marketing/keptWords";
import { CARD_LINK, CardLinkTitle, INLINE_LINK } from "@/components/marketing/pageShell";
import { tierLabel, headlineVoice, type PublicRateCard } from "@/lib/api/rateCard";
import { lookup } from "@/lib/lookup";
import { COMPLIANCE_INVARIANTS } from "@/lib/marketing/compliance";
import { WORKED_MONTH_CAVEAT, workedMonthRows, workedMonthTitle } from "@/lib/workedMonth";

/**
 * The blocks the content pages, the compare pages and the sales sheet share (W11.2, W11.3,
 * W11.7). Each one restates nothing: the worked month is the server's (`worked_month` on the
 * public rate card), the four dial rules are `lib/marketing/compliance` verbatim, and every
 * legal sentence is a link to the document that says it.
 */

/** A month priced from the live card, or a pointer to `/pricing` when the card is unavailable. */
export function WorkedMonthBand({
  card,
  id = "worked-month",
  tone = "raised",
}: {
  card: PublicRateCard | null;
  id?: string;
  tone?: "app" | "raised";
}) {
  const month = card?.worked_month ?? null;
  const rows =
    card !== null && month
      ? workedMonthRows(month, headlineVoice(card), {
          clear: tierLabel(card, "clear"),
          studio: tierLabel(card, "studio"),
        })
      : [];
  return (
    <Chapter tone={tone}>
      <Band id={id} eyebrow="What a month costs" title={workedMonthTitle(month)}>
        {rows.length > 0 ? (
          <>
            <dl className={`${HOME.contentGap} grid grid-cols-1 ${HOME.itemGap} ${rows.length > 1 ? "max-w-5xl lg:grid-cols-2" : "max-w-3xl"}`}>
              {rows.map((row) => (
                <div key={row.voice} className={HOME.panel}>
                  <dt className={`${HOME.itemTitle} font-semibold text-pretty text-ink tabular-nums`}>
                    {row.headline}
                  </dt>
                  <dd className={`mt-2 text-pretty text-ink-muted tabular-nums ${HOME.bodySm}`}>
                    {row.breakdown}
                  </dd>
                </div>
              ))}
            </dl>
            <p className={`mt-6 max-w-3xl text-pretty text-ink-muted ${HOME.bodySm}`}>
              {WORKED_MONTH_CAVEAT} There is no GST on top.{" "}
              <Link href="/pricing" className={INLINE_LINK}>
                The whole rate card
              </Link>
              .
            </p>
          </>
        ) : (
          <p className={`${HOME.ledeGap} max-w-3xl text-pretty text-ink-muted ${HOME.body}`}>
            The rate card could not be loaded just now, so this page shows no price rather than
            an old one.{" "}
            <Link href="/pricing" className={INLINE_LINK}>
              See the pricing page
            </Link>
            .
          </p>
        )}
      </Band>
    </Chapter>
  );
}

/** Where each rule is written down: a section of a published legal document. */
const RULE_SOURCES: Record<string, { href: string; label: string }> = {
  "9am to 9pm, always": { href: "/legal/acceptable-use#hours", label: "Calling hours" },
  "Do-not-call is checked first": { href: "/legal/acceptable-use#dnd", label: "Do-not-call" },
  "It never denies being an AI": { href: "/legal/acceptable-use#disclosure", label: "Disclosure" },
  "Recordings are kept for at least 90 days": { href: "/legal/privacy#retention", label: "Retention" },
};

/** The four rules every call keeps, each linked to the document that states it. */
export function DialRulesBand({ id = "rules", tone = "app" }: { id?: string; tone?: "app" | "raised" }) {
  return (
    <Chapter tone={tone}>
      <Band
        id={id}
        eyebrow="The rules"
        title="What every call keeps to"
        lede="These hold whatever you set up, and the legal documents say them in full."
      >
        <dl className={`${HOME.contentGap} grid ${HOME.itemGap} md:grid-cols-2`}>
          {COMPLIANCE_INVARIANTS.map(({ title, body }) => {
            const source = lookup(RULE_SOURCES, title);
            return (
              <div key={title} className={HOME.panel}>
                <dt className={`${HOME.itemTitle} font-semibold text-balance text-ink`}>{title}</dt>
                <dd className={`mt-2 text-pretty text-ink-muted ${HOME.bodySm}`}>
                  <KeptWords text={body} />
                  {source ? (
                    <>
                      {" "}
                      <Link href={source.href} className={`${INLINE_LINK} whitespace-nowrap`}>
                        {source.label}, in full
                      </Link>
                    </>
                  ) : null}
                </dd>
              </div>
            );
          })}
        </dl>
      </Band>
    </Chapter>
  );
}

/**
 * A section in Telugu, written by the founder (no machine translation). A page carries one
 * only once its text exists; until then nothing is rendered, not a placeholder.
 */
export interface TeluguCopy {
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

export function TeluguBand({ id, copy }: { id: string; copy: TeluguCopy | null }) {
  if (copy === null) return null;
  return (
    <Chapter tone="brand">
      <section id={id} lang="te" className="scroll-mt-28">
        <h2 className="max-w-4xl text-[1.875rem] leading-[1.25] font-semibold text-balance text-ink sm:text-[2.5rem]">
          {copy.heading}
        </h2>
        <div className={`${HOME.ledeGap} max-w-3xl space-y-4 text-pretty text-ink ${HOME.body}`}>
          {copy.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </section>
    </Chapter>
  );
}

/** A row of onward links, for the bottom of a content page. */
export function NextReads({
  id = "read-next",
  links,
  tone = "app",
}: {
  id?: string;
  tone?: "app" | "raised";
  links: readonly { href: string; title: string; body: string }[];
}) {
  return (
    <Chapter tone={tone} className="print:hidden">
      <Band id={id} eyebrow="Read next" title="Where to go from here">
        <ul className={`${HOME.contentGap} grid gap-4 sm:grid-cols-2`}>
          {links.map((link) => (
            <li key={link.href} className="sm:last:odd:col-span-full">
              <Link href={link.href} className={CARD_LINK}>
                <CardLinkTitle>{link.title}</CardLinkTitle>
                <span className="mt-1.5 text-base text-pretty text-ink-muted">
                  <KeptWords text={link.body} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Band>
    </Chapter>
  );
}

/** A claim beside how it is kept and where it is written down: the trust and sales pages. */
export interface Kept {
  readonly claim: string;
  readonly how: ReactNode;
  readonly source?: { readonly href: string; readonly label: string };
}

export function KeptList({ items }: { items: readonly Kept[] }) {
  return (
    <dl className={`${HOME.contentGap} divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface`}>
      {items.map((item) => (
        <div key={item.claim} className="grid gap-2 p-5 sm:p-7 lg:grid-cols-[1fr_1.4fr] lg:gap-10">
          <dt className={`${HOME.itemTitle} font-semibold text-balance text-ink`}>{item.claim}</dt>
          <dd className={`text-pretty text-ink-muted ${HOME.bodySm}`}>
            {item.how}
            {item.source ? (
              <>
                {" "}
                <Link href={item.source.href} className={INLINE_LINK}>
                  {item.source.label}
                </Link>
              </>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
