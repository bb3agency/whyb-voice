"use client";

import { useState } from "react";
import { Mail } from "lucide-react";

import type { DataColumn } from "@/components/console/dataTable";
import { InfoTip } from "@/components/console/infoTip";
import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { TEXT_ACTION, TEXT_ACTION_DANGER } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { FIELD_INLINE, NoticeBox, ProblemNotice, formatIST } from "@/components/ui";
import { WrapAddress } from "@/components/wrapAddress";
import { agentInitial } from "@/lib/agentColour";
import { lookup } from "@/lib/lookup";
import {
  ROLE_COPY,
  type CreatedInvitation,
  type Member,
  type MemberRole,
  type PendingInvitation,
} from "@/lib/api/members";

import { ROLES } from "./roles";

/**
 * The team table: one row per person on the account, then one per unused invitation.
 * A row is about a human being, so it is kept out of the screen that decides what may be
 * done to them.
 */
export type TeamRow =
  | { kind: "member"; id: string; member: Member; email: string | null }
  | { kind: "invite"; id: string; invitation: PendingInvitation };

type RowStatus = { id: string; status: FeedbackStatus; error: unknown };

const IDLE: Omit<RowStatus, "id"> = { status: "idle", error: null };

function statusFor(row: RowStatus | null, id: string): Omit<RowStatus, "id"> {
  return row?.id === id ? row : IDLE;
}

export type TeamTableContext = {
  myId: string | null;
  canManage: boolean;
  /** Shown only when the owner-only roster loaded; staff never see colleagues' addresses. */
  showEmail: boolean;
  busyMember: string | null;
  /** Each action's button face and refusal, for the row it was last pressed on. */
  roleStatus: RowStatus | null;
  resendStatus: RowStatus | null;
  onRole: (member: Member, role: MemberRole) => void;
  onRemove: (member: Member) => void;
  onRevoke: (invitation: PendingInvitation) => void;
  onResend: (invitation: PendingInvitation) => void;
};

/**
 * Confirmation that the invite was sent — NOT the link.
 *
 * A token anyone but the invitee can see can be redeemed by anyone but the invitee
 * (D-185, D-190 removed it from the response), so there is nothing to print. The copy
 * says what happened — queued, not delivered — and what to do if it does not arrive.
 */
export function IssuedInvite({ invitation }: { invitation: CreatedInvitation }) {
  return (
    <NoticeBox
      tone="ok"
      title={
        <>
          Invite sent to <WrapAddress>{invitation.email}</WrapAddress>
        </>
      }
      info="Sending again makes a new link. The old one stops working."
      infoLabel="sending an invite again"
    >
      <p>Works once, until {formatIST(invitation.expires_at)}.</p>
      <p>Not there? Check spam, or Send again.</p>
    </NoticeBox>
  );
}

function roleLabel(role: string): string {
  // `lookup()`, not `ROLE_COPY[role]`: a wire string indexing a literal walks the
  // prototype chain (src/lib/lookup.ts).
  return lookup(ROLE_COPY, role)?.label ?? role;
}

/**
 * The role control for one colleague. The select STAGES the choice and a second, named
 * press commits it: mutating straight from `onChange` let one stray scroll wheel grant
 * `org:manage` — including the power to remove the person who granted it. The staged
 * sentence says what the change does before it is made (GOV.UK's check-answers shape);
 * removal, which destroys access, gets the dialog instead.
 */
function RoleControl({
  member,
  busy,
  feedback,
  onRole,
}: {
  member: Member;
  busy: boolean;
  feedback: Omit<RowStatus, "id">;
  onRole: (role: MemberRole) => void;
}) {
  const who = member.name ?? "this member";
  const [staged, setStaged] = useState<MemberRole | null>(null);
  // Once the write lands `member.role` becomes the staged value, so this goes null on its
  // own: the Save button disappears because the change happened, not because of a timer.
  const pendingRole = staged && staged !== member.role ? staged : null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`role-${member.id}`}>
        Role for {who}
      </label>
      <select
        id={`role-${member.id}`}
        value={staged ?? member.role}
        disabled={busy}
        onChange={(e) => setStaged(e.target.value as MemberRole)}
        className={`${FIELD_INLINE} w-full sm:w-36`}
      >
        {ROLES.map((value) => (
          <option key={value} value={value}>
            {ROLE_COPY[value].label}
          </option>
        ))}
      </select>
      {pendingRole && (
        <>
          <span className="basis-full text-meta text-ink-muted">
            {pendingRole === "owner"
              ? `${who} gets billing and can remove anyone, including you.`
              : `${who} loses billing and team access.`}
          </span>
          <ActionButton
            variant="primary-sm"
            status={feedback.status}
            onClick={() => onRole(pendingRole)}
            aria-label={`Save ${who} as ${ROLE_COPY[pendingRole].label}`}
            successLabel="Saved"
          >
            Save role
          </ActionButton>
          {busy ? null : (
            <button type="button" onClick={() => setStaged(null)} className={TEXT_ACTION}>
              Cancel
            </button>
          )}
        </>
      )}
      {feedback.error != null && <ProblemNotice error={feedback.error} />}
    </div>
  );
}

/** A person's initial, round: an agent's mark is a square with a speech corner (`AgentMark`). */
function PersonMark({ name }: { name: string | null | undefined }) {
  return (
    <span
      aria-hidden
      className="inline-flex size-8 shrink-0 select-none items-center justify-center rounded-full bg-brand-soft text-[0.8125rem] font-semibold leading-none text-brand-strong"
    >
      {agentInitial(name)}
    </span>
  );
}

function NameCell({ row, ctx }: { row: TeamRow; ctx: TeamTableContext }) {
  if (row.kind === "invite") {
    // The whole address (D-436): an owner must be able to see the address they typed is
    // the one they meant, and to tell two invites at one domain apart.
    const { error } = statusFor(ctx.resendStatus, row.invitation.id);
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-muted"
        >
          <Mail className="size-4" />
        </span>
        <span className="block min-w-0">
          <span className="text-ink">
            <WrapAddress>{row.invitation.email}</WrapAddress>
          </span>
          {/* "Invited" is a state the row is in until they accept, so it reads as one beside
              a member's name would; the expiry is its detail. */}
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
            <StatusPill tone="warn">Invited</StatusPill>
            <span>expires {formatIST(row.invitation.expires_at)}</span>
          </span>
          {error != null && <ProblemNotice error={error} />}
        </span>
      </span>
    );
  }
  const isMe = ctx.myId !== null && row.member.id === ctx.myId;
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <PersonMark name={row.member.name} />
      <span className="block min-w-0 [overflow-wrap:anywhere]">
        <span className="font-semibold text-ink">{row.member.name ?? "Unnamed member"}</span>
        {isMe && <span className="ml-1.5 text-meta text-ink-faint">(you)</span>}
        {ctx.showEmail && row.email && (
          // Under the name at every width: an invitation has only an address, so a column of
          // its own stood half empty and cut both short. Wrapped rather than cut.
          <span className="block text-meta font-normal text-ink-muted">
            <WrapAddress>{row.email}</WrapAddress>
          </span>
        )}
      </span>
    </span>
  );
}

function RoleCell({ row, ctx }: { row: TeamRow; ctx: TeamTableContext }) {
  if (row.kind === "invite") {
    return <span className="text-ink-muted">{roleLabel(row.invitation.role)}</span>;
  }
  const isMe = ctx.myId !== null && row.member.id === ctx.myId;
  if (isMe) {
    // The reason where the control would have been: the API refuses self-directed changes
    // so a mis-click cannot cost somebody their own access.
    return (
      <span className="inline-flex items-center gap-1 text-ink-muted">
        {roleLabel(row.member.role)}
        <InfoTip label="your own role">
          <p>Another owner can change it.</p>
        </InfoTip>
      </span>
    );
  }
  if (ctx.canManage) {
    return (
      <RoleControl
        member={row.member}
        busy={ctx.busyMember === row.member.id}
        feedback={statusFor(ctx.roleStatus, row.member.id)}
        onRole={(role) => ctx.onRole(row.member, role)}
      />
    );
  }
  return <span className="text-ink-muted">{roleLabel(row.member.role)}</span>;
}

function ActionsCell({ row, ctx }: { row: TeamRow; ctx: TeamTableContext }) {
  if (row.kind === "invite") {
    const { status } = statusFor(ctx.resendStatus, row.invitation.id);
    const who = row.invitation.email;
    return (
      // An invite's Role is one word, so from `sm` its two buttons reach over the empty rest of
      // that cell instead of making the whole table scroll sideways.
      <span className="flex items-center gap-4 sm:-ml-22 sm:justify-end">
        <ActionButton
          variant="secondary-sm"
          status={status}
          onClick={() => ctx.onResend(row.invitation)}
          aria-label={`Send the invite to ${who} again`}
          successLabel="Sent"
        >
          Send again
        </ActionButton>
        <button
          type="button"
          onClick={() => ctx.onRevoke(row.invitation)}
          aria-label={`Cancel the invite to ${who}`}
          className={TEXT_ACTION_DANGER}
        >
          Cancel invite
        </button>
      </span>
    );
  }
  if (ctx.myId !== null && row.member.id === ctx.myId) return null;
  return (
    <button
      type="button"
      onClick={() => ctx.onRemove(row.member)}
      aria-label={`Remove ${row.member.name ?? "this member"} from this account`}
      className={TEXT_ACTION_DANGER}
    >
      Remove
    </button>
  );
}

export function teamColumns(ctx: TeamTableContext): DataColumn<TeamRow>[] {
  return [
    { id: "name", header: "Name", width: "grow", cell: (row) => <NameCell row={row} ctx={ctx} /> },
    {
      id: "role",
      header: "Role",
      // Its sentences ("Only another owner can change yours.") beside a name that grows.
      className: "sm:min-w-52",
      renderHeader: () => (
        <span className="inline-flex items-center gap-1">
          Role
          <InfoTip label="roles">
            <p>
              The last owner cannot be removed or made staff. To change your own role, ask
              another owner.
            </p>
          </InfoTip>
        </span>
      ),
      cell: (row) => <RoleCell row={row} ctx={ctx} />,
    },
    ...(ctx.canManage
      ? [
          {
            id: "actions",
            header: "Actions",
            align: "right",
            card: "block",
            width: "fit",
            cell: (row) => <ActionsCell row={row} ctx={ctx} />,
          } satisfies DataColumn<TeamRow>,
        ]
      : []),
  ];
}
