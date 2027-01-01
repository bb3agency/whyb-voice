"use client";

import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Hourglass, UserCheck, Users, type LucideIcon } from "lucide-react";

import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { CardName, TintCard } from "@/components/console/lightCards";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import {
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatCount,
  formatCountOf,
} from "@/components/ui";
import { WrapAddress } from "@/components/wrapAddress";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useActAccess, useMe } from "@/lib/api/hooks";
import {
  ROLE_COPY,
  useMembers,
  usePendingInvitations,
  useRemoveMember,
  useResendInvitation,
  useRevokeInvitation,
  useSetMemberRole,
  useTeamMembers,
  type Member,
  type MemberRole,
  type PendingInvitation,
} from "@/lib/api/members";
import { useBulkLeads, useLeadsUnderLens } from "@/lib/api/leads";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { useOwnWords } from "@/lib/api/ownWords";
import { counted } from "@/lib/ownWords";
import type { Place } from "@/lib/places";
import { say } from "@/lib/words/say";

import { ROLES, roleLine } from "./roles";
import { InviteInline } from "./InviteForm";
import { StaffMay } from "./StaffMay";
import { InviteRow, PersonRow, type TeamContext } from "./teamRows";

/**
 * Team — who has access to this account, and who may change that (ROADMAP M3).
 *
 * Until this screen existed, adding a colleague or taking someone's access away was a
 * support ticket that ended with a WHYB Voice operator running SQL. Three things about it
 * are decisions rather than layout:
 *
 * 1. **Every refusal is explained WHERE the control is.** A `staff` member sees the
 *    people list with no buttons and one sentence saying why; an impersonating operator
 *    (D-22) sees the same list and a different sentence. `useWriteAccess` is the one
 *    place in this app that answers "may this session write", and it distinguishes
 *    "you may not" from "we could not find out" — which matters here more than anywhere,
 *    because a dead Remove button on a permissions screen reads as a broken product and
 *    gets filed as one.
 * 2. **§52's rule, on a screen where the empty state is a security claim.** "You are the
 *    only person on this account" printed over a FAILED request is an invitation to
 *    re-invite people who already have access — and, worse, a quiet answer of "nobody
 *    else has access" to somebody who came here to check exactly that. Loading is a
 *    skeleton, failure is the refusal notice and nothing else, and the empty state is
 *    reachable only through a list the server actually sent.
 * 3. **The invite link is shown once and is never cached.** The API returns the raw
 *    token in the create response and cannot produce it again (only its SHA-256 is
 *    stored). It lives in component state until the page is left.
 *
 * Two API rules the screen renders rather than re-derives: you cannot change your own
 * role or remove yourself (the row says so instead of offering a control the server
 * refuses), and the last owner cannot be demoted or removed (the API is the authority;
 * the note under the list says the rule out loud so it is not discovered as an error).
 */

export function TeamScreen() {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const me = useMe(session);
  const members = useMembers(session);
  const invitations = usePendingInvitations(session);

  /**
   * `org:manage` — the permission the API requires for every write on this surface.
   * Reading the team is `org:read`, so a support session keeps the list and loses the
   * buttons, which is exactly the split the endpoints implement. ⚠ THE REASON FOR THAT
   * SPLIT CHANGED: it used to be D-22 refusing `org:manage` to an impersonating operator;
   * it is now the named act below, because the permission itself came back.
   */
  // `useActAccess`, NOT `useWriteAccess`: a view-as operator KEEPS `org:manage`
  // (D-587 made it writable), and the server then refuses `org.membership` inside it —
  // an invitation is an access grant that outlives the session. Asking only the
  // permission rendered working Invite and Remove buttons that the API refused.
  const write = useActAccess(
    session,
    "org:manage",
    "org.membership",
    "change who is on this team",
  );

  const changeRole = useSetMemberRole(session);
  // The staged Save button leaves the row once the role lands, so the change is confirmed
  // in a toast; a refusal is said under the row that was pressed.
  const changeRoleFeedback = useActionFeedback(changeRole, {
    errorDisplay: "inline",
    successToast: (_data, vars) => {
      const person = members.data?.find((member) => member.id === vars.userId);
      return `${person?.name ?? "Their role"} is now ${ROLE_COPY[vars.role].label}`;
    },
  });
  const remove = useRemoveMember(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  // The removed person's leads, handed to the owner in one move (e2e audit OB-35): the
  // same bulk action the Leads screen runs, scoped to the leads still assigned to them.
  const handover = useBulkLeads(session);
  const handoverFeedback = useActionFeedback(handover, { errorDisplay: "inline" });
  // Who was removed last, until the notice is closed. How many leads are still theirs is read
  // again after a refusal: "9 leads match now, not 8" can only be answered with the new number.
  const [removed, setRemoved] = useState<{
    id: string;
    name: string;
    leads: number;
    alerts: number;
    webhooks: number;
    takesCallsAs: string | null;
  } | null>(null);
  // The row and its Remove button are gone, and on a phone the answer is above the screen.
  const answer = useRef<HTMLDivElement>(null);
  const removedId = removed?.id;
  useEffect(() => {
    if (!removedId) return undefined;
    // After the closing dialog has put the focus back.
    const show = window.setTimeout(() => {
      answer.current?.scrollIntoView?.({ block: "center" });
      answer.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(show);
  }, [removedId]);
  const theirLeads = useLeadsUnderLens(
    session,
    { assigned_to: removed?.id },
    { limit: 1 },
    removed !== null && handover.isError,
  );
  const leadsLeft =
    removed === null || handover.isSuccess ? 0 : ((handover.isError ? theirLeads.data?.total : null) ?? removed.leads);
  const revoke = useRevokeInvitation(session);
  // A cancelled invitation leaves the table, so its outcome is said in a toast.
  const revokeFeedback = useActionFeedback(revoke, {
    errorDisplay: "inline",
    successToast: (_data, id) => {
      const invite = Array.isArray(invitations.data) ? invitations.data.find((one) => one.id === id) : undefined;
      return invite ? `Invite to ${invite.email} cancelled` : "Invite cancelled";
    },
  });
  const resend = useResendInvitation(session);
  const resendFeedback = useActionFeedback(resend, { errorDisplay: "inline" });

  /*
   * THE ADDRESS AND THE ROLE ARE HELD HERE, not in `InviteForm`, because the copilot
   * declaration below reads both — an assistant told "the invite box is empty" while it
   * is filled in has been handed a fact about the screen that is not true of the screen.
   */
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("staff");

  /**
   * The colleague an owner has asked to remove, held until they confirm it.
   *
   * "Remove" used to revoke a person's access to the whole account on one click, from a
   * button styled `SECONDARY_BUTTON_SM` — the same visual class as a benign action, which
   * is the pairing NN/g names as dangerous UX. The page then reported how many leads were
   * left stranded, which is a consequence disclosed AFTER the fact; the dialog says it
   * before.
   *
   * The whole member, so the dialog can name the person. "Remove this member?" confirms
   * that a removal was intended and says nothing about whose.
   */
  const [removing, setRemoving] = useState<Member | null>(null);
  const [cancelling, setCancelling] = useState<PendingInvitation | null>(null);

  /* Colleagues' email addresses are owner-only (`org:manage`), so the roster is not even
     requested for a session that may not read it, or while `/v1/me` has not said. The
     column appears only when the roster arrived; a failed read says so under the table
     rather than passing for a team with no addresses. */
  const mayReadRoster =
    me.data !== undefined && me.data.permissions.includes("org:manage");
  const roster = useTeamMembers(session, { enabled: mayReadRoster });
  const emailById = new Map<string, string>();
  if (roster.data) for (const person of roster.data) emailById.set(person.id, person.email);

  // The name the person being removed is under on the list callers are handed to.
  const stillTakesCalls =
    (removing && roster.data?.find((person) => person.id === removing.id)?.takes_calls_as) || null;

  /* `.data`, never `.data ?? []` — the difference between "the server said none" and
     "the server did not answer" is this screen's whole honesty (§52). */
  const people = members.data;
  // `Array.isArray`, not a cast: a list endpoint answering with anything else is no list.
  const pending = Array.isArray(invitations.data) ? invitations.data : undefined;
  const myId = me.data?.user_id ?? null;

  /*
   * THE TEAM, DECLARED TO THE ASSISTANT (`lib/copilot/registry.ts`).
   *
   * ## Not one colleague's name or address
   *
   * Every row on this screen is a real person and their email. The counts and the ROLE
   * SPLIT are what answer the questions this screen is opened with — "who can change
   * billing", "why can my receptionist not export leads" — and they name nobody.
   *
   * ## The invite address is declared, and is neither writable nor sent
   *
   * It is `personal: "email"`, so it leaves as `«EMAIL_1»` (D-127 G-2), and it is
   * `writable: false` because inviting somebody into a business's account is a decision
   * about a specific human being; an assistant that invented an address would be handing
   * a stranger the client's CRM. The ROLE beside it IS writable: it is a two-value enum,
   * it is the half people actually get wrong, and it grants nothing on its own — nobody
   * is invited until the owner presses the button.
   */
  useCopilotSurface({
    route: "/c/{slug}/settings/team",
    title: "Who is on this team",
    realm: "client",
    fields: [
      {
        id: "team-invite-email",
        label: "Email address to invite",
        type: "text",
        value: email,
        writable: false,
        personal: "email",
        help: `Typed by the owner. ${ASSISTANT_NAME} is told whether it is filled in, never what it says.`,
      },
      {
        id: "team-invite-role",
        label: "What the invited person may do",
        type: "select",
        value: role,
        options: ROLES.map((value) => ({
          value,
          label: ROLE_COPY[value].label,
        })),
        help: "Owner can change billing and settings; staff works the list of people.",
      },
    ],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: people
          ? "the team below has loaded"
          : members.error
            ? "the team failed to load, so nobody is listed"
            : "still loading",
      },
      {
        key: "members",
        label: "People on the account",
        value: people ? String(people.length) : "not known",
      },
      {
        key: "role_split",
        label: "How many hold each role",
        value: people
          ? ROLES.map(
              (value) =>
                `${value}: ${people.filter((member) => member.role === value).length}`,
            ).join(", ")
          : "not known",
      },
      {
        key: "pending_invitations",
        label: "Invitations sent and not yet accepted",
        value: pending ? String(pending.length) : "not known",
      },
      {
        key: "may_change",
        label: "May this session invite, re-role or remove anyone?",
        value: write.allowed
          ? "yes"
          : `no — ${write.reason ?? "no reason given"}`,
      },
    ],
    apply: (items) => {
      for (const item of items) {
        if (item.field_id !== "team-invite-role") continue;
        const next = ROLES.find((value) => value === asText(item.value));
        if (next !== undefined) setRole(next);
      }
    },
  });

  const ctx: TeamContext = {
    myId,
    canManage: write.allowed,
    showEmail: roster.data !== undefined,
    busyMember:
      changeRole.isPending
        ? (changeRole.variables?.userId ?? null)
        : remove.isPending
          ? (remove.variables ?? null)
          : null,
    roleStatus: changeRole.variables
      ? { id: changeRole.variables.userId, ...changeRoleFeedback }
      : null,
    resendStatus: resend.variables ? { id: resend.variables, ...resendFeedback } : null,
    onRole: (member, next) =>
      changeRole.mutate({
        userId: member.id,
        role: next,
        // The CAS guard: the role this row was RENDERING, so a change made by another
        // owner in the meantime is reported, not overwritten.
        expectedRole: member.role as MemberRole,
      }),
    onRemove: setRemoving,
    onRevoke: setCancelling,
    onResend: (invitation) => resend.mutate(invitation.id),
  };

  const row = (member: Member) => <PersonRow key={member.id} member={member} email={emailById.get(member.id) ?? null} ctx={ctx} />;

  const team = (
    <>
      {members.error != null || invitations.error != null || members.isLoading || people?.length === 0 ? (
        <Panel className="space-y-4">
      {members.error != null && (
        <ProblemNotice error={members.error} what={say("Your team did not load.")} onRetry={() => members.refetch()} />
      )}
      {invitations.error != null && (
        <ProblemNotice error={invitations.error} what="Your unused invites did not load." onRetry={() => invitations.refetch()} />
      )}

      {/* Loading is a skeleton; a failure is the notice above and NOTHING else. There is
          deliberately no "you are the only member" fallback: wrong, it sends an owner off to
          re-invite people who already have access. */}
      {members.isLoading ? (
        <Skeleton rows={4} label="Loading your team" />
      ) : people?.length === 0 ? (
        <EmptyState illustration={<EmptySketch kind="leads" />}
          message="Your team did not load"
          action={
            <button type="button" className={SECONDARY_BUTTON} onClick={() => void members.refetch()}>
              Try again
            </button>
          }
        />
      ) : null}
        </Panel>
      ) : null}

      {removed && (
        <div ref={answer} tabIndex={-1} className="outline-none">
        <NoticeBox
          tone={leadsLeft > 0 ? "warn" : "ok"}
          role="status"
          title={`${removed.name} can no longer sign in`}
          action={
            <span className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:flex-col max-sm:items-stretch">
              {leadsLeft > 0 && myId !== null && (
                <ActionButton
                  variant="secondary"
                  status={handoverFeedback.status}
                  pendingLabel="Moving…"
                  onClick={() =>
                    handover.mutate({
                      lens: { assigned_to: removed.id },
                      body: { scope: "filter", action: "assign", assign_to: myId, expected_count: leadsLeft },
                    })
                  }
                >
                  Give their {own.people} to me
                </ActionButton>
              )}
              {leadsLeft > 0 && (
                <Link href={href(`/c/${session.orgSlug}/leads`)} className={`${SECONDARY_BUTTON} justify-center`}>
                  Choose who gets them
                </Link>
              )}
              <button type="button" onClick={() => setRemoved(null)} className={TEXT_ACTION}>
                Close
              </button>
            </span>
          }
        >
          {handover.isSuccess
            ? `${counted(formatCount(handover.data.changed + handover.data.unchanged), handover.data.changed + handover.data.unchanged, own.person, own.people)} now with you.`
            : leadsLeft > 0
              ? `${counted(formatCount(leadsLeft), leadsLeft, own.person, own.people)} still assigned to them.`
              : null}
          {removed.alerts > 0 && <span className="block">Alerts about callers no longer go to them.</span>}
          {removed.webhooks > 0 && (
            <span className="block">
              Sending to {removed.webhooks === 1 ? "a destination" : `${formatCount(removed.webhooks)} destinations`} their
              programs set up is paused.{" "}
              <Link href={href(`/c/${session.orgSlug}/integrations`)} className={TEXT_ACTION}>
                See Integrations
              </Link>
            </span>
          )}
          {removed.takesCallsAs ? (
            <span className="block">
              Their phone stays on your list of people who take calls, as {removed.takesCallsAs}.{" "}
              <Link href={href(`/c/${session.orgSlug}/settings/business`)} className={TEXT_ACTION}>
                Take it off
              </Link>
            </span>
          ) : null}
          {/* One notice that changes its words: a second bar inside this one would say two
              things are wrong. */}
          {handover.error != null && (
            <span role="alert" className="block text-danger">
              {handover.error.message}
            </span>
          )}
        </NoticeBox>
        </div>
      )}

      {people && people.length > 0 ? <h2 className="sr-only">People who can sign in</h2> : null}
      {/* On a phone the unused invites come last; beside the staff they stand under the owners. */}
      <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
        {people && people.length > 0 ? (
          <>
            <RoleCard
              icon={UserCheck}
              place="evening"
              title="Owners"
              line={roleLine("owner", own)}
              people={people.filter((member) => member.role === "owner")}
              info={<p>The last owner cannot be removed or made staff. To change your own role, ask another owner.</p>}
              row={row}
            />
            <RoleCard
              icon={Users}
              place="sea"
              title="Staff"
              line={roleLine("staff", own)}
              people={people.filter((member) => member.role !== "owner")}
              className="lg:col-start-2 lg:row-span-2 lg:row-start-1"
              row={row}
            >
              {people.some((member) => member.role === "staff") ? <StaffMay canChange={write.allowed} /> : null}
            </RoleCard>
          </>
        ) : null}
        {pending && pending.length > 0 ? (
          <section aria-label="Unused invites" className="rounded-[1.125rem] border border-line bg-surface p-4 pb-1.5 sm:p-4.5 sm:pb-2">
            <CardName icon={Hourglass} place="festival">
              {`${formatCountOf(pending.length, "invite")} waiting`}
            </CardName>
            <ul className="mt-2.5 divide-y divide-line border-t border-line">
              {pending.map((invitation) => (
                <InviteRow key={invitation.id} invitation={invitation} ctx={ctx} />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      {people && people.length > 0 && roster.isError ? (
        <p className="text-meta text-ink-muted">
          Emails did not load.{" "}
          <button type="button" onClick={() => void roster.refetch()} className={TEXT_ACTION}>
            Try again
          </button>
        </p>
      ) : null}
      {people && people.length > 0 && me.data && !mayReadRoster ? (
        <p className="text-meta text-ink-muted">Owners also see the emails of people who have joined.</p>
      ) : null}
    </>
  );

  return (
    <PageStack>
      {/* Counts only from lists the server actually sent: "1 person" while a request is in
          flight, or "0 unused invites" over a failed one, is a claim about who has access to
          this business made on no evidence. */}
      <PageTop />
      <RestrictionNote reason={write.reason} />
      {write.allowed ? <InviteInline email={email} setEmail={setEmail} role={role} setRole={setRole} /> : null}
      {team}

      {/* Closes only on success. A refused removal (the last owner, a stale row) leaves the
          person on the account, and closing the dialog would say otherwise. */}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name ?? "this member"} from this account?`}
          confirmLabel="Remove their access"
          pendingLabel="Removing…"
          cancelLabel="Keep their access"
          status={removeFeedback.status}
          error={remove.error}
          onCancel={() => {
            remove.reset();
            setRemoving(null);
          }}
          onConfirm={() =>
            remove.mutate(removing.id, {
              onSuccess: (done) => {
                // The hand-over above belongs to the removal it followed: without this, the
                // next person's notice says the last person's leads "now with you" and
                // offers nothing for theirs.
                handover.reset();
                setRemoved({
                  id: done.user_id,
                  name: removing.name ?? "This member",
                  leads: done.leads_still_assigned,
                  alerts: done.alerts_stopped,
                  webhooks: done.webhooks_stopped,
                  takesCallsAs: done.takes_calls_as,
                });
                setRemoving(null);
              },
            })
          }
        >
          <p>They are signed out at once. You can invite them back later.</p>
          {/* Said BEFORE the click; the "Access removed" notice reports it afterwards,
              which is the wrong moment to learn it. */}
          <p>Their {own.people} stay assigned to them. Invites they sent that nobody used stop working.</p>
          {stillTakesCalls ? (
            <p>
              Their phone stays on your list of people who take calls, as {stillTakesCalls}. Take it
              off under People who take calls in your business profile.
            </p>
          ) : null}
        </ConfirmDialog>
      )}
      {cancelling && (
        <ConfirmDialog
          title="Cancel this invite?"
          confirmLabel="Cancel invite"
          pendingLabel="Cancelling…"
          cancelLabel="Keep it"
          status={revokeFeedback.status}
          error={revoke.error}
          onCancel={() => {
            revoke.reset();
            setCancelling(null);
          }}
          onConfirm={() => revoke.mutate(cancelling.id, { onSuccess: () => setCancelling(null) })}
        >
          <p>
            The link we sent to <WrapAddress>{cancelling.email}</WrapAddress> stops working.
          </p>
        </ConfirmDialog>
      )}
    </PageStack>
  );
}

/** Everybody who holds one role, with what it opens under its name. */
function RoleCard({
  icon,
  place,
  title,
  line,
  people,
  info,
  className = "",
  row,
  children,
}: {
  icon: LucideIcon;
  place: Place;
  title: string;
  line: string;
  people: readonly Member[];
  info?: ReactNode;
  className?: string;
  row: (member: Member) => ReactNode;
  /** Under the people. */
  children?: ReactNode;
}) {
  return (
    <div className={`grid ${className}`}>
      <TintCard
        icon={icon}
        place={place}
        title={title}
        end={
          people.length > 0 ? (
            <span className="flex items-center gap-1.5">
              {info ? (
                <InfoTip label={title.toLowerCase()} align="end">
                  {info}
                </InfoTip>
              ) : null}
              <span className="text-body font-semibold text-ink tabular-nums">{formatCount(people.length)}</span>
            </span>
          ) : null
        }
      >
        {people.length === 0 ? (
          <>
            <p className="mt-3 text-title text-ink">Nobody yet</p>
            <p className="text-body text-ink-muted">{line}</p>
          </>
        ) : (
          <>
            <p className="mt-2 text-body text-ink">{line}</p>
            <ul aria-label={title} className="mt-1.5 divide-y divide-ink/[0.07] border-t border-ink/[0.07]">
              {people.map(row)}
            </ul>
          </>
        )}
        {children}
      </TintCard>
    </div>
  );
}
