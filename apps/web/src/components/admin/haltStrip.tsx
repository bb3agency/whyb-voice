"use client";

import { PhoneOff } from "lucide-react";
import { usePathname } from "next/navigation";

import { useAdminAccess } from "@/app/admin/access";
import { NoticePill } from "@/components/noticePill";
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
    <NoticePill
      icon={PhoneOff}
      tone="stop"
      title="Outgoing calls are halted"
      brief="For every client"
      action={{ href: OPERATIONS_HREF, label: "Open", about: "Operations" }}
    />
  );
}
