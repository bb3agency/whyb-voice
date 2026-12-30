"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";

import { useAgreementsReadiness } from "@/lib/api/agreements";
import { useClientRealm } from "@/lib/api/session";

import { LatePaperworkDialog } from "./PaperworkProvider";

const askedKey = (slug: string) => `whyb.terms-asked.${slug}`;

function askedAlready(slug: string): boolean {
  try {
    return window.sessionStorage.getItem(askedKey(slug)) !== null;
  } catch {
    return false;
  }
}

function rememberAsked(slug: string): void {
  try {
    window.sessionStorage.setItem(askedKey(slug), "1");
  } catch {
    // A browser that keeps nothing asks again on the next page.
  }
}

/**
 * When the agreements changed, the owner is asked to accept them as they open their account
 * (D-1207), with the button there, instead of finding out from a refused call. Their answer,
 * either way, holds for this visit: a page that changes again meanwhile is asked about on the next.
 * Nobody else is asked, because only an owner can accept, and neither is an account that never
 * accepted: its first screens ask for that.
 */
export function UpdatedAgreements() {
  const { session } = useClientRealm();
  const path = usePathname();
  const readiness = useAgreementsReadiness(session);
  const [closed, setClosed] = useState(false);

  // Unread, there is nothing to ask yet: the Agreements page is what says that it did not load.
  if (!readiness.data) return null;
  const due = readiness.data.documents.filter((doc) => doc.blocking && doc.state === "reacceptance_required");
  const mayAccept = readiness.data.can_accept === true && !session.impersonateOrg;
  if (due.length === 0 || !mayAccept || closed || path?.endsWith("/agreements")) return null;
  if (askedAlready(session.orgSlug)) return null;

  return (
    <LatePaperworkDialog
      dialog={{
        kinds: ["agreements"],
        updated: true,
        onClose: () => {
          rememberAsked(session.orgSlug);
          setClosed(true);
        },
      }}
    />
  );
}
