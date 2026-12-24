import Link from "next/link";

import { TRADE_PAGES } from "@/lib/site";

import { Section } from "./frame";

/** Who it is for, as doors: each trade has a page of its own with its questions and its script. */
export function Trades() {
  return (
    <Section id="trades" className="flex flex-col gap-3 px-4 py-6 sm:px-8 lg:flex-row lg:items-center lg:gap-8 lg:px-12">
      <h2 className="shrink-0 text-base text-ink-muted">Made for</h2>
      {/* On a phone, one row moved with a thumb; every item is a link, so the keyboard reaches it. */}
      <ul className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
        {TRADE_PAGES.map(({ slug, label }) => (
          <li key={slug}>
            <Link
              href={`/industries/${slug}`}
              className="press inline-flex min-h-9 items-center whitespace-nowrap rounded-full border border-line px-3.5 text-base text-ink hover:border-ink/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
