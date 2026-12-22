import type { ReactNode } from "react";

import { PILL_LINK, PageActions, SHELL } from "@/components/marketing/pageShell";

/**
 * The opening of every interior page, in the homepage hero's shape: a centred subject, one
 * sentence on why it matters, the way in, then the product drawn full width beneath it.
 *
 * The type scale is one step below the homepage's h1, because an interior page states a
 * subject rather than making the opening pitch again.
 */
export function PageHero({
  label,
  title,
  lede,
  actions = true,
  nav,
  product,
}: {
  /** A plain sentence-case line above the title. */
  label?: string;
  title: string;
  lede: ReactNode;
  /** Off where the page is not selling anything, such as the service status. */
  actions?: boolean;
  /** In-page links under the lede, for a page a reader jumps around in. */
  nav?: ReactNode;
  /** The product shot. */
  product?: ReactNode;
}) {
  return (
    <section className="relative isolate overflow-hidden border-b border-line">
      {/* Decorative ground, a sibling at z-below so the text over it has a resolvable
          background for the contrast checks (same arrangement as the homepage hero). */}
      <div aria-hidden className="pointer-events-none absolute inset-0 z-below">
        <div className="mk-grid-lines absolute inset-0" />
      </div>

      <div className={`${SHELL} relative pt-10 pb-12 sm:pt-16 sm:pb-16 lg:pt-20 lg:pb-20`}>
        <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
          {label ? (
            <p className="mk-hero-in mk-h1 mb-6 text-sm font-semibold text-ink-muted sm:mb-7">
              {label}
            </p>
          ) : null}
          <h1 className="mk-hero-in mk-h2 max-w-4xl text-[2.25rem] leading-[1.08] font-semibold tracking-tight text-balance text-ink sm:text-5xl sm:leading-[1.05] lg:text-[3.5rem] lg:leading-[1.03]">
            {title}
          </h1>
          <p className="mk-hero-in mk-h3 mt-6 max-w-2xl text-lg text-balance text-ink-muted sm:text-xl">
            {lede}
          </p>
          {actions ? <PageActions className="mk-hero-in mk-h4 mt-8 justify-center" /> : null}
          {nav ? <div className="mk-hero-in mk-h4 mt-8 w-full">{nav}</div> : null}
        </div>

        {product && (
          <div className="mk-hero-in mk-h5 relative mx-auto mt-12 max-w-6xl sm:mt-16">
            {product}
          </div>
        )}
      </div>
    </section>
  );
}

/** The in-page links a hero carries: one row of pills, wrapping on a phone. */
export function JumpLinks({ links }: { links: readonly { href: string; label: string }[] }) {
  return (
    <nav aria-label="On this page">
      <ul className="flex flex-wrap justify-center gap-2">
        {links.map(({ href, label }) => (
          <li key={href}>
            <a href={href} className={PILL_LINK}>
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
