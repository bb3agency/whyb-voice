import Link from "next/link";

import { ArrowRight } from "lucide-react";

import { CARD_LINK, INLINE_LINK, NUDGE_ARROW } from "@/components/marketing/pageShell";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { BUSINESS_TYPE_COPY, CORE_FIELDS } from "@/lib/marketing/businessTypes";
import type { ContentPageCopy, IntegrationPageCopy } from "@/lib/marketing/content/types";

/** What an agent of this trade writes down before the owner changes a thing: the seed's own list. */
export function StartingFields({ vertical }: { vertical: string }) {
  const type = BUSINESS_TYPE_COPY.find((candidate) => candidate.key === vertical);
  if (type === undefined) throw new Error(`no business type ${vertical}`);
  return (
    <section id="starting-fields" className="scroll-mt-24 rounded-xl border border-line bg-surface p-5 sm:p-7">
      <h2 className="text-xl font-semibold text-balance text-ink">What it writes down from the first call</h2>
      <p className="mt-2 text-lg text-pretty text-ink-muted">
        Choose “{type.label}” when you sign up and the agent starts with these. Change any of them.
      </p>
      <ul className="mt-5 flex flex-wrap gap-2">
        {[...type.fields, ...CORE_FIELDS].map((field) => (
          <li key={field} className="rounded-lg border border-line bg-surface-muted px-3 py-1.5 text-base font-medium text-ink">
            {field}
          </li>
        ))}
      </ul>
      <p className="mt-5 text-base text-ink-muted">
        <Link href="/business-types" className={INLINE_LINK}>
          Every kind of business, and its list
        </Link>
      </p>
    </section>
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
    <ul className="grid gap-3 sm:grid-cols-2">
      {pages.map((page) => {
        // A person scanning integrations looks for the service's name, not our headline.
        const { title, body, logo } =
          "service" in page
            ? { title: page.service, body: page.does, logo: page.logo }
            : { title: page.heading, body: page.description, logo: null };
        return (
          <li key={page.slug}>
            <Link href={`${base}/${page.slug}`} className={`${CARD_LINK} h-full`}>
              <span className="flex items-start justify-between gap-2 text-lg font-semibold text-balance text-ink">
                <span className="flex items-center gap-2.5">
                  {logo ? <ServiceLogo service={logo} className="h-6 w-6 shrink-0" /> : null}
                  {title}
                </span>
                <ArrowRight aria-hidden className={`${NUDGE_ARROW} mt-1.5 text-ink-faint`} />
              </span>
              <span className="mt-1.5 text-base text-pretty text-ink-muted">{body}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
