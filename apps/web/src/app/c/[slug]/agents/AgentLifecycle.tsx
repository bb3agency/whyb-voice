"use client";

/**
 * Putting an agent on the phone, taking it off, and deleting it (D-440, D-527).
 *
 * ## What each button actually does on the server, because the copy has to match
 *
 * These are not column writes and the screen must not describe them as if they were:
 *
 * - **Switch on** is a PUBLISH. "Active" is a claim about the voice platform — that it is
 *   holding this agent's script, its voice and the truthful-answer directive — and D-64
 *   made `publish_agent` prove that by reading the agent back before any column says
 *   `live`. So switching on can legitimately FAIL, and the two ways it commonly does are
 *   worth a client understanding rather than being surprised by: an agent with no script
 *   yet (`agent_has_no_script`) and a voice platform that did not answer. Both arrive as
 *   problem+json with a remediation, which is what `ProblemNotice` renders.
 * - **Switch off** and **Delete** reach the engine too. `phone_numbers.agent_id` is our
 *   record of which numbers this agent answers, and both movers RELEASE them (D-420) —
 *   because a switched-off agent whose numbers still answer is a client's line still being
 *   picked up by an AI they switched off.
 * - **Restore** lands in the INACTIVE state, never straight back on the phone. The engine
 *   may have been reconfigured or drifted while the agent sat retired, and the only thing
 *   that can establish what it is holding is a publish with its read-back — so the owner
 *   switches it on deliberately, which runs that proof.
 *
 * ## Why switching off and deleting are asked about and the others are not
 *
 * Both stop calls the client's customers are making, so each opens a dialog that says what
 * stops (`AgentDialogs.tsx`). Neither asks for a typed word: restore and switch on are one
 * button away.
 *
 * ## "Delete" is the client's word for the server's `archive` (D-527)
 *
 * The founder asked for a delete on every agent, and delete is the word a business owner
 * looks for; `archive` stays the server's, on the endpoint, the status, the audit action
 * and the column. The dialog says what survives. The server refuses to delete a live agent,
 * so on one the same dialog offers switching off first.
 */

import Link from "next/link";
import { MessageSquareText, Power, PowerOff, Trash2, Undo2 } from "lucide-react";

import {
  ProblemNotice,
  SECONDARY_BUTTON,
} from "@/components/ui";
import type { LifecycleMove, LifecycleResult } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";
import { laterOnLines } from "@/lib/laterOnLines";
import { useFromHere } from "@/lib/useWayBack";
import { ApiProblem } from "@/lib/api/client";
import { ProfileBlockers, blockersFromProblem } from "@/components/businessProfile/ProfileBlockers";
import { PaperworkButton } from "@/components/paperwork/PaperworkButton";
import { paperworkKinds } from "@/components/paperwork/context";
import { fixDestination } from "../campaigns/blockerCopy";

interface MoveCopy {
  /** What the button says. */
  label: string;
  /** What it says while the request is in flight. */
  busy: string;
  /** The move once it has happened, for the success toast (the button itself goes away). */
  done: string;
  /** The sentence beside it — what pressing it does, not what it is called. */
  hint: string;
  icon: typeof Power;
  /** What the dialog says before the move, a line each. */
  confirm?: readonly string[];
}

/**
 * EXPORTED so the roster's per-row Delete restates the same consequences (D-527). The
 * roster and the detail screen are two places one move is offered, and two lists of what
 * deleting does is the drift this repo treats as a defect even while both are true.
 */
export const MOVE_COPY: Record<LifecycleMove, MoveCopy> = {
  activate: {
    label: "Switch on",
    busy: "Switching on…",
    done: "Switched on",
    // Switching on is a publish with a read-back, so it can take a moment and is refused
    // while the agent knows nothing about the business (`agent_has_no_script`, whose
    // remediation points at Knowledge); the refusal arrives as the server's
    // problem notice. An agent has no script of its own (D-997).
    hint: "Starts taking calls. It needs to know your business first.",
    icon: Power,
  },
  prepare: {
    label: "Get it ready",
    busy: "Getting it ready…",
    done: "Ready to try in the chat",
    hint: "Try it in the chat. It takes no calls yet.",
    icon: MessageSquareText,
  },
  deactivate: {
    label: "Switch off",
    busy: "Switching off…",
    done: "Switched off",
    // Switching off takes its numbers off it (D-420); the account keeps them.
    hint: "Stops all its calls now. You keep its phone numbers.",
    icon: PowerOff,
  },
  archive: {
    label: "Delete",
    busy: "Deleting…",
    done: "Agent deleted",
    hint: "For an agent you no longer need.",
    icon: Trash2,
    confirm: [
      "It leaves your list and your campaigns.",
      "Its numbers stop ringing it.",
      "Its calls, recordings and everyone it spoke to are kept.",
      "Bring it back any time. It returns switched off.",
    ],
  },
  restore: {
    label: "Bring it back",
    // The restore republishes the agent with the business's knowledge and answers only
    // once that has worked, so the wait is the set-up; a refused publish leaves it deleted
    // and the server's problem shows inline. Off rather than live: switching on is the
    // owner's own move.
    busy: "Setting it up again…",
    done: "Agent brought back, ready to try in the chat",
    hint: "It comes back switched off, ready to try in the chat.",
    icon: Undo2,
  },
};

/** Said once an agent is switched on, only when something waits: a line or campaign in its voice
 *  refused what went live and is being tried again. The switch itself says the rest. */
export function switchedOn(result: Pick<LifecycleResult, "engine_synced">): string | null {
  return result.engine_synced === false ? laterOnLines("Switched on", result) : null;
}

/** A restore's toast, which also says when the agent came back with another voice: its own was
 *  taken away while nobody could change it, and the owner should hear the new one first. */
export function broughtBack(said: string, result: Pick<LifecycleResult, "voice_replaced">): string {
  return result.voice_replaced ? `${said}. Its old voice is gone, so check its new one` : said;
}

/**
 * A refused lifecycle move, as the screen shows it. A go-live refused for missing business
 * facts (`business_profile_incomplete`) becomes a list with a link to each setup step;
 * anything else is the server's own problem notice, with a button to the screen that clears
 * it when the rule has one (`fixDestination`, the map a refused dial uses). Paperwork (such as
 * unaccepted agreements) is accepted in place instead (`PaperworkButton`), since its screen
 * may be one the trial sidebar hides. One component so the header switch and this
 * panel cannot word the same refusal two ways.
 */
export function LifecycleError({ error }: { error: Error | null }) {
  const { session, href: realmHref } = useClientRealm();
  const from = useFromHere();
  if (!error) return null;
  const blockers = error instanceof ApiProblem ? blockersFromProblem(error.code, error.fields) : [];
  if (blockers.length === 0) {
    const paperwork = error instanceof ApiProblem && paperworkKinds(error).length > 0;
    const fix =
      error instanceof ApiProblem && error.code && !paperwork
        ? fixDestination(error.code, (path) => from(realmHref(`/c/${session.orgSlug}${path}`)))
        : undefined;
    return (
      <div className="space-y-2">
        <ProblemNotice error={error} />
        {paperwork ? (
          <PaperworkButton rule={error.code} className={SECONDARY_BUTTON}>
            Read and accept
          </PaperworkButton>
        ) : null}
        {fix ? (
          <Link href={fix.href} className={SECONDARY_BUTTON}>
            {fix.label}
          </Link>
        ) : null}
      </div>
    );
  }
  return (
    <ProfileBlockers
      blockers={blockers}
      href={(path: string) => realmHref(`/c/${session.orgSlug}${path}`)}
      lead="Do these first, then it can take calls."
    />
  );
}
