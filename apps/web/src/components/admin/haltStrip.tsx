"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAdminAccess } from "@/app/admin/access";
import { NOTICE_DOT, SITE_STRIP } from "@/components/ui";
import { usePlatformState } from "@/lib/api/admin";
import { useLastAnswer } from "@/lib/lastAnswer";

const OPERATIONS_HREF = "/admin/ops";

/**
 * Over every admin page but Operations, which says it in full, while outgoing calls are halted for
 * every client. Without it a client's page finds nothing wrong with calls that cannot start, and
 * nobody away from Operations remembers to resume. Nothing is drawn while the state is not known.
 */
export function HaltStrip() {
  const pathname = usePathname();
  const access = useAdminAccess("ops:manage", "see the platform switches");
  const state = usePlatformState({ enabled: access.allowed });
  const waiting = access.reason === null && !state.data && !state.error;
  const halted = useLastAnswer<true>(
    "admin.halted",
    waiting ? undefined : state.data?.outbound_halted ? true : null,
  );
  if (!halted || pathname === OPERATIONS_HREF) return null;
  return (
    <div role="status" className={SITE_STRIP}>
      <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${NOTICE_DOT.stop}`} />
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {/* On a phone one line: the bar stands over every page. */}
        <span className="font-semibold">
          Outgoing calls are halted<span className="max-sm:sr-only"> for every client</span>.
        </span>{" "}
        <Link
          href={OPERATIONS_HREF}
          className="font-semibold underline underline-offset-2 hover:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          Open
          <span className="max-sm:sr-only"> Operations</span>
        </Link>
      </p>
    </div>
  );
}
