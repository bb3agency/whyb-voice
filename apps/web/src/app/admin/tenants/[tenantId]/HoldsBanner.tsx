"use client";

import { ChecklistRows, type ChecklistRow } from "@/components/console/checklist";
import { Panel } from "@/components/console/panel";
import { holdRule } from "@/lib/api/holds";
import { useTenantHealth } from "@/lib/api/admin";
import { plainWords } from "@/lib/plainWords";

/**
 * What is holding this account, at the top of its own page: one row per hold, with its
 * state and the screen that clears it. What each hold blocks sits behind the row's ⓘ.
 *
 * `TenantSummary.holds` is `read_tenant_holds`, the blockers themselves, so this says the
 * same thing as the work list and as the client's refusal. It is here because the panels
 * below all read as "nearly ready", and a refused account should not have to be inferred
 * from a screen full of green.
 *
 * The heading says what is held and not whose turn it is: some holds wait for the client's
 * papers and some for our check, and each row says which. A free trial has no number of its own,
 * so nothing is said of its incoming calls.
 *
 * Renders nothing when nothing holds them. A rule this build cannot name is still shown,
 * as itself, routed to the account: an unrecognised hold is still a hold.
 */
export function HoldsBanner({ tenantId, holds }: { tenantId: string; holds: string[] }) {
  const onTrial = useTenantHealth(tenantId).data?.on_trial;
  if (holds.length === 0) return null;
  const rows: ChecklistRow[] = holds.map((rule) => {
    const copy = holdRule(rule);
    if (!copy) {
      return {
        id: rule,
        label: plainWords(rule),
        status: "blocked",
        statusText: "Held",
        info: "This page has no words for this hold yet. The check that set it does.",
      };
    }
    return {
      id: rule,
      label: copy.item,
      status: copy.rowStatus,
      statusText: copy.status,
      info: (
        <>
          <p>{copy.label}.</p>
          <p>Blocks: {copy.blocks}</p>
          <p>{copy.remedy}</p>
        </>
      ),
      link: { href: copy.screen(tenantId), label: copy.action },
    };
  });
  return (
    <Panel>
    <ChecklistRows
      heading="Outgoing calls are held"
      headingLevel={3}
      tone="warn"
      summary={onTrial === false ? "Incoming calls are still answered." : undefined}
      rows={rows}
    />
    </Panel>
  );
}
