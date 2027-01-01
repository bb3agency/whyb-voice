"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";

import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";

import type { Fix } from "./situationCopy";

/** One thing that is missing, and the button that goes and puts it right. */
export function NeedRow({ fix, on = false }: { fix: Fix; /** It is switched on and cannot run. */ on?: boolean }) {
  const { session, href } = useClientRealm();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-surface px-3 py-2">
      <p className="flex min-w-0 flex-auto items-start gap-2 text-body text-ink">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
        {on ? `On, but it cannot run. ${fix.why}` : fix.why}
      </p>
      <Link href={href(`/c/${session.orgSlug}/${fix.path}`)} className={SECONDARY_BUTTON_SM}>
        {fix.label}
      </Link>
    </div>
  );
}
