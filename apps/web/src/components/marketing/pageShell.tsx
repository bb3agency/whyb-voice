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
 * The shell, the section scale and the call-to-action classes — ONE definition each.
 * They were local constants in `app/page.tsx` when there was one marketing page; eight
 * copies of `py-16 sm:py-20 lg:py-24` is precisely the drift CLAUDE.md's "one way per
 * problem" rule is about, and the one that falls behind is never the one you are editing.
 */

import { AppHostLink } from "@/components/marketing/appHostLink";
import type { ReactNode } from "react";
import Link from "next/link";

import { ArrowRight } from "lucide-react";

import { BrandLockup } from "@/components/brand";
import { EmailLink } from "@/components/emailLink";
import { LookMarker } from "@/components/lookMarker";
import { SkipLink } from "@/components/ui";
import { MAIN_CONTENT_ID } from "@/lib/mainContent";
import { LEGAL_DOCUMENTS } from "@/lib/legal";
import { SIGNUP_CONTACT_EMAIL } from "@/lib/signupConfig";
import { JOB_PAGES, PUBLIC_ROUTES } from "@/lib/site";

import { SmoothScroll } from "./motion";
import { NAV_ROUTES, SiteHeader } from "./siteHeader";

/**
 * The content column. The steps are deliberately small (1152 → 1280 → 1440): past roughly
 * 75 characters a line gets hard to track back from, which is why the paragraphs inside
 * keep their own `max-w-2xl` regardless of what this does.
 */
export const SHELL =
  "mx-auto w-full max-w-6xl px-5 sm:px-6 xl:max-w-7xl 2xl:max-w-[90rem]";

/** A band's vertical rhythm, the same on every public page. It steps down on a phone. */
export const SECTION = "py-16 sm:py-24 lg:py-32 print:py-8";

/** The heading of a section, at the one size every interior page uses. */
export const SECTION_TITLE =
  "max-w-4xl text-[1.875rem] leading-[1.12] font-semibold tracking-tight text-balance text-ink sm:text-[2.5rem] sm:leading-[1.08]";

/** The sentence or two under a section heading. */
export const SECTION_LEDE = "mt-4 max-w-2xl text-lg text-pretty text-ink-muted";

/**
 * A card. 20px of padding on a phone rather than 24px, for `tests/responsive.test.ts`'s
 * reason: inside a `px-5` shell, a flat `p-6` spends 88px of a 360px viewport on gutter
 * before any words.
 */
export const CARD = "rounded-xl border border-line bg-surface p-5 sm:p-6";

/**
 * ONE DOOR, ONE NAME FOR IT.
 *
 * `/signup` used to be reached under four different labels, which is CLAUDE.md's "two ways
 * of doing one thing" defect on a surface where it also costs conversion: a reader cannot
 * tell whether four buttons are four things or one. The label is the founder's decision of
 * 5 Sep 2026 (it displaced the same morning's "See how it works", which survives as the
 * hero's secondary). "Create a workspace" is banned outright — it names a noun a
 * first-time visitor does not have and would not want. Sentence case follows GOV.UK's
 * button guidance, "write button text in sentence case, describing the action it performs"
 * (alphagov/govuk-design-system `main`, `src/components/button/index.md`, read 1 Sep 2026).
 */
export const CTA_LABEL = "Get started";

/**
 * 16px, not the console's 14px: body copy here is 18–20px, and the one thing a page asks for
 * must not be the smallest type in its block. Its border is clear so it stands exactly as
 * tall as `CTA_SECONDARY` beside it.
 */
export const CTA_PRIMARY =
  "group press inline-flex min-h-11 items-center gap-2 rounded-full border border-transparent bg-action px-5 py-2 text-base font-emphasis text-on-action hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app";

export const CTA_SECONDARY =
  "press inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-5 py-2 text-base font-emphasis text-ink hover:border-brand-strong/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app";

/**
 * The arrow inside a call to action or a card link, which nudges toward where the link
 * goes when its `group` is hovered. `transition-transform` alone, so the nudge never
 * inherits the colour timing of the control around it.
 */
export const NUDGE_ARROW =
  "h-4 w-4 shrink-0 transition-transform duration-(--duration-fast) ease-out group-hover:translate-x-0.5";

/**
 * A pill link in an "On this page" row or a list of documents. Its own tap-target floor,
 * because at `text-sm` with `py-2` the pill is 36px — short of the 44px a thumb needs.
 */
export const PILL_LINK =
  "press inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-semibold text-ink-muted hover:border-brand-strong/60 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app touch:min-h-11";

/**
 * A whole card that is one link. No `press` scale: a card-sized surface shrinking reads as
 * the grid wobbling, so the press is a tint and the hover is a lift in shadow.
 */
export const CARD_LINK =
  "group flex h-full flex-col rounded-xl border border-line bg-surface p-5 transition-[border-color,background-color] duration-(--duration-base) ease-out hover:border-brand-strong/60 active:bg-brand-soft/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app";

/** An inline link in body copy, in one place so eight pages cannot spell it eight ways. */
export const INLINE_LINK =
  "rounded-sm font-semibold text-brand-strong underline underline-offset-2 transition-colors duration-(--duration-fast) ease-out hover:text-brand-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong dark:text-brand-bright dark:hover:text-brand-bright";

/**
 * The small label above a band, in sentence case and the brand ink, with no rule, number or
 * letter-spacing. We do not number sections because a running "01 / 02" turns a page that
 * is scanned into one that pretends to be read in order (D-771), and the tracked capitals
 * and hairline were a second and third way of saying "label" that the size already said.
 */
export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-sm font-semibold text-brand-strong dark:text-brand-bright print:break-after-avoid">{children}</p>;
}

/** The two doors of an interior page: start an account, or write to a person. */
export function PageActions({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-3 print:hidden ${className}`}>
      <AppHostLink href="/signup" className={CTA_PRIMARY}>
        {CTA_LABEL}
        <ArrowRight aria-hidden className={NUDGE_ARROW} />
      </AppHostLink>
      {/* Only when there is an address to give: an invented one bounces. */}
      {SIGNUP_CONTACT_EMAIL ? (
        <a href={`mailto:${SIGNUP_CONTACT_EMAIL}`} className={CTA_SECONDARY}>
          Write to us
        </a>
      ) : null}
    </div>
  );
}

/**
 * The closing offer at the foot of every interior page: the page's own heading, one line on
 * what to do next (`body`), and the two doors. The heading often invites a question, so the
 * way to ask one stands beside the way to start.
 *
 * The default `body` holds two shipped facts: a person approves what the agent may say
 * (`agents/service.publish_agent`), and a campaign is a draft until somebody launches it.
 */
export function ClosingCta({
  line,
  body = "Tell us what your callers ring about and what you need written down about each one. You approve the agent before it goes live, and nothing calls a customer until you launch it.",
  tone = "app",
}: {
  line: string;
  body?: string;
  /** The ground it stands on: the other one than the band above it. */
  tone?: "app" | "raised";
}) {
  return (
    <section className={`border-t border-line print:hidden ${tone === "raised" ? "bg-surface" : ""}`}>
      <div className={`${SHELL} ${SECTION}`}>
        <div className="rounded-xl border border-line bg-surface p-6 sm:p-10">
          <h2 className="max-w-3xl text-2xl font-semibold tracking-tight text-balance text-ink sm:text-3xl lg:text-4xl">
            {line}
          </h2>
          <p className="mt-4 max-w-2xl text-base text-pretty text-ink-muted sm:text-lg">{body}</p>
          <PageActions className="mt-7" />
        </div>
      </div>
    </section>
  );
}

/** A grid of cards whose last row would have an empty place: the last card takes it. */
export const FILL_ROW_2 = "sm:[&>*:last-child:nth-child(odd)]:col-span-2";
export const FILL_ROW_3 =
  "sm:max-lg:[&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(3n+2)]:col-span-2 lg:[&>*:last-child:nth-child(3n+1)]:col-span-3";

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
    <Element className={`flex items-start justify-between gap-3 font-semibold text-ink ${className}`}>
      {children}
      <ArrowRight
        aria-hidden
        className={`${NUDGE_ARROW} mt-1.5 text-ink-faint group-hover:text-brand-strong`}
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
              className="inline-block rounded-sm py-1 text-pretty wrap-anywhere text-ink-muted underline-offset-4 transition-colors duration-(--duration-fast) ease-out hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:py-3"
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
export function MarketingFooter({ framed = false }: { framed?: boolean }) {
  return (
    <footer className={`bg-surface print:hidden ${framed ? "px-3 sm:px-5" : "border-t border-line"}`}>
      <div
        className={
          framed
            ? "mx-auto w-full max-w-[73.5rem] border-x border-line px-4 py-14 sm:px-8 lg:py-20"
            : `${SHELL} py-10 sm:py-14`
        }
      >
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
            {SIGNUP_CONTACT_EMAIL ? (
              <EmailLink
                address={SIGNUP_CONTACT_EMAIL}
                className="mt-1 inline-block rounded-sm py-1 text-sm wrap-anywhere text-ink underline underline-offset-4 hover:text-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:py-3"
              />
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-x-6 gap-y-8 min-[360px]:grid-cols-2 md:grid-cols-4">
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
                      className="inline-block rounded-sm py-1 text-pretty wrap-anywhere text-ink-muted underline-offset-4 transition-colors duration-(--duration-fast) ease-out hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:py-3"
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

/** On paper a heading stays whole and with its text, and a card moves to the next sheet instead of being cut. */
const PRINTED =
  "print:block print:[&_:is(h1,h2,h3)]:break-inside-avoid print:[&_:is(h1,h2,h3)]:break-after-avoid print:[&_:is(.rounded-xl,.rounded-2xl)]:break-inside-avoid";

/**
 * A whole marketing page: smooth scroll, the marketing visual layer, the header, a `<main>`
 * and the footer.
 *
 * `data-marketing-root` is what lets `globals.css` hand the document its scrollbar back and
 * paint the marketing-only tokens without either rule reaching the fixed app shells under
 * /c and /admin, and it must be the OUTERMOST element for the `:has()` selector to fire.
 */
export function MarketingPage({
  children,
  framed = false,
}: {
  children: ReactNode;
  /** The home page's look: a white ground, and the header as wide as its column. */
  framed?: boolean;
}) {
  return (
    // `SmoothScroll` renders a context provider and no element of its own, so the marketing
    // root below is still the outermost ELEMENT — which is what the `:has()` rule and
    // `publicLanding.test.tsx` both require.
    <SmoothScroll>
      <div data-marketing-root className={`flex min-h-dvh flex-col text-ink ${framed ? "bg-surface" : "bg-app"} ${PRINTED}`}>
        {/* The column fills the window, so a short page keeps its footer at the bottom. */}
        {/* At `xl` the header puts ten links ahead of the content on every page. */}
        <LookMarker />
        <SkipLink />
        <SiteHeader framed={framed} />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 focus:outline-none">
          {children}
        </main>
        <MarketingFooter framed={framed} />
      </div>
    </SmoothScroll>
  );
}
