"use client";

/**
 * THE CLIENT'S PHONE NUMBERS — record one, say which agent answers it, and release one.
 *
 * Primary job, in one sentence: *get this client's number answering an agent.*
 *
 * ## Why the recording form moved here (D-576, OURS-2)
 *
 * It used to live only in `CampaignSetup` — a panel headed "the prerequisites every client
 * campaign stalls on", with the series selector preselected to **160**, a DLT class. An
 * operator onboarding an INBOUND-ONLY client was therefore sent to a CAMPAIGN screen to
 * perform the one step that makes the phone ring, with an outbound-shaped default already
 * chosen for them. Recording a client's connection and attaching it to an agent are the
 * same job, and this is the screen named after it (UX §5: group by what the operator is
 * trying to do, never by API resource; §9 move 4: give it its own route).
 *
 * Nothing was deleted from the campaign screen that a campaign operator still needs: the
 * numbers list and the registrar's `Mark registered` action stay there, because a DLT
 * verdict is registrar paperwork and belongs beside the templates. What left is the second
 * copy of one form — two spellings of one fact is a defect even when both work (UX §5).
 *
 * ## Hierarchy (UX §1)
 *
 * The list stands under the client's agents: each row is where an operator says who answers a number, and a
 * number nobody answers says so on its own row. The number they already publish and how many calls
 * they may have at once are rows under it (`AgentsTab`). Adding a number is the header's action and
 * opens in a drawer (`AddNumber`).
 *
 * ## Two things this list must not get wrong
 *
 * 1. **The going-live gate is a legal fact** and the screen prints the server's own
 *    refusal rather than composing a cheerier one.
 * 2. **`agent_id` and `engine_linked` are the two facts between a recorded number and a
 *    ringing phone.** Every row says where it stands on both.
 */

import { EmptySketch } from "@/components/console/emptySketch";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Plus } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { GiveUpDialog } from "@/components/admin/giveUpDialog";
import { EmptyState } from "@/components/console/emptyState";
import { Panel } from "@/components/console/panel";
import {
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatPhone,
} from "@/components/ui";
import { useTenant, useTenantAgents } from "@/lib/api/admin";
import {
  useNumberAccounts,
  useReleaseNumber,
  useTenantNumberCosts,
  type TenantNumberCost,
} from "@/lib/api/numbers";

import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { useLanded } from "@/app/admin/useLanded";

import { HeaderActions } from "../clientRows";
import { AddNumberDrawer } from "./AddNumber";
import { NumberRow } from "./NumberRow";

export function NumbersList({ tenantId }: { tenantId: string }) {
  const tenant = useTenant(tenantId);
  const held = useTenantNumberCosts(tenantId);
  // The agents are read through impersonation, the same D-22 split every admin tenant
  // screen uses. The slug arrives with the tenant, so the query is disabled until it does.
  const agents = useTenantAgents(tenant.data ? tenant.data.slug : "");
  const write = useAdminAccess("admin:tenants", "record, attach or release a number");

  // Our own accounts, which hold every client's numbers.
  const accounts = useNumberAccounts();

  const release = useReleaseNumber(tenantId);
  // The row and the dialog are gone by the time it is said, so the number is held here.
  const releasedNumber = useRef("");
  const releaseFeedback = useActionFeedback(release, {
    errorDisplay: "inline",
    successToast: (_data, vars) => `${releasedNumber.current} ${vars.keep ? "taken back" : "given up"}`,
  });
  const [releasing, setReleasing] = useState<{ number: TenantNumberCost; keep: boolean } | null>(null);
  const { toast } = useToast();
  const now = held.data?.find((number) => number.id === releasing?.number.id);
  useLanded(release.error, releasing !== null && held.data !== undefined && (now === undefined || Boolean(now.released)), () => {
    toast({ kind: "success", title: `${releasedNumber.current} ${releasing?.keep ? "taken back" : "given up"}` });
    release.reset();
    setReleasing(null);
  });
  // `?add=<account>` opens the drawer on that account: how another screen says "give this
  // client a number there".
  const addOn = useSearchParams()?.get("add") ?? null;
  const [adding, setAdding] = useState(addOn !== null);

  const inUse = held.data?.filter((number) => !number.released);

  const addAction = (
    <button
      type="button"
      className={PRIMARY_BUTTON}
      // The drawer's whole content is what this read says.
      disabled={!write.allowed || !accounts.data}
      onClick={() => setAdding(true)}
    >
      <Plus aria-hidden className="h-4 w-4" />
      Add a number
    </button>
  );

  return (
    <>
      <HeaderActions>{addAction}</HeaderActions>
      {write.reason || accounts.error != null ? (
        <div className="mb-3 space-y-3">
          <RestrictionNote reason={write.reason} />
          {accounts.error != null && (
            <ProblemNotice what="The voice platforms did not load." error={accounts.error} onRetry={() => void accounts.refetch()} />
          )}
        </div>
      ) : null}
      {held.error && !held.data ? (
        <Panel>
          <ProblemNotice what="The numbers did not load." error={held.error} onRetry={() => held.refetch()} />
        </Panel>
      ) : held.isLoading || !held.data ? (
        <Panel>
          <Skeleton rows={3} />
        </Panel>
      ) : held.data.length === 0 ? (
        <Panel>
        <EmptyState
          // No button here: the header already carries the one filled action.
          message="No numbers yet, so their phone cannot ring."
          illustration={<EmptySketch kind="numbers" />}
        />
        </Panel>
      ) : (
        <Panel className="py-0!">
        <ul aria-label="Numbers" className="divide-y divide-line">
          {held.data.map((number) => (
            <NumberRow
              key={number.id}
              number={number}
              tenantId={tenantId}
              agents={agents.data}
              agentsFailed={Boolean(agents.error)}
              canWrite={write.allowed}
              onRelease={(keep) => {
                resetIfSettled(release);
                releasedNumber.current = formatPhone(number.e164);
                setReleasing({ number, keep });
              }}
            />
          ))}
        </ul>
        </Panel>
      )}

      {adding && accounts.data && (
        <AddNumberDrawer
          tenantId={tenantId}
          clientName={tenant.data?.name ?? "this client"}
          accounts={accounts.data}
          owned={inUse?.map((number) => number.e164)}
          startOn={addOn}
          canWrite={write.allowed}
          onClose={() => setAdding(false)}
        />
      )}

      {releasing && (
        <GiveUpDialog
          title={
            releasing.keep
              ? `Take ${formatPhone(releasing.number.e164)} back`
              : `Give up ${formatPhone(releasing.number.e164)} for good?`
          }
          confirmLabel={releasing.keep ? "Take it back" : "Give it up"}
          // The same press past the refusal: a number taken back stays ours, and is not given up.
          anywayLabel={releasing.keep ? "Take it back anyway" : undefined}
          pendingLabel={releasing.keep ? "Taking it back…" : "Giving it up…"}
          status={releaseFeedback.status}
          error={release.error}
          onCancel={() => setReleasing(null)}
          onConfirm={(knowingly) =>
            release.mutate(
              { numberId: releasing.number.id, keep: releasing.keep, knowingly },
              { onSuccess: () => setReleasing(null) },
            )
          }
        >
          <p>
            {releasing.keep
              ? `${tenant.data?.name ?? "This client"} stops using and paying for it. Calls to it reach nobody. It stays ours, free to give again.`
              : `${tenant.data?.name ?? "This client"} loses it. Calls to it reach nobody and the monthly charge stops. Anybody may take it next, so you may not get it back.`}
          </p>
        </GiveUpDialog>
      )}
    </>
  );
}