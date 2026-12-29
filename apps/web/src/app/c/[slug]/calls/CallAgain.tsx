"use client";

import { useState } from "react";
import { PhoneOutgoing } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { RadioGroup } from "@/components/arc/radio-group";
import { PlanCard } from "@/components/copilot/PlanCard";
import { ModalDialog } from "@/components/modalDialog";
import { FIELD, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";

/** What the dialler picker reads from an agent. */
export type Dialer = Pick<Agent, "id" | "name">;
import type { Session } from "@/lib/api/client";
import { usePeRegistration } from "@/lib/api/dltRegistration";
import { useProposePlan } from "@/lib/copilot/plans";
import { say } from "@/lib/words/say";

/**
 * "CALL AGAIN" — the Calls screen's retry of unanswered calls (D-893 L1, item 4).
 *
 * Shown when the log is narrowed to calls nobody answered. It does not dial: it asks the
 * server for the same plan Pip's `calls_place_bulk` makes (`POST /v1/copilot/plans`), over
 * the people whose LATEST call went unanswered — someone who answered a later call is not
 * rung again. The plan card then says who, the estimate, and who is left out and why
 * (do-not-call, consent, calling rules), and one Approve runs it as a campaign, so calling
 * hours, pacing and retries apply. Nothing here can bypass the gate: the plan re-asks it
 * for every person when it runs.
 *
 * How these people agreed to be called is ASKED, never defaulted: it is a statement the
 * business makes about its own records, and the launch gate holds them to it.
 */

/** What the server's `consent_source` accepts for a dialling plan, in the owner's words. */
const CONSENT = [
  { value: "inbound_enquiry", get label() { return say("They contacted us first"); } },
  { value: "existing_customer", get label() { return say("They are our customers"); } },
  { value: "web_form_optin", get label() { return say("They filled in our website form"); } },
  { value: "offline_form_optin", get label() { return say("They signed a form in person"); } },
] as const;

const KINDS = [
  { value: "service", get label() { return say("About something they asked for"); }, get hint() { return say("Following up what they asked about."); } },
  { value: "promotional", get label() { return say("To offer something new"); }, get hint() { return say("Needs your promotional calling registration."); } },
] as const;

/** The Calls screen's filters that carry over to "whose latest call", as the leads lens. */
export type CallAgainScope = {
  direction?: "inbound" | "outbound";
  fromDay?: string;
  toDay?: string;
  testCalls: boolean;
  /** The log narrowed to one agent's, one campaign's or one Inbound line's calls. */
  agentId?: string;
  campaignId?: string;
  inboundLineId?: string;
  /** Marked done or not, and whether a call-back is waiting. */
  followUp?: "done" | "not_done";
  callbackOpen?: boolean;
};

/** In place of `CallAgain` for a campaign that plays a message: a plan made there would have an agent
 *  talk to them. Each call's own Call back plays it. */
export function CallAgainOneByOne() {
  return (
    <div>
      <p className="text-body font-semibold text-ink">{say("Call again the ones who did not answer")}</p>
      <p className="text-meta text-ink-muted">This campaign plays a message. Open a call and press Call back to play it to them again.</p>
    </div>
  );
}

export function CallAgain({
  session,
  scope,
  dialers,
  dialersUnread = false,
}: {
  session: Session;
  scope: CallAgainScope;
  /** The agents that can place calls now (`canDialOut`); undefined while they load. */
  dialers: Dialer[] | undefined;
  /** The agents did not load, which is why the button waits. */
  dialersUnread?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [planned, setPlanned] = useState<{ id: string; scope: string } | null>(null);
  const now = JSON.stringify(scope);

  if (planned) {
    return (
      <>
        {planned.scope !== now ? (
          // The list has been narrowed another way since: its people are not the plan's.
          <p role="status" className="mb-2 text-meta text-ink-muted">
            {say("This plan is for your earlier filters, not the calls below.")}
          </p>
        ) : null}
        <PlanCard session={session} planId={planned.id} onDismiss={() => setPlanned(null)} />
      </>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink">{say("Call again the ones who did not answer")}</p>
          <p className="text-meta text-ink-muted">
            {dialersUnread
              ? say("Your agents did not load. Reload to call.")
              : dialers && dialers.length === 0
                ? say("No agent can call out right now.")
                : say("You see who and the cost first.")}
          </p>
        </div>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpen(true)} disabled={!dialers?.length}>
          <PhoneOutgoing aria-hidden className="h-4 w-4" />
          {say("Call again")}
        </button>
      </div>
      {open && dialers && dialers.length > 0 ? (
        <CallAgainDialog
          session={session}
          scope={scope}
          dialers={dialers}
          onClose={() => setOpen(false)}
          onPlanned={(id) => {
            setOpen(false);
            setPlanned({ id, scope: now });
          }}
        />
      ) : null}
    </>
  );
}

function CallAgainDialog({
  session,
  scope,
  dialers,
  onClose,
  onPlanned,
}: {
  session: Session;
  scope: CallAgainScope;
  dialers: Dialer[];
  onClose: () => void;
  onPlanned: (planId: string) => void;
}) {
  const propose = useProposePlan(session);
  // Promotional is offered only while WHYB Voice's telemarketer registration is live (D-838),
  // as on the new-campaign screen; the server refuses it otherwise.
  const promotionalOpen = usePeRegistration(session).data?.whyb_tm_active === true;
  const kinds = KINDS.filter((k) => k.value !== "promotional" || promotionalOpen);
  const feedback = useActionFeedback(propose, { errorDisplay: "inline" });
  const [agentId, setAgentId] = useState(dialers[0].id);
  const [kind, setKind] = useState<string | null>("service");
  const [consent, setConsent] = useState("");
  const [tried, setTried] = useState(false);

  const busy = feedback.status === "pending";
  const submit = () => {
    setTried(true);
    if (busy || !consent || !kind) return;
    propose.mutate(
      {
        tool: "calls_place_bulk",
        args: {
          lens: {
            last_outcome: "missed",
            ...(scope.direction ? { direction: scope.direction } : {}),
            ...(scope.fromDay ? { last_call_from: scope.fromDay } : {}),
            ...(scope.toDay ? { last_call_to: scope.toDay } : {}),
            ...(scope.testCalls ? {} : { test_calls: false }),
            ...(scope.agentId ? { agent_id: scope.agentId } : {}),
            ...(scope.campaignId ? { campaign_id: scope.campaignId } : {}),
            ...(scope.inboundLineId ? { inbound_line_id: scope.inboundLineId } : {}),
            ...(scope.followUp ? { follow_up: scope.followUp } : {}),
            ...(scope.callbackOpen !== undefined ? { callback_open: scope.callbackOpen } : {}),
          },
          lead_ids: null,
          agent_id: agentId,
          classification: kind,
          consent_source: consent,
        },
      },
      { onSuccess: (plan) => onPlanned(plan.id) },
    );
  };

  return (
    <ModalDialog
      title={say("Call again")}
      description={say("Next you see who, and the cost. Nothing runs until you approve.")}
      // Closed while it is made, the plan would wait in Approvals with nobody told.
      onClose={() => {
        if (!busy) onClose();
      }}
      actions={
        <>
          {/* Held while Show me the plan works; that button carries the spinner. */}
          <ActionButton variant="secondary" onClick={onClose} disabled={busy}>
            {say("Cancel")}
          </ActionButton>
          <ActionButton status={feedback.status} pendingLabel={say("Preparing…")} successLabel={say("Ready")} onClick={submit}>
            {say("Show me the plan")}
          </ActionButton>
        </>
      }
    >
      <form
        className="mt-4 space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field label={say("Who calls")}>
          {(control) => (
            <select {...control} value={agentId} onChange={(event) => setAgentId(event.target.value)} className={FIELD}>
              {dialers.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <RadioGroup
          label={say("What the calls are about")}
          options={kinds.map((k) => ({ value: k.value, label: k.label, hint: k.hint }))}
          value={kind}
          onChange={setKind}
        />
        <Field
          label={say("How did these people agree to be called?")}
          hint={say("Your answer is kept with the calls.")}
          error={tried && !consent ? say("Choose how they agreed to be called.") : null}
        >
          {(control) => (
            <select {...control} value={consent} onChange={(event) => setConsent(event.target.value)} className={FIELD}>
              <option value="">{say("Choose one")}</option>
              {CONSENT.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <ProblemNotice what={say("Could not make the plan.")} error={propose.error} />
      </form>
    </ModalDialog>
  );
}
