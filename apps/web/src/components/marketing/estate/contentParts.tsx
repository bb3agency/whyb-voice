import Link from "next/link";

import { Braces, FileText, Inbox, type LucideIcon } from "lucide-react";

import { CARD_LINK, FILL_ROW_2, INLINE_LINK } from "@/components/marketing/classes";
import { CardLinkTitle } from "@/components/marketing/pageShell";
import { KeptWords } from "@/components/marketing/keptWords";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { lookup } from "@/lib/lookup";
import { BUSINESS_TYPE_COPY, CORE_FIELDS } from "@/lib/marketing/businessTypes";
import type { ContentPageCopy, IntegrationPageCopy } from "@/lib/marketing/content/types";

/** The section's address and heading, for the page and its "On this page" list. */
export const STARTING_FIELDS = {
  id: "starting-fields",
  heading: "What it writes down",
} as const;

/** The trade's own word for a detail every lead carries. "Preferred slot" is its preferred time. */
const SAID_BY_THE_TRADE: Record<string, RegExp> = {
  "What they want": /reason|service|product|booking|policy type|course|vehicle type/i,
  "Preferred time": /slot|date|demo|visit/i,
};

function startingFields(own: readonly string[]): string[] {
  const shared = CORE_FIELDS.filter((field) => {
    const same = lookup(SAID_BY_THE_TRADE, field);
    return same === undefined || !own.some((mine) => same.test(mine));
  });
  return [...own, ...shared];
}

/** The first things a trade's agent notes, for its picture. */
export function firstNoted(vertical: string): readonly (readonly [string])[] {
  const type = BUSINESS_TYPE_COPY.find((candidate) => candidate.key === vertical);
  return (type?.fields ?? []).slice(0, 4).map((field) => [field] as const);
}

/** What an agent of this trade writes down before the owner changes a thing: the seed's own list. */
export function StartingFields({ vertical }: { vertical: string }) {
  const type = BUSINESS_TYPE_COPY.find((candidate) => candidate.key === vertical);
  if (type === undefined) throw new Error(`no business type ${vertical}`);
  return (
    <section id={STARTING_FIELDS.id} className="max-w-[46rem] scroll-mt-28 rounded-2xl border border-line bg-app p-5 sm:p-7">
      <h2 className="text-xl text-balance text-ink">{STARTING_FIELDS.heading}</h2>
      <p className="mt-2 text-lg text-pretty text-ink-muted">
        Choose “{type.label}” when you sign up. You can change this list.
      </p>
      <ul className="mt-5 flex flex-wrap gap-2">
        {startingFields(type.fields).map((field) => (
          <li key={field} className="rounded-full border border-line bg-surface px-3 py-1 text-base text-ink">
            {field}
          </li>
        ))}
      </ul>
      <p className="mt-5 text-base text-ink-muted">
        <Link href="/business-types" className={`${INLINE_LINK} touch:inline-block touch:min-h-11 touch:py-3`}>
          See every business type
        </Link>
      </p>
    </section>
  );
}

/** What a service that has no icon of its own is, by its page. */
const PLAIN_MARKS: Record<string, LucideIcon> = {
  "website-forms": FileText,
  "your-own-api": Braces,
};

/** A service's icon in one box, so a white file, a round one and a missing one stand alike. */
export function ServiceMark({ page, className }: { page: IntegrationPageCopy; className: string }) {
  const Plain = lookup(PLAIN_MARKS, page.slug) ?? Inbox;
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center border border-line bg-surface ${className}`}
    >
      {page.logo ? (
        <ServiceLogo service={page.logo} className="h-3/5 w-3/5" />
      ) : (
        <Plain className="h-1/2 w-1/2 text-ink-muted" strokeWidth={1.75} />
      )}
    </span>
  );
}

/** The cards an index page lists its pages with. */
export function PageCards({
  base,
  pages,
}: {
  base: string;
  pages: readonly (ContentPageCopy | IntegrationPageCopy)[];
}) {
  return (
    <ul className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${FILL_ROW_2}`}>
      {pages.map((page) => {
        // A person scanning integrations looks for the service's name, not our headline.
        const { title, body, mark } =
          "service" in page
            ? {
                title: page.service,
                body: page.does,
                mark: <ServiceMark page={page} className="h-9 w-9 rounded-lg" />,
              }
            : { title: page.heading, body: null, mark: null };
        return (
          <li key={page.slug} className="min-w-0">
            <Link href={`${base}/${page.slug}`} className={`${CARD_LINK} h-full`}>
              <CardLinkTitle>
                <span className="flex min-w-0 items-center gap-2.5">
                  {mark}
                  <span className="min-w-0">
                    <KeptWords text={title} />
                  </span>
                </span>
              </CardLinkTitle>{" "}
              {body ? (
                <span className="mt-1.5 text-base text-pretty text-ink-muted">
                  <KeptWords text={body} />
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
