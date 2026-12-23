"use client";

/**
 * INVITE SOMEONE: their email, their role, Send invite, beside the list of people.
 * The role's one line of what it can do sits under the role, so the choice is made knowing
 * what it means. It replaced a drawer opened from the header: an invite is two fields, and
 * a drawer for two fields hid the one thing an owner comes to this screen to do.
 *
 * The link is emailed and never shown (D-190); what comes back is the confirmation
 * (`IssuedInvite`). Only an owner sees this section; the screen decides that.
 */

import { useEffect, useRef, useState } from "react";

import { Section } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD, FIELD_LABEL, ProblemNotice } from "@/components/ui";
import { ROLE_COPY, useInviteMember, type CreatedInvitation, type MemberRole } from "@/lib/api/members";
import { useClientSession } from "@/lib/api/session";

import { ROLES, ROLE_SHORT } from "./roles";
import { IssuedInvite } from "./teamRows";

/** Where the page's own "Invite someone" goes in one column, where this stands under everybody. */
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
    <Section panel title="Invite someone" description="They get an email with a link. It works once, for 72 hours.">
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
        {/* The email's refusal sits under its box, outside the label, so it is not folded into
            the field's accessible name. */}
        <div className="flex flex-col gap-3">
          <div className="min-w-0">
            <label htmlFor={emailField.id} className={FIELD_LABEL}>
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
              className={FIELD}
            />
            {valid.error("email")}
          </div>
          <div>
            <label htmlFor="team-invite-role" className={FIELD_LABEL}>
              Role
            </label>
            <select
              id="team-invite-role"
              value={role}
              disabled={invite.isPending}
              onChange={(e) => setRole(e.target.value as MemberRole)}
              className={FIELD}
            >
              {ROLES.map((value) => (
                <option key={value} value={value}>
                  {ROLE_COPY[value].label}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-meta text-ink-muted">{ROLE_SHORT[role]}</p>
          </div>
          <ActionButton
            type="submit"
            status={inviteFeedback.status}
            successLabel="Sent"
            className="w-full justify-center sm:w-auto sm:self-start"
          >
            Send invite
          </ActionButton>
        </div>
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
    </Section>
    </div>
  );
}
