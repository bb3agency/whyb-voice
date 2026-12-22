"use client";

import Link from "next/link";

import { PageTop } from "@/components/console/pageTop";
import { Panel } from "@/components/console/panel";
import { PRIMARY_BUTTON } from "@/components/ui";

/** An operator screen that is not there, with the console still around it. */
export default function AdminNotFound() {
  return (
    <>
      <PageTop title="Page not found" />
      <Panel className="space-y-4">
        <p className="text-body text-ink">The address is wrong, or the page has moved. Nothing is lost.</p>
        <Link href="/admin" className={PRIMARY_BUTTON}>
          Go to Clients
        </Link>
      </Panel>
    </>
  );
}
