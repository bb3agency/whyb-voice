/**
 * The chrome and the rhythm every public marketing page shares.
 *
 * ## Why a component and not a route-group layout
 *
 * A Next layout would be the obvious answer and is the wrong one here for one measurable
 * reason: `tests/a11y.test.tsx` renders each `page.tsx` WITHOUT its layout (that is how
 * the App Router composes them, and how the rest of the suite renders screens). A layout
 * would therefore sweep eight marketing pages with no header, no navigation and no
 * footer — the exact parts where the keyboard and screen-reader barriers live. As a
 * component the chrome is part of the page under test.
 *
 * The second reason is smaller and still real: `/` would have to move into a route group
 * to share a layout with the rest, which renames the key every guard in this suite uses
 * for the homepage.
 *
 * ## What lives here
 *
 * The shell; the section scale and the call-to-action classes are `classes.ts`, ONE definition each.
 * They were local constants in `app/page.tsx` when there was one marketing page; eight
 * copies of `py-16 sm:py-20 lg:py-24` is precisely the drift CLAUDE.md's "one way per
 * problem" rule is about, and the one that falls behind is never the one you are editing.
 */

import { AppHostLink } from "@/components/marketing/appHostLink";
import type { ReactNode } from "react";
import Link from "next/link";

import { ArrowRight } from "lucide-react";

import { BrandLockup } from "@/components/brand";
import { TITLE } from "@/components/marketing/home/frame";
import { EmailLink } from "@/components/emailLink";
import { SkipLink } from "@/components/skipLink";
import { MAIN_CONTENT_ID } from "@/lib/mainContent";
import { LEGAL_DOCUMENTS } from "@/lib/legal";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { JOB_PAGES, PUBLIC_ROUTES } from "@/lib/site";
import { DocumentMark } from "@/lib/pageMark";

import { CTA_LABEL, CTA_PRIMARY, CTA_SECONDARY, NUDGE_ARROW, SHELL } from "./classes";
import { SmoothScroll } from "./motion";
import { NAV_ROUTES, SiteHeader } from "./siteHeader";

import "@/app/site.css";

/**
 * The small label above a band, in sentence case and the brand ink, with no rule, number or
 * letter-spacing. We do not number sections because a running "01 / 02" turns a page that
 * is scanned into one that pretends to be read in order (D-771), and the tracked capitals
 * and hairline were a second and third way of saying "label" that the size already said.
 */
export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="mb-2 text-base text-ink-muted print:break-after-avoid">{children}</p>;
}

/** The two doors of an interior page: start an account, or write to a person. */
export function PageActions({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 print:hidden ${className}`}>
      <AppHostLink href="/signup" className={CTA_PRIMARY}>
        {CTA_LABEL}
      </AppHostLink>
      <a href={`mailto:${SUPPORT_EMAIL}`} className={CTA_SECONDARY}>
        Write to us
      </a>
    </div>
  );
}

/**
 * The closing offer at the foot of every interior page: one line and the two doors, as on the
 * home page. `body` is for a page whose next step is its own.
 */
export function ClosingCta({ line, body }: { line: string; body?: string }) {
  return (
    <section className="border-t border-line print:hidden">
      <div
        className={`${SHELL} flex flex-col gap-6 py-12 lg:flex-row lg:items-center lg:justify-between lg:gap-12 lg:py-16`}
      >
        <div>
          <h2 className={`max-w-xl ${TITLE}`}>{line}</h2>
          {body ? <p className="mt-3 max-w-xl text-base leading-6 text-pretty text-ink-muted">{body}</p> : null}
        </div>
        <PageActions className="shrink-0" />
      </div>
    </section>
  );
}

/** The title of a `CARD_LINK`: its words, and the arrow at the far end of the first line. */
export function CardLinkTitle({
  as: Element = "span",
  className = "text-lg",
  children,
}: {
  as?: "h2" | "h3" | "span";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Element className={`flex items-start justify-between gap-3 font-emphasis wrap-anywhere text-ink ${className}`}>
      {children}
      <ArrowRight
        aria-hidden
        className={`${NUDGE_ARROW} mt-1.5 text-ink-faint group-hover:text-ink`}
      />
    </Element>
  );
}

/** The pages the footer offers beyond the header's, derived from `lib/site.footerLabel`. */
export const FOOTER_ROUTES: readonly { href: string; label: string }[] = PUBLIC_ROUTES.flatMap(
  (route) => (route.footerLabel ? [{ href: route.path, label: route.footerLabel }] : []),
);

const JOB_LINKS: readonly { href: string; label: string }[] = JOB_PAGES.map((job) => ({
  href: `/jobs/${job.slug}`,
  label: job.label,
}));

/** A heading over one column of the footer. */
const FOOTER_TITLE = "text-sm font-semibold text-ink";

/**
 * One column of the footer. `inline-block py-1` puts the 20px line in a 28px target, over WCAG
 * 2.2 SC 2.5.8's 24px; `touch:py-3` makes it the 44px a thumb needs.
 */
function FooterLinks({
  name,
  title = name,
  items,
}: {
  /** The landmark's name; "Site", because the header's own nav is already "Pages". */
  name: string;
  title?: string;
  items: readonly { href: string; label: string }[];
}) {
  return (
    <nav aria-label={name}>
      <h2 className={FOOTER_TITLE}>{title}</h2>
      <ul className="mt-2 text-sm">
        {items.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              className="inline-block rounded-sm py-1 text-pretty wrap-anywhere text-ink-muted underline-offset-4 transition-colors duration-(--duration-fast) ease-out hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:py-3 touch:min-h-11"
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * The footer: the site in four short columns, two by two on a phone.
 *
 * Every list is derived. The legal one comes from `LEGAL_DOCUMENTS` because a hand-written copy
 * is a second enumeration of the documents, and the footer is where a payment aggregator's
 * reviewer looks for them; the others come from `lib/site`, so a page added there is found from
 * every page.
 */
export function MarketingFooter() {
  return (
    <footer className="border-t border-line bg-surface print:hidden">
      <div className={`${SHELL} py-14 lg:py-20`}>
        <div className="grid grid-cols-1 gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
          <div>
            {/* The picture carries clear space at its left; the pull puts the drawing over the links. */}
            <Link
              href="/"
              className="-ml-2 inline-block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
            >
              <BrandLockup height={52} />
            </Link>
            <p className="mt-3 text-sm text-pretty text-ink-muted">
              AI phone agents for Indian businesses.
            </p>
            <EmailLink
              address={SUPPORT_EMAIL}
              className="mt-1 inline-block rounded-sm py-1 text-[length:min(0.875rem,6vw)] leading-5 wrap-anywhere text-ink underline underline-offset-4 hover:text-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:py-3 touch:min-h-11"
            />
          </div>
          <div className="grid grid-cols-1 gap-x-6 gap-y-8 min-[22.5rem]:grid-cols-2 md:grid-cols-4">
            <FooterLinks name="Site" title="The site" items={[{ href: "/", label: "Home" }, ...NAV_ROUTES]} />
            <FooterLinks name="Jobs" title="What it does" items={JOB_LINKS} />
            <FooterLinks name="More" items={FOOTER_ROUTES} />
            <nav aria-label="Legal">
              <h2 className={FOOTER_TITLE}>Legal</h2>
              <ul className="mt-2 text-sm">
                {LEGAL_DOCUMENTS.map((doc) => (
                  <li key={doc.slug}>
                    <Link
                      href={`/legal/${doc.slug}`}
                      className="inline-block rounded-sm py-1 text-pretty wrap-anywhere text-ink-muted underline-offset-4 transition-colors duration-(--duration-fast) ease-out hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:py-3 touch:min-h-11"
                    >
                      {doc.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </div>
      </div>
    </footer>
  );
}

/**
 * On paper a heading stays whole and with its text, a card moves to the next sheet instead of
 * being cut, and what is folded on a screen is open: paper has nothing to tap.
 */
const PRINTED =
  "print:block print:[&_:is(h1,h2,h3)]:break-inside-avoid print:[&_:is(h1,h2,h3)]:break-after-avoid print:[&_:is(.rounded-xl,.rounded-2xl)]:break-inside-avoid print:[&_details::details-content]:[content-visibility:visible] print:[&_summary_svg]:hidden";

/**
 * A whole marketing page: smooth scroll, the marketing visual layer, the header, a `<main>`
 * and the footer.
 *
 * `data-marketing-root` is what lets `globals.css` paint the marketing-only tokens without a rule
 * reaching the fixed app shells under /c and /admin, and `data-long` on the document lets it be as tall
 * as the page. The root is the OUTERMOST element, which is where the other rules look for it.
 */
export function MarketingPage({ children }: { children: ReactNode }) {
  return (
    // `SmoothScroll` renders a context provider and no element of its own, so the marketing
    // root below is still the outermost ELEMENT, which `publicLanding.test.tsx` requires.
    <SmoothScroll>
      <DocumentMark name="data-long" />
      <div data-marketing-root className={`flex min-h-dvh flex-col bg-surface text-ink ${PRINTED}`}>
        {/* The column fills the window, so a short page keeps its footer at the bottom. */}
        {/* At `xl` the header puts ten links ahead of the content on every page. */}
        <SkipLink />
        <SiteHeader />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 focus:outline-none">
          {children}
        </main>
        <MarketingFooter />
      </div>
    </SmoothScroll>
  );
}
