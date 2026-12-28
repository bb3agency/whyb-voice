"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { Panel } from "@/components/console/panel";
import { RestrictionNote, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { MakeCallScreen } from "./MakeCallScreen";

/**
 * `/c/{slug}/make-a-call`: one AI call to one person, now or at a time (founder, 5 Nov 2026).
 * The one form every Call button opens; `?lead=`, `?call=`, `?agent=` and `?when=later`
 * pre-fill it (`lib/api/oneCall.makeCallHref`). Placing a call is
 * `calls:place`: an owner's, and staff's where the owner lets them (Settings, Team).
 */
export default function MakeCallPage() {
  const { session, href } = useClientRealm();
  const me = useMe(session);
  const params = useSearchParams();
  const refused = me.data !== undefined && !me.data.permissions.includes("calls:place");
  if (refused) {
    return (
      <Panel className="space-y-3">
        <RestrictionNote reason="Staff cannot make calls on this account yet. An owner can allow it under Settings, Team." />
        <Link href={href(`/c/${session.orgSlug}/calls`)} className={SECONDARY_BUTTON}>
          Back to Calls
        </Link>
      </Panel>
    );
  }
  if (me.data === undefined && me.error == null) {
    return (
      <Panel>
        <Skeleton rows={4} label="Loading the call form" />
      </Panel>
    );
  }
  return (
    <MakeCallScreen
      // A new pre-fill is a new form: a lead's Call after a number's must not keep its fields.
      key={params.toString()}
      leadId={params.get("lead") ?? undefined}
      callId={params.get("call") ?? undefined}
      agentId={params.get("agent") ?? undefined}
      later={params.get("when") === "later"}
    />
  );
}
