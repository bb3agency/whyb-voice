import type { Metadata } from "next";
import Link from "next/link";

import { CARD_LINK, SHELL } from "@/components/marketing/classes";
import { CardLinkTitle, MarketingPage } from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { publicPageMetadata } from "@/lib/seo/metadata";

import { LEGAL_DOCUMENTS } from "@/lib/legal";
import { PendingReviewBanner, PRINT_WITHOUT_CHROME } from "@/lib/legal/document";

/**
 * The index of the published legal documents.
 *
 * One of a small number of screens a stranger can reach, and the one a payment gateway's
 * onboarding reviewer, a client's procurement team and a regulator all land on. It is
 * deliberately a list and nothing else: the documents say what they say, and a summary
 * page that paraphrases them would be a ninth document nobody maintains. Each card shows
 * the document's own one-sentence summary and its current version, both read from the
 * document set rather than written here.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/legal",
  title: "Legal — WHYB Voice",
  description:
    "Privacy policy, terms, acceptable use, data processing addendum, sub-processors, " +
    "refunds, grievance redressal and cookies at WHYB Voice.",
});

export default function LegalIndexPage() {
  return (
    // The real site header, for `lib/legal/document.tsx`'s reason: this index is a public
    // page and a reader who lands on it should not lose the rest of the site.
    <MarketingPage>
      {/* A div: `MarketingPage` renders the page's one `<main>` landmark. The shell and
          left edge match the document reader's, so moving between the index and a
          document does not step sideways. */}
      <div className={PRINT_WITHOUT_CHROME}>
        <PendingReviewBanner />
        <PageHero
          title="Legal"
          lede="WHYB Voice supplies AI telephone agents to businesses in India. Which of these documents applies to you depends on whether you buy WHYB Voice, work for a business that does, or received a call from one — each page says so at the top."
          actions={false}
        />

        <div className="border-t border-line">
          <div className={`${SHELL} py-10 sm:py-14 lg:py-16`}>
            <ul className="grid gap-3 sm:grid-cols-2">
              {LEGAL_DOCUMENTS.map((doc) => {
                return (
                  <li key={doc.slug}>
                    <Link href={`/legal/${doc.slug}`} className={CARD_LINK}>
                      <CardLinkTitle as="h2" className="text-lg sm:text-xl">
                        {doc.shortTitle}
                      </CardLinkTitle>
                      <p className="mt-2 flex-1 text-base leading-6 text-pretty text-ink-muted">
                        {doc.summary}
                      </p>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </MarketingPage>
  );
}
