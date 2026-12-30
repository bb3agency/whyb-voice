"use client";

import { useState } from "react";
import { Why } from "@/components/why";
import { UserMinus } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Drawer } from "@/components/console/drawer";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import { StatusPill } from "@/components/console/statusPill";
import {
  Avatar,
  FIELD_INLINE,
  NoticeBox,
  SECONDARY_BUTTON,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { WriteFailure } from "@/app/admin/writeFailure";
import type { useAdminAccess } from "@/app/admin/access";
import { ROLE_COPY } from "@/lib/api/members";
import { viewAsHref } from "@/lib/api/session";
import {
  useRefreshTenantMembers,
  useRemoveTenantMember,
  useSetTenantMemberRole,
  type TenantMember,
  type TenantMemberRole,
} from "@/lib/api/tenantMembers";
import { lookup } from "@/lib/lookup";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { useLanded } from "@/app/admin/useLanded";
import { useClientName } from "../clientRows";

/**
 * One person who can sign in: who they are, what they hold, and the two things an operator
 * may do about it.
 *
 * WHY REMOVAL AND ROLE CHANGE LOOK SO DIFFERENT. A role is one of two, so every change makes
 * somebody an owner or takes that away: it is asked once, and a wrong one is put back on this
 * same screen. Removal opens a drawer, wants a typed word and says how much work the person is
 * carrying, because it is not undoable by us at all: the way back is a fresh invitation the
 * person has to redeem themselves (`admin/members_routes.py`). The typed word is not the guard
 * (the `X-Confirm-Action` header and `admin:tenants` are); it stops a mis-click and makes the
 * operator read the cost.
 *
 * The lead count is on the row, not only in the answer: removing somebody does NOT
 * unassign their work (`tenancy/members.remove_member`), so the number that decides the act
 * is beside the person before the decision.
 */
export function MemberRow({
  tenantId,
  member,
  owners,
  slug,
  write,
}: {
  tenantId: string;
  member: TenantMember;
  /**
   * How many owners who can sign in this account has. Used ONLY to explain the server's refusal before it
   * happens — the rule is enforced under a row lock (`lock_owner_ids`), because a count read
   * in a browser is exactly the read-then-write that lock exists to refuse.
   */
  owners: number;
  /** The client's own address, for the link to their leads; absent until it is read. */
  slug: string | undefined;
  write: ReturnType<typeof useAdminAccess>;
}) {
  const who = member.name ?? member.email;
  const clientName = useClientName(tenantId);
  const setRole = useSetTenantMemberRole(tenantId);
  const roleFeedback = useActionFeedback(setRole, {
    errorDisplay: "inline",
    successToast: (_data, vars) => `${who} is now ${vars.role === "owner" ? "an owner" : vars.role}`,
  });
  // The role chosen in the list and not yet settled: asked, or on its way.
  const [asked, setAsked] = useState<TenantMemberRole | null>(null);
  const remove = useRemoveTenantMember(tenantId);
  const refreshMembers = useRefreshTenantMembers(tenantId);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  const [removing, setRemoving] = useState(false);
  const [typed, setTyped] = useState("");

  const { toast } = useToast();
  useLanded(setRole.error, asked !== null && member.role === asked, () => {
    toast({ kind: "success", title: `${who} is now ${asked === "owner" ? "an owner" : asked}` });
    setRole.reset();
    setAsked(null);
  });

  const busy = setRole.isPending || remove.isPending;
  // No owner who can sign in is left once this one goes.
  const lastOwner = member.role === "owner" && owners === (member.deactivated ? 0 : 1);
  const wordMissing = !confirmationMatches(typed, "REMOVE");
  const closeRemoval = () => {
    setRemoving(false);
    // Only now: re-reading earlier drops this row, and this drawer with it.
    if (remove.data != null) refreshMembers();
  };

  return (
    <li className="space-y-2 py-3.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-72 gap-3">
        <Avatar name={member.name} className="h-9 w-9" />
        <div className="min-w-0 flex-1">
          {/* NOT falling back to the address when the name is null: the address is printed
              beneath anyway, and a fallback that duplicates it reads as two people. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">{member.name ?? "Unnamed member"}</p>
            {member.deactivated && <StatusPill tone="stop">Deactivated</StatusPill>}
            {!member.email_verified && <StatusPill tone="warn">Not verified</StatusPill>}
          </div>
          <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
            {member.email}
          </p>
          <p className="mt-0.5 text-meta text-ink-muted">
            <span className="whitespace-nowrap">Joined {formatIST(member.joined_at, { year: true })},</span>{" "}
            <span className="whitespace-nowrap">
              {member.leads_assigned === 0
                ? "no leads assigned"
                : `${formatCountOf(member.leads_assigned, "lead")} assigned`}
            </span>
          </p>
          {!member.email_verified && (
            <p className="mt-0.5 max-w-prose text-meta text-ink-muted">
              Email not verified. Our notices may not reach it.
            </p>
          )}
          {member.deactivated && (
            <p className="mt-0.5 max-w-prose text-meta text-ink-muted">
              Deactivated platform-wide, so they cannot sign in.{" "}
              <Why inline>
                They stay a member here until removed, but never count as the account&apos;s owner.
              </Why>
            </p>
          )}
        </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
          <label className="sr-only" htmlFor={`role-${member.user_id}`}>
            Role for {who}
          </label>
          <select
            id={`role-${member.user_id}`}
            value={asked ?? member.role}
            disabled={busy || !write.allowed}
            title={lookup(ROLE_COPY, member.role)?.can}
            // Its longest word whole, or "Owner" is cut beside the button at 320px.
            className={`${FIELD_INLINE} min-w-28 max-sm:flex-1`}
            onChange={(event) => {
              resetIfSettled(setRole);
              setAsked(event.target.value as TenantMemberRole);
            }}
          >
            {Object.entries(ROLE_COPY).map(([value, copy]) => (
              <option key={value} value={value}>
                {copy.label}
              </option>
            ))}
          </select>
          <ActionButton
            variant="secondary"
            aria-label={`Remove access for ${who}`}
            disabled={busy || !write.allowed}
            onClick={() => {
              setRemoving(true);
              setTyped("");
              resetIfSettled(remove);
            }}
          >
            <UserMinus aria-hidden className="h-4 w-4" />
            Remove access
          </ActionButton>
        </div>
      </div>

      {asked !== null && (
        <ConfirmDialog
          title={asked === "owner" ? `Make ${who} an owner?` : `Make ${who} staff?`}
          tone={asked === "owner" ? "primary" : "danger"}
          confirmLabel={asked === "owner" ? "Make them an owner" : "Make them staff"}
          pendingLabel="Saving…"
          successLabel="Saved"
          status={roleFeedback.status}
          error={setRole.error}
          confirmDisabled={lastOwner}
          onCancel={() => setAsked(null)}
          onConfirm={() =>
            setRole.mutate(
              {
                userId: member.user_id,
                role: asked,
                // What the row was showing, so the compare-and-swap guards the picture the
                // operator actually read.
                expectedRole: member.role as TenantMemberRole,
              },
              { onSuccess: () => setAsked(null) },
            )
          }
        >
          <p>
            {/* The server refuses this one; said before the press, as the removal is. */}
            {lastOwner
              ? "This is the only owner on the account. Make somebody else an owner first."
              : `${lookup(ROLE_COPY, asked)?.label} at ${clientName}: ${lookup(ROLE_COPY, asked)?.can}`}
          </p>
        </ConfirmDialog>
      )}

      <Drawer
        open={removing}
        onClose={closeRemoval}
        title={`Remove ${who}'s access`}
        description={clientName}
        initialFocus="container"
        footer={
          lastOwner || remove.data != null ? (
            <ActionButton variant="secondary" onClick={closeRemoval}>
              {remove.data != null ? "Done" : "Close"}
            </ActionButton>
          ) : (
            <>
              <ActionButton variant="secondary" onClick={closeRemoval} disabled={remove.isPending}>
                Cancel
              </ActionButton>
              <ActionButton
                variant="danger"
                status={removeFeedback.status}
                pendingLabel="Removing…"
                disabled={wordMissing || busy || !write.allowed}
                onClick={() => remove.mutate(member.user_id)}
              >
                Remove their access
              </ActionButton>
            </>
          )
        }
      >
        <div className="space-y-4">
          {lastOwner ? (
            <NoticeBox tone="stop">
              <p>
                This is the only owner on the account, so their access cannot be removed.
                An account with no owner can never invite anybody, change a role or manage
                its own settings again. Make somebody else an owner first, or invite a new
                one and remove this person once they have signed in.
              </p>
            </NoticeBox>
          ) : remove.data != null ? (
            <>
              <NoticeBox tone="ok" role="status">
                <p>
                  Access removed.{" "}
                  {remove.data.leads_still_assigned === 0
                    ? "They had no leads."
                    : `${formatCountOf(remove.data.leads_still_assigned, "lead")} ${remove.data.leads_still_assigned === 1 ? "is" : "are"} still assigned to them.`}
                  {remove.data.alerts_stopped > 0 && " Alerts about callers no longer go to them."}
                  {remove.data.webhooks_stopped > 0 &&
                    " Sending to what their programs set up is paused until an owner resumes it on Integrations."}
                  {remove.data.takes_calls_as
                    ? ` Their phone is still on the client's list of people who take calls, as ${remove.data.takes_calls_as}. It comes off on the client's business profile.`
                    : null}
                </p>
              </NoticeBox>
              {remove.data.leads_still_assigned > 0 && slug !== undefined && (
                <a href={viewAsHref(slug, "/leads")} className={SECONDARY_BUTTON}>
                  Reassign their leads
                </a>
              )}
            </>
          ) : (
            <>
              <p className="text-body text-ink-muted">
                They lose access at once.{" "}
                {member.leads_assigned === 0
                  ? "They have no leads."
                  : `Their ${formatCountOf(member.leads_assigned, "lead")} ${member.leads_assigned === 1 ? "stays" : "stay"} assigned to them.`}{" "}
                <span className="font-semibold text-ink">There is no undo on our side:</span> to give
                access back, send a new invite.
              </p>
              <TypedConfirmation
                phrase="REMOVE"
                hint={`Bound to ${who}. Nobody else on this list is affected.`}
                value={typed}
                onChange={setTyped}
                disabled={!write.allowed}
              />
              {/* `WriteFailure`, not `ProblemNotice`: this write SENDS a confirmation header,
                  so `step_up_required` means this console and the API disagree about the
                  string, and `reauthentication_required` needs the prompt, not a red box. */}
              {remove.error != null && (
                <WriteFailure error={remove.error} actionLabel="Remove their access" />
              )}
            </>
          )}
        </div>
      </Drawer>
    </li>
  );
}
