"use client";

/**
 * INVITE SOMEONE: an email address and a role, on the white tile over the lists of people. What the
 * role opens stands under it part by part, so the choice is made knowing what it means.
 *
 * The link is emailed and never shown (D-190); what comes back is the confirmation
 * (`IssuedInvite`). Only an owner sees this section; the screen decides that.
 */

import { useEffect, useRef, useState } from "react";

import { Check, Send, X } from "lucide-react";

import { LightBand, LightTile } from "@/components/console/lightCards";
import { PILLS_ON_WHITE, PressPill } from "@/components/console/pressPill";
import { useFormValidation } from "@/components/formValidation";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD, ProblemNotice } from "@/components/ui";
import { ROLE_COPY, useInviteMember, type CreatedInvitation, type MemberRole } from "@/lib/api/members";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";

import { ROLES, roleReach } from "./roles";
import { IssuedInvite } from "./teamRows";

/** Staff first: it is who most invites are for. */
const OFFERED = [...ROLES].reverse();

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
  const own = useOwnWords();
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
      <LightBand light="green">
        <LightTile className="sm:px-5.5! sm:py-5!">
          <h2 className="text-title text-ink">Invite someone</h2>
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
            <div className="mt-3.5 flex flex-wrap items-start gap-2.5">
              {/* The email's refusal sits under its box, outside the label, so it is not folded into
                  the field's accessible name. */}
              <div className="min-w-0 flex-[1_1_16rem] max-sm:basis-full">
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
              <fieldset id="team-invite-role" data-place="green" className={`flex gap-2 ${PILLS_ON_WHITE}`}>
                <legend className="sr-only">Role</legend>
                {OFFERED.map((value) => (
                  <PressPill
                    key={value}
                    type="radio"
                    name="team-invite-role"
                    pressed={role === value}
                    disabled={invite.isPending}
                    onPress={() => setRole(value)}
                  >
                    {ROLE_COPY[value].label}
                  </PressPill>
                ))}
              </fieldset>
              <ActionButton type="submit" status={inviteFeedback.status} successLabel="Sent" className="justify-center max-sm:w-full">
                <Send aria-hidden className="size-4" />
                Send invite
              </ActionButton>
            </div>
            <ul aria-label={`What ${role === "owner" ? "an owner" : "staff"} can open`} className="mt-4 flex flex-wrap gap-x-4.5 gap-y-1.5 text-body">
              {roleReach(role, own).map(({ part, may }) => (
                <li key={part} className={`inline-flex items-center gap-1.25 ${may ? "font-semibold text-brand-strong dark:text-brand-bright" : "text-ink-muted"}`}>
                  {may ? <Check aria-hidden className="size-4 shrink-0" /> : <X aria-hidden className="size-3.75 shrink-0" />}
                  <span className="sr-only">{may ? "Yes:" : "No:"}</span>
                  {part}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-meta text-ink-muted">They get an email with a link. It works once, for 72 hours.</p>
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
        </LightTile>
      </LightBand>
    </div>
  );
}
