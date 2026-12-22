"use client";

import Link from "next/link";

import { PageTop } from "@/components/console/pageTop";
import { Panel } from "@/components/console/panel";
import { PRIMARY_BUTTON } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";

/** A screen that is not there, with the console still around it. */
export default function NotFound() {
  const { session, href } = useClientRealm();
  return (
    <>
      <PageTop title="Page not found" />
      <Panel className="space-y-4">
        <p className="text-body text-ink">The address is wrong, or the page has moved. Nothing is lost.</p>
        <Link href={href(`/c/${session.orgSlug}`)} className={PRIMARY_BUTTON}>
          Go to Dashboard
        </Link>
      </Panel>
    </>
  );
}
