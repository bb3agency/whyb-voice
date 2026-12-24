import Link from "next/link";
import type { ReactNode } from "react";

import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { KeptWords } from "@/components/marketing/keptWords";
import { Details } from "@/components/marketing/details";
import { TRAY } from "@/components/marketing/home/frame";
import { INLINE_LINK, PILL_LINK } from "@/components/marketing/pageShell";
import { RulesScene } from "@/components/marketing/scenes/scenes";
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
}: {
  card: PublicRateCard | null;
  id?: string;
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
    <Chapter>
      <Band id={id} title={workedMonthTitle(month)}>
        {rows.length > 0 ? (
          <>
            <dl className={`${HOME.contentGap} grid grid-cols-1 ${HOME.itemGap} ${rows.length > 1 ? "lg:grid-cols-2" : "max-w-3xl"}`}>
              {rows.map((row) => (
                <div key={row.voice} className={HOME.panel}>
                  <dt className={`text-2xl leading-snug text-pretty text-ink tabular-nums`}>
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
export function DialRulesBand({ id = "rules" }: { id?: string }) {
  return (
    <Chapter>
      <Band
        id={id}
        title="What every call keeps to"
      >
        <div className={`${HOME.contentGap} grid gap-x-10 gap-y-6 lg:grid-cols-2 lg:items-start`}>
          <div className={`${TRAY} flex justify-center px-4 pt-8 pb-14 lg:order-last`}>
            <RulesScene />
          </div>
          <Details
            items={COMPLIANCE_INVARIANTS.map(({ title, body }) => {
              const source = lookup(RULE_SOURCES, title);
              return {
                key: title,
                name: title,
                words: (
                  <p>
                    <KeptWords text={body} />
                    {source ? (
                      <>
                        {" "}
                        <Link href={source.href} className={`${INLINE_LINK} whitespace-nowrap`}>
                          {source.label}, in full
                        </Link>
                      </>
                    ) : null}
                  </p>
                ),
              };
            })}
          />
        </div>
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
    <Chapter>
      <section id={id} lang="te" className="scroll-mt-28">
        <h2 className="max-w-4xl text-[1.75rem] leading-[1.3] font-normal text-balance text-ink sm:text-[2.125rem]">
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

/** Where a reader may go next: names only, one tap each. */
export function NextReads({
  id = "read-next",
  links,
}: {
  id?: string;
  links: readonly { href: string; title: string }[];
}) {
  return (
    <Chapter className="print:hidden">
      <section id={id} className="flex flex-col gap-4 py-8 lg:flex-row lg:gap-10">
        <h2 className="shrink-0 pt-1.5 text-base text-ink-muted">Read next</h2>
        <ul className="flex flex-wrap gap-1.5">
          {links.map((link) => (
            <li key={link.href}>
              <Link href={link.href} className={PILL_LINK}>
                {link.title}
              </Link>
            </li>
          ))}
        </ul>
      </section>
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
    <Details
      className="mt-6 max-w-4xl"
      items={items.map((item) => ({
        key: item.claim,
        name: item.claim,
        words: (
          <p>
            {item.how}
            {item.source ? (
              <>
                {" "}
                <Link href={item.source.href} className={INLINE_LINK}>
                  {item.source.label}
                </Link>
              </>
            ) : null}
          </p>
        ),
      }))}
    />
  );
}
