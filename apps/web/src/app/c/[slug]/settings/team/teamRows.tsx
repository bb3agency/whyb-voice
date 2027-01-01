"use client";

import { useState } from "react";
import { Mail } from "lucide-react";

import { RowMenu } from "@/components/arc/menu";
import { OpenUnder, PickChip, RowEnds, RowInfo, ThingRow } from "@/components/callSentence";
import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { NoticeBox, ProblemNotice, formatIST } from "@/components/ui";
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

/*
 * The team's rows: one per person on the account, and one per unused invitation. A row is about a
 * human being, so it is kept out of the screen that decides what may be done to them.
 */

type RowStatus = { id: string; status: FeedbackStatus; error: unknown };

const IDLE: Omit<RowStatus, "id"> = { status: "idle", error: null };

function statusFor(row: RowStatus | null, id: string): Omit<RowStatus, "id"> {
  return row?.id === id ? row : IDLE;
}

export type TeamContext = {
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

/** A person's initial, round, in their card's colour: an agent's mark is a square with a speech corner (`AgentMark`). */
function PersonMark({ name }: { name: string | null | undefined }) {
  return (
    <span
      aria-hidden
      className="inline-flex size-9 shrink-0 select-none items-center justify-center rounded-full bg-surface text-[0.8125rem] font-semibold leading-none text-(--place)"
    >
      {agentInitial(name)}
    </span>
  );
}

/** The role's list, white on the card's tint. */
const ROLE_CHIP = "contents [&_[data-chip]]:bg-surface [&_[data-chip]]:text-ink";

/**
 * One colleague, in the card of their role. Their role STAGES the choice and a second, named press commits it: mutating
 * straight from the list let one stray scroll wheel grant `org:manage`, including the power to
 * remove the person who granted it. The staged sentence says what the change does before it is made
 * (GOV.UK's check-answers shape); removal, which destroys access, gets the dialog instead.
 */
export function PersonRow({ member, email, ctx }: { member: Member; email: string | null; ctx: TeamContext }) {
  const who = member.name ?? "this member";
  const isMe = ctx.myId !== null && member.id === ctx.myId;
  const [staged, setStaged] = useState<MemberRole | null>(null);
  // Once the write lands `member.role` becomes the staged value, so this goes null on its
  // own: the Save button disappears because the change happened, not because of a timer.
  const pendingRole = staged && staged !== member.role ? staged : null;
  const busy = ctx.busyMember === member.id;
  const { status, error } = statusFor(ctx.roleStatus, member.id);
  return (
    <ThingRow
      mark={<PersonMark name={member.name} />}
      end={
        isMe ? (
          <span className="text-meta text-ink-muted">You</span>
        ) : !ctx.canManage ? null : (
          <RowEnds>
            <span className={ROLE_CHIP}>
              <PickChip
                label={`Role for ${who}`}
                value={staged ?? member.role}
                disabled={busy}
                options={ROLES.map((value) => ({ value, label: ROLE_COPY[value].label }))}
                onChange={(next) => setStaged(ROLES.find((value) => value === next) ?? null)}
              />
            </span>
            <RowMenu
              label={who}
              items={[
                {
                  id: "remove",
                  label: "Remove",
                  ariaLabel: `Remove ${who} from this account`,
                  tone: "danger",
                  onSelect: () => ctx.onRemove(member),
                },
              ]}
            />
          </RowEnds>
        )
      }
    >
      <span className="font-semibold">{member.name ?? "Unnamed member"}</span>
      {/* The reason where the control would have been: the API refuses self-directed changes
          so a mis-click cannot cost somebody their own access. */}
      {isMe && ctx.canManage ? (
        <RowInfo about="your own role">
          <p>Another owner can change it.</p>
        </RowInfo>
      ) : null}
      {ctx.showEmail && email ? (
        <span className="mt-0.5 block text-meta text-ink-muted">
          <WrapAddress>{email}</WrapAddress>
        </span>
      ) : null}
      <OpenUnder open={pendingRole !== null || error != null}>
        <div className="space-y-3">
          {pendingRole ? (
            <>
              <p className="text-body text-ink">
                {pendingRole === "owner"
                  ? `${who} gets billing and can remove anyone, including you.`
                  : `${who} loses billing and team access.`}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <ActionButton
                  variant="primary-sm"
                  status={status}
                  onClick={() => ctx.onRole(member, pendingRole)}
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
              </div>
            </>
          ) : null}
          {error != null && <ProblemNotice error={error} />}
        </div>
      </OpenUnder>
    </ThingRow>
  );
}

/** One unused invitation, with the whole address (D-436): an owner must be able to see that the
 *  address they typed is the one they meant, and to tell two invites at one domain apart. */
export function InviteRow({ invitation, ctx }: { invitation: PendingInvitation; ctx: TeamContext }) {
  const { status, error } = statusFor(ctx.resendStatus, invitation.id);
  const who = invitation.email;
  return (
    <ThingRow
      mark={
        <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-muted">
          <Mail className="size-4" />
        </span>
      }
      endBelow
      end={
        ctx.canManage ? (
          <RowEnds>
            <ActionButton
              variant="text"
              status={status}
              onClick={() => ctx.onResend(invitation)}
              aria-label={`Send the invite to ${who} again`}
              successLabel="Sent"
            >
              Send again
            </ActionButton>
            <RowMenu
              label={who}
              items={[
                {
                  id: "cancel",
                  label: "Cancel invite",
                  ariaLabel: `Cancel the invite to ${who}`,
                  tone: "danger",
                  onSelect: () => ctx.onRevoke(invitation),
                },
              ]}
            />
          </RowEnds>
        ) : null
      }
    >
      <span className="font-semibold">
        <WrapAddress>{who}</WrapAddress>
      </span>
      <span className="mt-0.5 block text-meta text-ink-muted">
        {roleLabel(invitation.role)}. Expires {formatIST(invitation.expires_at)}
      </span>
      <OpenUnder open={error != null}>
        <ProblemNotice error={error} />
      </OpenUnder>
    </ThingRow>
  );
}
