/**
 * The marketing header: a wordmark, a way around the page, "Sign in", and one door.
 *
 * ## What changed and why
 *
 * It used to be three things in a row — mark, "Sign in", and a button reading "Create a
 * workspace". Two defects, both of them about the person the header is actually for:
 *
 * 1. **"Create a workspace" is product vocabulary aimed at somebody who already knows what
 *    we are.** A clinic owner who has been on this page for four seconds does not want a
 *    workspace; they do not yet know what one is. It is now "Get started", the same label
 *    every other link to `/signup` carries — see `HEADER_CTA` for the decision, which was
 *    made twice on 5 Sep 2026 and landed there.
 * 2. **There was no way around the page.** A landing page with fourteen bands and no
 *    navigation asks every reader to scroll for the one thing they came for.
 *
 * ## Why the mobile menu is `<details>` and not a button with `aria-expanded`
 *
 * Same argument the FAQ records, and the same one that keeps this file a SERVER component.
 * `<details>`/`<summary>` is the platform's own disclosure widget: it is keyboard-operable
 * (Enter and Space on the summary), announced as expandable by every screen reader, and
 * correct with no JavaScript at all — which matters here more than anywhere, because a
 * menu that needs a bundle is a page a reader on a bad connection cannot navigate. A
 * hand-built version would be a second answer to a question this repo has already
 * answered (CLAUDE.md, "one way per problem"), plus its own focus handling to get wrong.
 *
 * It is a DISCLOSURE, not a modal: it does not trap focus or lock the page's scroll.
 * `MenuDisclosure` adds Escape, tap-outside and close-on-follow once its script loads;
 * without it the element still opens and closes.
 *
 * ## The links are ROUTES, and only because the routes now exist
 *
 * They were anchors into the homepage in the first pass of this redesign, deliberately:
 * a nav item pointing at `/solutions` before anybody had built `/solutions` is the "route
 * nobody mounted" defect CLAUDE.md names, in the one place a visitor trusts most. The
 * seven pages landed in the same change that made these routes, and `NAV_ROUTES` records
 * the standing rule — an item appears here only once its page renders, and a page that is
 * ever removed loses its nav item in the same commit.
 */

import Link from "next/link";
import { Menu, X } from "lucide-react";

import {
  MarketingAccountMenuItem,
  MarketingAccountNav,
  MarketingAccountProvider,
} from "@/components/authn/marketingAccountNav";
import { BrandHeaderMark } from "@/components/brand";
import { NavLink } from "./navLink";
import { MenuDisclosure } from "@/components/marketing/menuDisclosure";
import { PUBLIC_ROUTES } from "@/lib/site";

/**
 * The site, in reading order — DERIVED, since 9 Sep 2026, from `lib/site.PUBLIC_ROUTES`.
 *
 * **An item may only appear here once its page renders** — a nav item pointing at a route
 * nobody has built is the "route nobody mounted" defect on the surface where a visitor
 * trusts us most, so `publicLanding.test.tsx` proves every href against the `page.tsx`
 * files actually on disk.
 *
 * DERIVED and not a literal list, because a list here would be the site's SECOND page list
 * (the browser accessibility gate keeps a third and `sitemap.xml` a fourth). One table
 * (`lib/site.ts`), whose entries carrying a `navLabel` are the ones a visitor is offered,
 * so adding a public page adds it to the navigation, the sitemap and the axe gate together
 * or to none of them.
 *
 * Seven is a lot for one row, which is why the horizontal nav waits for `xl` (1280px) and
 * the disclosure menu covers everything below it. Both render the SAME seven, never two
 * site maps.
 */
export const NAV_ROUTES: readonly { href: string; label: string; covers?: readonly string[] }[] =
  PUBLIC_ROUTES.flatMap((route) =>
    route.navLabel ? [{ href: route.path, label: route.navLabel, covers: route.navCovers }] : [],
  );

/**
 * The header's call to action.
 *
 * The header carries Sign in plus the signup door; the hero's lower-intent "See how it
 * works" is where a cold visitor who is not ready to start an account goes. What must not
 * come back is "Create a workspace": product vocabulary aimed at a reader who does not yet
 * know what we are.
 *
 * The label is the same string every other link to `/signup` on this page carries — one
 * door, one name for it (`app/page.tsx::CTA_LABEL`, pinned by `publicLanding.test.tsx`).
 */
export const HEADER_CTA = { href: "/signup", label: "Get started" } as const;

const NAV_LINK =
  "press rounded-md px-2.5 py-1.5 text-sm font-emphasis whitespace-nowrap text-ink-muted hover:bg-black/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong dark:hover:bg-white/5";

/** The page a visitor is on. */
const NAV_CURRENT = "bg-brand-soft text-brand-strong dark:text-brand-bright";

/**
 * The same link, sized for a thumb inside the menu panel. A full-width row, so it gets a
 * tint on `:active` rather than `press`'s scale — a whole row shrinking reads as the menu
 * wobbling, and a phone has no hover to show the row was hit.
 */
const MENU_LINK =
  "block rounded-lg px-3 py-3 text-base font-emphasis text-ink transition-colors duration-(--duration-fast) ease-out hover:bg-brand-soft/60 active:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong";

export function SiteHeader({ framed = false }: { framed?: boolean }) {
  return (
    <header className="sticky top-0 z-header border-b border-line bg-surface print:hidden">
      <div
        className={`mx-auto flex w-full items-center justify-between gap-[12px] px-[20px] py-[6px] sm:gap-4 xl:grid xl:grid-cols-[1fr_auto_1fr] ${
          framed ? "max-w-[76rem]" : "max-w-6xl sm:px-6 xl:max-w-7xl 2xl:max-w-[90rem]"
        }`}
      >
        {/* The wordmark, so a phone visitor reads whose page this is; the bare mark below
            360px, where the row does not fit (`BrandHeaderMark`). One element, one request. The
            wordmark's file has clear space at its left, which the pull takes back. */}
        <Link
          href="/"
          className="press inline-flex shrink-0 items-center justify-self-start rounded-md min-[360px]:-ml-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11 touch:min-w-11"
        >
          <BrandHeaderMark />
        </Link>

        {/* The horizontal nav. Hidden below `xl` by CSS, which is why the menu below
            exists — the two render the same seven destinations, never two site maps.
            `xl` rather than `lg`: seven labels plus the wordmark, "Sign in" and the
            button do not fit a 1024px row without the labels colliding. */}
        <nav aria-label="Pages" className="hidden xl:flex xl:items-center xl:gap-1">
          {NAV_ROUTES.map((item) => (
            <NavLink
              key={item.href}
              href={item.href}
              covers={item.covers}
              className={NAV_LINK}
              currentClassName={NAV_CURRENT}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <MarketingAccountProvider>
          <div className="flex items-center gap-[6px] justify-self-end sm:gap-2">
            <MarketingAccountNav ctaHref={HEADER_CTA.href} ctaLabel={HEADER_CTA.label} />

            {/* The menu, below `xl`. `relative` on the wrapper so the panel hangs off the
                header rather than off the page. */}
            <MenuDisclosure className="group relative max-sm:mr-[-12px] xl:hidden">
              <summary
                className="press flex h-[36px] w-[36px] cursor-pointer list-none items-center justify-center rounded-md text-ink-muted hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:h-[44px] touch:w-[44px] [&::-webkit-details-marker]:hidden dark:hover:bg-white/5"
                aria-label="Menu"
              >
                <Menu aria-hidden className="size-[20px] group-open:hidden" />
                <X aria-hidden className="hidden size-[20px] group-open:block" />
              </summary>
              {/* `right-0` and a fixed width: anchored to the button, never wider than the
                  narrowest phone this page is designed for. `mk-menu-panel` scales it in from
                  that corner (globals.css). The header is sticky, so scrolling the page
                  never reaches the panel's foot: on a phone held sideways (about 360px tall)
                  its nine rows would run off the screen, so it caps at the visible height
                  below the header and scrolls itself. */}
              <nav
                aria-label="Pages menu"
                className="mk-menu-panel absolute right-0 z-dropdown mt-2 max-h-[calc(100dvh-5rem)] w-60 overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-2 shadow-raised"
              >
                <ul>
                  {NAV_ROUTES.map((item) => (
                    <li key={item.href}>
                      <NavLink
                        href={item.href}
                        covers={item.covers}
                        className={MENU_LINK}
                        currentClassName={NAV_CURRENT}
                      >
                        {item.label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
                {/* Below `sm` the header row has no room for "Sign in" / "Your account"
                    beside the button, so it is the menu's last row there. */}
                <div className="mt-1 border-t border-line pt-1 sm:hidden">
                  <MarketingAccountMenuItem className={MENU_LINK} />
                </div>
              </nav>
            </MenuDisclosure>
          </div>
        </MarketingAccountProvider>
      </div>
    </header>
  );
}
