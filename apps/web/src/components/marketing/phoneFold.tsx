"use client";

import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { FOLD_MARK, FOLD_SUMMARY } from "@/components/marketing/fold";
import { useMediaQuery } from "@/lib/useMediaQuery";

/**
 * A list under its heading, folded on a phone, where these pages run past twenty screens. The
 * server and a wider window draw it open, so the words are always in the page's markup.
 *
 * Never for a sentence about what the product refuses to do or how a call is regulated: those
 * stay in view at every width.
 */
export function PhoneFold({ title, children }: { title: string; children: ReactNode }) {
  const phone = useMediaQuery("(max-width: 639.98px)");
  if (!phone) {
    return (
      <>
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        {children}
      </>
    );
  }
  return (
    <details className="group/fold">
      <summary className={`${FOLD_SUMMARY} flex w-full justify-between`}>
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        <ChevronDown aria-hidden className={FOLD_MARK} />
      </summary>
      {children}
    </details>
  );
}
