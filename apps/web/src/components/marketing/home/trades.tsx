import Link from "next/link";

import { TRADES } from "@/lib/marketing/content";
import { TRADE_PAGES } from "@/lib/site";

import { Head, NAME, Section, WORDS } from "./frame";

/** What each trade's agent does, in the sentence its own page opens on, so the two cannot differ. */
const DOES = new Map(TRADES.map(({ slug, answer }) => [slug, answer]));

/** Who it is for, as doors: each trade has a page of its own with its questions and its script. */
export function Trades() {
  return (
    <Section id="trades">
      <Head title="Made for your business">It asks what your business needs to know, and writes it down.</Head>
      {/* On a phone, one row moved with a thumb; every item is a link, so the keyboard reaches it. */}
      <ul className="border-t border-line max-sm:flex max-sm:overflow-x-auto max-sm:[scrollbar-width:none] sm:grid sm:grid-cols-2 lg:grid-cols-4 [&::-webkit-scrollbar]:hidden">
        {TRADE_PAGES.map(({ slug, label }) => (
          <li key={slug} className="border-line max-sm:w-60 max-sm:shrink-0 max-sm:border-r max-sm:last:border-r-0 sm:nth-[n+3]:border-t sm:odd:border-r lg:border-r lg:nth-[4n]:border-r-0 lg:nth-[4n+1]:*:pl-8 lg:nth-[n+3]:border-t-0 lg:nth-[n+5]:border-t">
            <Link
              href={`/industries/${slug}`}
              className="group flex h-full flex-col px-4 py-6 transition-colors duration-(--duration-fast) ease-out hover:bg-app focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-inset sm:px-8 lg:px-6 lg:py-7"
            >
              <h3 className={`${NAME} group-hover:text-brand-strong`}>{label}</h3>
              <p className={`${WORDS} mt-1`}>{DOES.get(slug)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
