import type { Metadata } from "next";

import { MarketingPage } from "@/components/marketing/pageShell";
import { Capabilities } from "@/components/marketing/home/capabilities";
import { Closing } from "@/components/marketing/home/closing";
import { Connects } from "@/components/marketing/home/connects";
import { Cost } from "@/components/marketing/home/cost";
import { Hero } from "@/components/marketing/home/hero";
import { OnCall } from "@/components/marketing/home/onCall";
import { Questions } from "@/components/marketing/home/questions";
import { Rules } from "@/components/marketing/home/rules";
import { Screens } from "@/components/marketing/home/screens";
import { Start } from "@/components/marketing/home/start";
import { Trades } from "@/components/marketing/home/trades";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { readSignInOptionsOnServer } from "@/lib/authn/signInOptionsServer";
import { TRADES } from "@/lib/marketing/content";
import { publicPageMetadata } from "@/lib/seo/metadata";
import { SITE_DESCRIPTION } from "@/lib/seo/structuredData";

/**
 * THE HOMEPAGE MUST EXPORT ITS OWN `metadata`. Without it the page inherits the root
 * layout's fallback, and `/` and `/signup` both reach search engines titled "WHYB Voice" with
 * the description "AI phone agents for Indian businesses". Two
 * public pages sharing a title and a description is a duplicate-content signal on the two
 * pages that matter most, and it was invisible because nothing renders a `<title>` where a
 * person doing the work would see it.
 *
 * The description is `SITE_DESCRIPTION`, the one sentence the structured data and the share
 * card use too. The hero says less: it is read at a glance on a phone.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/",
  title: "AI calling agent in Telugu, Hindi and English — WHYB Voice",
  description: SITE_DESCRIPTION,
});

/**
 * Root of `app.whybvoice.com` — one of exactly two screens a stranger can reach.
 *
 * ## Every line here is a promise, so every line is one the product already keeps
 *
 * Name a behaviour that is enforced in code today, or leave it out. Each chapter component
 * carries, in its own header, the shipped surface behind every sentence in it. What is
 * deliberately ABSENT, because a redesign is exactly when absences get quietly reinstated:
 *
 * - **No typed price.** Every rupee figure is FETCHED from `GET /v1/public/rate-card` below
 *   (D-545, D-547): the cost section, and the one line beside the first and last button.
 *   `publicLanding.test.tsx` bans a price everywhere else.
 * - **No free trial while accounts are closed.** That line says it only when the server's own
 *   switch says accounts open online (`self_serve_signup`).
 * - **No customer counts, logos, testimonials or case studies.** There is no client #1 in
 *   production (ROADMAP M2); the founder's decision of 5 Sep 2026 is that the proof section
 *   is OMITTED rather than filled with placeholders.
 * - **No uptime, latency, accuracy or quality figures** — including inside the product
 *   mockups, which are drawn in skeleton bars precisely so they show the SHAPE of a screen
 *   without stating a number about it (`home/mockups/kit.tsx`).
 * - **No data-residency, storage-location or certification claim.** The trust chapter
 *   reuses `lib/marketing/compliance.ts` verbatim.
 *
 * ## The shape of the page
 *
 * SHOWN, NOT EXPLAINED, AND COMPLETE. The founder refused both ends on 24 Dec 2026: sixteen
 * phone screens ("a lot of scrolling"), then five that said too little ("very less informative").
 * So every subject an owner asks about is here as a picture and one line, and the long answer is
 * on a page of its own. One column between two hairlines (`home/frame.tsx`):
 *
 *   hero → works with → a call of the visitor's own trade → the kinds of call → what it does
 *   during one → the console → how to start → price → the rules → questions → closing
 *
 * ## Motion
 *
 * `SmoothScroll` installs Lenis and the shared GSAP ticker (D-161). All of it is an
 * enhancement: content renders visible and is animated FROM a displaced state, so a failed
 * bundle or a reader who asked for reduced motion gets the same page, immediately. Each mockup
 * enters as ONE staggered group
 * (`home/mockups/stage.tsx`) rather than every element animating on its own, and its
 * ambient loops pause while it is off screen. `data-marketing-root` is what lets
 * `globals.css` hand the document its scrollbar back without reaching the app shells.
 */
export default async function Home() {
  // THE CARD IS FETCHED HERE, ONCE, AND HANDED DOWN. The calculator is the only thing on
  // this page that prices anything, and it must price from the live rate rather than a
  // number typed into the bundle (D-545). `null` is a first-class answer: the calculator
  // renders "the comparison cannot run right now" rather than a stale figure.
  //
  // No `try` around it — `fetchPublicRateCard` never throws; it logs and returns null. A
  // `catch` here would be a second way to say the same thing, and the one that drifts.
  const [rateCard, options] = await Promise.all([fetchPublicRateCard(), readSignInOptionsOnServer()]);
  const open = options?.self_serve_signup === true;

  return (
    <MarketingPage>
      <Hero open={open} rateCard={rateCard} />
      <Connects />
      <Trades does={Object.fromEntries(TRADES.map(({ slug, answer }) => [slug, answer]))} />
      <Capabilities />
      <OnCall />
      <Screens />
      <Start />
      <Cost rateCard={rateCard} />
      <Rules />
      <Questions />
      <Closing devSlug={process.env.NEXT_PUBLIC_DEV_ORG_SLUG} open={open} rateCard={rateCard} />
    </MarketingPage>
  );
}
