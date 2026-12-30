"use client";

/**
 * ONE PHONE NUMBER, AND THE THREE FACTS THAT DECIDE WHETHER IT RINGS ANYTHING.
 *
 * Primary job: *say who answers this number, and let an operator change it.*
 *
 * The row exists as its own module because it carries the whole of D-576. Until it
 * shipped, `phone_numbers.agent_id` had exactly one writer and it was the INSERT — no
 * screen, no route and no service ever moved it afterwards — so every number on this
 * platform was attached to nobody while every console row looked complete. The publish of
 * the client's receptionist reported success and the phone did not ring.
 *
 * Two states are therefore printed as the loudest thing on the row, in this order:
 *
 * 1. **Nobody answers it.** Foreground, never disclosed (UX §3: high consequence never
 *    discloses), with the picker that fixes it on the same row rather than behind a menu.
 * 2. **The voice platform has no handle for it** (`engine_linked`), which is D-537's half
 *    of the same sentence: an agent attached to such a number still cannot answer it.
 *
 * The agent picker is a native `<select>` inside its own `<label>` — implicit association,
 * because two rows editing two records on one screen collide on any id scheme (UX §8.1).
 */

import { useState } from "react";
import { FileX, PhoneOff } from "lucide-react";

import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { ConfirmDialog } from "@/components/confirmDialog";
import { AgentMark } from "@/components/console/agentMark";
import { InfoTip } from "@/components/console/infoTip";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import {
  FIELD_INLINE,
  ProblemNotice,
  formatPhone,
} from "@/components/ui";
import type { components } from "@/lib/api/schema";
import {
  useSetNumberAgent,
  useSetNumberEngineRef,
  type TenantNumberCost,
} from "@/lib/api/numbers";
import { carrierRent } from "@/lib/numberDisplay";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { SavedNote, StatusPill, sentenceCase } from "@/components/admin/kit";
import { useClientName } from "../clientRows";

type Agent = components["schemas"]["AgentOut"];

/** No agent, spelled as a wire value the `<select>` can hold. Empty string is the one
 *  option value a native select renders without inventing a sentinel id. */
const DETACHED = "";

export function NumberRow({
  number,
  tenantId,
  agents,
  agentsFailed,
  canWrite,
  onRelease,
}: {
  number: TenantNumberCost;
  tenantId: string;
  /** The tenant's agents, or undefined while we have no answer — never an empty array
   *  standing in for one (`tests/surfaceStatesGuard.test.ts`). */
  agents: Agent[] | undefined;
  agentsFailed: boolean;
  canWrite: boolean;
  /** Take it off this client: kept in our account, or given up for good. */
  onRelease: (keep: boolean) => void;
}) {
  const clientName = useClientName(tenantId);
  const attach = useSetNumberAgent(tenantId);
  const link = useSetNumberEngineRef(tenantId);
  // Inline throughout: each write's refusal and the server's outcome sentence sit on the
  // row, beside the control that sent it. The select has no face of its own, so its
  // pending state is the "Saving…" beside it.
  const attachFeedback = useActionFeedback(attach, { errorDisplay: "inline" });
  const linkFeedback = useActionFeedback(link, { errorDisplay: "inline" });
  const [ref, setRef] = useState("");
  const [silencing, setSilencing] = useState(false);
  useUnsavedGuard(ref.trim() !== "");

  // Any agent can hold a number; it does what the agent does (an agent that only makes
  // calls calls out from it). Deleted agents are excluded: archiving RELEASES an agent's
  // numbers on purpose.
  const answering = agents?.filter((agent) => agent.status !== "archived");
  const shownAgent = attach.isPending ? attach.variables.agentId : number.agent_id;

  return (
    <li className="space-y-3 py-3 text-body">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 lg:flex-nowrap">
        <p className="flex shrink-0 items-center font-semibold tabular-nums text-ink sm:w-52">
          <span>
            {formatPhone(number.e164)}
            <InfoTip label={`number ${formatPhone(number.e164)}`} afterWords>
              <p>{sentenceCase(number.series)}.</p>
              <p>
                {number.engine_owned ? "We bought it" : "The client's own connection"}
                {number.engine_owned && number.monthly_rental_usd
                  ? `, ${carrierRent(number.monthly_rental_usd, number.rent_currency, number.monthly_rental_inr)} a month`
                  : ""}
                .
              </p>
            </InfoTip>
          </span>
        </p>
        {/* THE SENTENCE THAT WAS MISSING FROM EVERY SCREEN (D-576): why it rings nobody. `answers`
            is the server's verdict through the rule the platform attachment follows: since D-1019 a
            number set to an agent rings only through a live line, so the agent's name alone is not
            "answered by". The list names the agent, so a number that answers adds only its line. */}
        <div className="min-w-0 flex-1 basis-60 text-ink-muted max-sm:order-last max-sm:basis-full">
          {number.released ? (
            "Released and no longer charged"
          ) : number.answers && number.agent_name ? (
            agentsFailed || answering === undefined ? (
              `Answered by ${number.agent_name}${number.line_name ? ` on the line ${number.line_name}` : ""}.`
            ) : number.line_name ? (
              `On ${number.line_name}`
            ) : null
          ) : (
            <span className="text-meta font-semibold text-warn">
              {number.agent_name
                ? (number.silent_reason ?? `Set to ${number.agent_name}, but nothing answers it.`)
                : "No agent answers this number. Calls reach nobody, even if a publish says success."}
            </span>
          )}
          {!number.released && number.held_by && !number.usable_now && (
            <span className="block text-meta">
              Not usable for outgoing calls. Rings only while {number.held_by} answers it.
            </span>
          )}
        </div>
        {/* In red: a number that rings nobody is what an operator opens this page to find. */}
        {!number.released && !number.answers && <StatusPill tone="stop">Nobody answers</StatusPill>}
        {!number.released && number.held_by && !number.usable_now && (
          <StatusPill tone="warn">Held by {number.held_by}</StatusPill>
        )}
        {!number.released && (
          // Under the number on a phone, whole: beside it, it left the menu a line of its own.
          <div className="flex flex-wrap items-center gap-2 max-sm:order-1 max-sm:basis-full">
            {agentsFailed ? (
              <p className="text-meta text-ink-muted">
                Their agents did not load. Reload the page to try again.
              </p>
            ) : answering === undefined ? (
              <p className="text-meta text-ink-muted">Reading this client&apos;s agents…</p>
            ) : (
              <label className="relative flex items-center max-sm:w-full">
                <span className="sr-only">Answered by</span>
                {shownAgent && (
                  <AgentMark
                    id={shownAgent}
                    name={agents?.find((agent) => agent.id === shownAgent)?.name ?? number.agent_name ?? "Agent"}
                    size="sm"
                    className="pointer-events-none absolute left-2.5"
                  />
                )}
                <select
                  className={`${FIELD_INLINE} ${shownAgent ? "pl-9!" : ""} max-sm:w-full sm:max-w-56`}
                  // The choice being saved, not the old one: a list that snapped back while it
                  // saved read as refused.
                  value={shownAgent ?? DETACHED}
                  disabled={!canWrite || attach.isPending}
                  onChange={(ev) => {
                    if (ev.target.value !== DETACHED) attach.mutate({ numberId: number.id, agentId: ev.target.value });
                    // Asked first: this one silences a number that rings, and an arrow key is enough to pick it.
                    else if (number.answers) {
                      resetIfSettled(attach);
                      setSilencing(true);
                    } else attach.mutate({ numberId: number.id, agentId: null });
                  }}
                >
                  <option value={DETACHED}>Nobody, so it does not ring</option>
                  {/* An agent that is not in the list still holds the number: without its own option
                      the box would show "Nobody". */}
                  {number.agent_id && !answering.some((agent) => agent.id === number.agent_id) ? (
                    <option value={number.agent_id}>{number.agent_name ?? "An agent not in this list"}</option>
                  ) : null}
                  {answering.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                      {agent.status === "live" ? "" : ` (${agent.status})`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {attach.isPending && <span role="status" className="text-meta text-ink-muted">Saving…</span>}
            {attachFeedback.status === "success" && attach.data && attach.data.bound > 0 && <SavedNote />}
          </div>
        )}
        {number.engine_owned && !number.released && canWrite && (
          <span className="max-sm:ml-auto">
            <RowMenu
              label={formatPhone(number.e164)}
              items={[
                {
                  id: "take-back",
                  label: "Take it back",
                  icon: <FileX aria-hidden className="h-4 w-4" />,
                  onSelect: () => onRelease(true),
                },
                {
                  id: "release",
                  label: "Give it up for good",
                  tone: "danger",
                  icon: <PhoneOff aria-hidden className="h-4 w-4" />,
                  onSelect: () => onRelease(false),
                },
              ]}
            />
          </span>
        )}
      </div>
      {attach.error && !silencing && <ProblemNotice error={attach.error} />}
      {silencing && (
        <ConfirmDialog
          title={`Stop ${formatPhone(number.e164)} from ringing?`}
          confirmLabel="Stop it"
          pendingLabel="Saving…"
          status={attachFeedback.status}
          error={attach.error}
          onCancel={() => setSilencing(false)}
          onConfirm={() => attach.mutate({ numberId: number.id, agentId: null }, { onSuccess: () => setSilencing(false) })}
        >
          <p>
            {number.agent_name ?? "An agent"} answers it for {clientName} now. Callers will reach nobody until you choose an agent again.
          </p>
        </ConfirmDialog>
      )}
      {/* The server's own counts, never a cheerier sentence composed here: "we told
          the platform and it refused" and "the platform now answers" are different
          outcomes and an operator has to be able to tell them apart. */}
      {attach.data && attachedSentence(attach.data) && (
        <p role="status" className="text-meta text-ink-muted">{attachedSentence(attach.data)}</p>
      )}

      {!number.engine_linked && !number.released && (
        <div className="max-w-xl space-y-2 border-l-2 border-warn pl-3">
          <p className="text-meta text-ink-muted">
            Not linked to the voice platform, so it cannot ring. Paste its id from the
            platform&apos;s number list.
          </p>
          {link.error && <ProblemNotice error={link.error} />}
          <div className="flex flex-wrap gap-2">
            <input
              aria-label={`Voice platform identifier for ${formatPhone(number.e164)}`}
              className={`flex-1 basis-80 font-mono ${FIELD_INLINE}`}
              value={ref}
              disabled={!canWrite}
              onChange={(ev) => setRef(ev.target.value.trim())}
              placeholder="3c90c3cc0d444b5088888dd25736052a"
            />
            <ActionButton
              variant="secondary"
              status={linkFeedback.status}
              pendingLabel="Linking…"
              successLabel="Linked"
              disabled={!canWrite || !ref}
              onClick={() => link.mutate({ numberId: number.id, ref }, { onSuccess: () => setRef("") })}
            >
              Link and route
            </ActionButton>
          </div>
        </div>
      )}
      {/* Outside the block above, which goes as soon as the number is linked. */}
      {link.data &&
        (link.data.failed > 0 ? (
          <p role="status" className="text-meta text-ink-muted">
            Linked, but the voice platform refused it. Not answering yet.
          </p>
        ) : (
          <SavedNote>
            {link.data.bound > 0
              ? "Linked, and the agent now answers it."
              : "Linked. It starts answering when the agent is published."}
          </SavedNote>
        ))}
    </li>
  );
}

type Attached = components["schemas"]["NumberAgentOut"];

/** What the platform was told, from the server's binding counts (D-576). Null when it now
 *  answers with the agent the list names: that is only "Saved". */
function attachedSentence(data: Attached): string | null {
  if (data.failed > 0) {
    return "Saved, but the voice platform refused it. Not answering yet.";
  }
  if (data.bound > 0) return null;
  if (data.released > 0) return "Saved, and the voice platform no longer answers this number.";
  return "Saved. It will start answering when that agent is published.";
}
