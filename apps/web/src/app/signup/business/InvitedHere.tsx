"use client";

import { useMutation } from "@tanstack/react-query";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { PlainNotice, ProblemNotice } from "@/components/notice";
import { dropAnswers } from "@/lib/authn/lastPlace";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { joinWaiting, type WaitingInvitation } from "@/lib/authn/waitingInvitations";
import { clientConsoleUrl } from "@/lib/consoleOrigin";
import { lookup } from "@/lib/lookup";

/** The account's roles, as an invitation says them. */
const AS: Record<string, string> = { owner: "an owner", staff: "a staff member" };

/** Somebody who was invited and signed up here instead of opening the email: one press joins. */
export function InvitedHere({ invitations }: { invitations: readonly WaitingInvitation[] }) {
  return invitations.map((one) => <Invited key={one.id} invitation={one} />);
}

function Invited({ invitation }: { invitation: WaitingInvitation }) {
  const join = useMutation({
    ...SEND_NOW,
    mutationFn: () => joinWaiting(invitation.id),
    onSuccess: ({ slug }) => {
      dropAnswers();
      window.location.assign(clientConsoleUrl(`/c/${slug}`));
    },
  });
  const feedback = useActionFeedback(join, { errorDisplay: "inline" });
  const role = lookup(AS, invitation.role);
  return (
    <PlainNotice
      tone="info"
      title={`${invitation.business} invited you`}
      action={
        <ActionButton
          variant="secondary"
          status={join.isSuccess ? "pending" : feedback.status}
          pendingLabel="Joining…"
          aria-label={`Join ${invitation.business}`}
          onClick={() => {
            if (!join.isPending && !join.isSuccess) feedback.run();
          }}
        >
          Join
        </ActionButton>
      }
    >
      {invitation.invited_by ? `${invitation.invited_by} asked you to join` : "Join them"}
      {role ? ` as ${role}` : null}. To work there, you do not need this form.
      <ProblemNotice what="You have not joined yet." error={join.error} />
    </PlainNotice>
  );
}
