import type { Metadata } from "next";

import { QueryProvider } from "@/app/queryProvider";
import { SHELL } from "@/components/marketing/classes";
import { MarketingPage } from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { publicPageMetadata } from "@/lib/seo/metadata";

import { StatusScreen, StatusSummary } from "./StatusScreen";

/**
 * The public status page; status.whybvoice.com redirects here. It reads one unauthenticated
 * endpoint and names no client: only what an operator or the outage playbook chose to post
 * (D-701).
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/status",
  title: "Service status — WHYB Voice",
  description:
    "Whether WHYB Voice’s phone calls, phone numbers, dashboard and assistant are working " +
    "right now, and the problems posted in the last ninety days.",
});

export default function StatusPage() {
  return (
    <MarketingPage>
      {/* StatusScreen reads through React Query; the marketing shell mounts no client. */}
      <QueryProvider>
        <PageHero title="Service status" lede={<StatusSummary />} actions={false} />
        <div className="border-t border-line">
          <div className={`${SHELL} py-10 sm:py-16`}>
            <StatusScreen />
          </div>
        </div>
      </QueryProvider>
    </MarketingPage>
  );
}
