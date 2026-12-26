"use client";

/**
 * INVITE SOMEONE: "Invite [email] as [Staff]", over the list of people.
 * The role's one line of what it can do sits under the sentence, so the choice is made knowing
 * what it means. It replaced a drawer opened from the header: an invite is two fields, and
 * a drawer for two fields hid the one thing an owner comes to this screen to do.
 *
 * The link is emailed and never shown (D-190); what comes back is the confirmation
 * (`IssuedInvite`). Only an owner sees this section; the screen decides that.
 */

import { useEffect, useRef, useState } from "react";

import { FORM_SENTENCE, PickChip } from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { useFormValidation } from "@/components/formValidation";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD, ProblemNotice } from "@/components/ui";
import { ROLE_COPY, useInviteMember, type CreatedInvitation, type MemberRole } from "@/lib/api/members";
import { useClientSession } from "@/lib/api/session";

import { ROLES, ROLE_SHORT } from "./roles";
import { IssuedInvite } from "./teamRows";

/** What a link to the invite lands on. */
export const INVITE_ANCHOR = "invite-someone";

export function InviteInline({
  email,
  setEmail,
  role,
  setRole,
}: {
  email: string;
  setEmail: (email: string) => void;
  role: MemberRole;
  setRole: (role: MemberRole) => void;
}) {
  const session = useClientSession();
  const invite = useInviteMember(session);
  const inviteFeedback = useActionFeedback(invite, { errorDisplay: "inline" });
  const valid = useFormValidation();
  const emailField = valid.field("email", "Enter their email address.");
  const [issued, setIssued] = useState<CreatedInvitation | null>(null);
  // It stands under the button, which on a phone is at the foot of the screen.
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (issued) answer.current?.scrollIntoView?.({ block: "nearest" });
  }, [issued]);

  return (
    <div id={INVITE_ANCHOR} className="scroll-mt-5">
    <Panel>
      <h2 className="sr-only">Invite someone</h2>
      <form
        noValidate
        onSubmit={valid.onSubmit(() => {
          invite.mutate(
            { email: email.trim(), role },
            {
              onSuccess: (created) => {
                setIssued(created);
                setEmail("");
              },
            },
          );
        })}
      >
        <div className={FORM_SENTENCE}>
          <span data-word aria-hidden>
            Invite
          </span>
          {/* The email's refusal sits under its box, outside the label, so it is not folded into
              the field's accessible name. */}
          <div className="min-w-0 max-sm:basis-full sm:w-72">
            <label htmlFor={emailField.id} className="sr-only">
              Their email address
            </label>
            <input
              {...emailField}
              required
              type="email"
              value={email}
              // The box is emptied when the invite is sent, so nothing is typed into it meanwhile.
              readOnly={invite.isPending}
              onChange={(e) => {
                setEmail(e.target.value);
                setIssued(null);
                // A refusal ("already on this team") was about the address before this one.
                if (invite.error != null) invite.reset();
              }}
              autoComplete="off"
              placeholder="name@example.com"
              className={`${FIELD} mt-0!`}
            />
            {valid.error("email")}
          </div>
          <span data-word aria-hidden>
            as
          </span>
          <PickChip
            id="team-invite-role"
            label="Role"
            value={role}
            disabled={invite.isPending}
            options={ROLES.map((value) => ({ value, label: ROLE_COPY[value].label }))}
            onChange={(next) => setRole(ROLES.find((value) => value === next) ?? role)}
          />
          <ActionButton
            type="submit"
            status={inviteFeedback.status}
            successLabel="Sent"
            className="justify-center max-sm:w-full sm:ml-auto"
          >
            Send invite
          </ActionButton>
        </div>
        <p className="mt-2 text-meta text-ink-muted">
          {ROLE_COPY[role].label}: {ROLE_SHORT[role].charAt(0).toLowerCase() + ROLE_SHORT[role].slice(1)}
        </p>
        <p className="text-meta text-ink-muted">They get an email with a link. It works once, for 72 hours.</p>
        {invite.error != null && (
          <div className="mt-3">
            <ProblemNotice error={invite.error} />
          </div>
        )}
        {issued && (
          <div ref={answer} className="mt-3 scroll-mb-4">
            <IssuedInvite invitation={issued} />
          </div>
        )}
      </form>
    </Panel>
    </div>
  );
}
