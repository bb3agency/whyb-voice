"use client";

import { useId, useRef, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { FIELD, NoticeBox, ProblemNotice, RestrictionNote } from "@/components/ui";
import { useActAccess } from "@/lib/api/hooks";
import { useRehearse } from "@/lib/api/rehearse";
import type { ScriptHolder } from "@/lib/api/scriptChecks";
import type { Session } from "@/lib/api/client";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";
import { scriptLang } from "@/lib/languageNames";

import { fixInstruction, STAYED_QUIET, type RehearsalTurn } from "./rehearseModel";

export type Rehearsal = { turns: RehearsalTurn[]; chat: string | null; note: string | null; runs: "saved" | "live" | null };

export const EMPTY_REHEARSAL: Rehearsal = { turns: [], chat: null, note: null, runs: null };

/**
 * REHEARSE (W3.2): type what a caller would say and read how the holder's SAVED script
 * answers, with every tool the agent reached for said in plain words and marked "not run",
 * and each reply's checks as a quiet flag the owner can send to Pip as a fix. Nothing it
 * does reaches a person.
 *
 * The conversation lives in the parent (`rehearsal`), so closing the panel and opening it
 * again keeps it; Start over clears it and the next line starts a fresh chat on the server.
 */
export function RehearsePanel({
  session,
  holder,
  rehearsal,
  onChange,
  canWrite,
  refusal,
  onFix,
}: {
  session: Session;
  holder: ScriptHolder;
  rehearsal: Rehearsal;
  onChange: (next: Rehearsal | ((was: Rehearsal) => Rehearsal)) => void;
  canWrite: boolean;
  refusal?: string;
  /** Sends a request to the holder's Pip; absent where Pip cannot be asked now. */
  onFix?: (instruction: string) => void;
}) {
  const send = useRehearse(session, holder);
  // `refusal` is about changing the script, which is not what this reader came to do.
  const write = useActAccess(session, "leads:dispatch", "billing.ai_assist", "rehearse a script");
  // A refused line is said under the conversation, so it is not toasted.
  const sendFeedback = useActionFeedback(send, { errorDisplay: "inline" });
  const [message, setMessage] = useState("");
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { turns } = rehearsal;

  const submit = () => {
    const text = message.trim();
    if (!text || sendFeedback.status === "pending") return;
    onChange((was) => ({ ...was, turns: [...was.turns, { from: "you", text }] }));
    setMessage("");
    // Back in the box, so the next question can be typed at once.
    inputRef.current?.focus();
    send.mutate(
      { message: text, chatSession: rehearsal.chat },
      {
        onSuccess: (reply) => {
          onChange((was) => ({
            chat: reply.session,
            note: reply.cost_note,
            runs: reply.runs,
            turns: [
              ...was.turns,
              {
                from: "agent",
                text: reply.stayed_quiet ? STAYED_QUIET : reply.reply + (reply.cut_short ? " …" : ""),
                actions: reply.actions,
                flags: reply.flags,
                said: text,
              },
            ],
          }));
        },
        // The line never reached the agent, so it goes back to the box, unless a new one is there.
        onError: () => {
          onChange((was) => ({ ...was, turns: was.turns.slice(0, -1) }));
          setMessage((current) => (current.trim() === "" ? text : current));
        },
      },
    );
  };

  return (
    <div className="flex min-h-full flex-col gap-4">
      {/* One line at a time: what to do, then which script is answering. */}
      {canWrite ? (
      <p className="text-meta text-ink-muted">
        {hasOpenDrafts()
          ? "It answers with your saved script. Save a change first to try it here."
          : turns.length === 0
            ? "Type what a caller would say. No one is called."
            : rehearsal.runs === "live"
              ? "It answers with the script callers hear now."
              : "It answers with your saved script."}
      </p>
      ) : (
        <RestrictionNote reason={write.reason ?? refusal ?? "You cannot try this script."} />
      )}
      {turns.length ? (
        <ol className="space-y-3" aria-live="polite">
          {turns.map((turn, index) => (
            <li
              key={index}
              className={
                turn.from === "you"
                  ? "ml-auto w-fit max-w-[85%] rounded-md bg-brand-soft px-3 py-2 text-body text-ink [overflow-wrap:anywhere]"
                  : "max-w-[92%] space-y-1.5 text-body text-ink [overflow-wrap:anywhere]"
              }
            >
              <span className="sr-only">{turn.from === "you" ? "You: " : "Agent: "}</span>
              <p lang={scriptLang(turn.text)}>{turn.text}</p>
              {turn.from === "agent" && turn.actions.length > 0 && (
                <ul className="space-y-0.5" aria-label="What it did">
                  {turn.actions.map((action, i) => (
                    <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-meta text-ink-muted">
                      <span>{action.said}</span>
                      {!action.ran && (
                        <span className="font-semibold">Only shown, not done</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {turn.from === "agent" &&
                turn.flags.map((flag) => (
                  <NoticeBox
                    key={flag.kind}
                    tone="warn"
                    action={
                      flag.in_script && onFix ? (
                        <button
                          type="button"
                          className={`${TEXT_ACTION_SM} -mx-2`}
                          disabled={!canWrite}
                          title={refusal}
                          onClick={() => onFix(fixInstruction(flag, turn.said, turn.text))}
                        >
                          Fix this in the script
                        </button>
                      ) : undefined
                    }
                  >
                    {flag.reason}
                  </NoticeBox>
                ))}
            </li>
          ))}
          {sendFeedback.status === "pending" ? (
            <li className="text-meta text-ink-muted" role="status">
              The agent is answering…
            </li>
          ) : null}
        </ol>
      ) : null}
      {send.error ? <ProblemNotice error={send.error} /> : null}
      {rehearsal.note || turns.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {rehearsal.note ? <p className="text-meta text-ink-muted">{rehearsal.note}</p> : <span />}
          {turns.length > 0 && (
            <ActionButton
              variant="text"
              className="-mx-2 text-meta"
              // The reply still on its way would land in the cleared chat, under the old session.
              disabled={sendFeedback.status === "pending"}
              onClick={() => {
                onChange(EMPTY_REHEARSAL);
                send.reset();
                inputRef.current?.focus();
              }}
            >
              Start again
            </ActionButton>
          )}
        </div>
      ) : null}
      {canWrite ? (
      <form
        // At the drawer's foot, so a new line above does not push it out from under the finger.
        className="sticky -bottom-4 z-sticky -mx-1 mt-auto flex items-center gap-2 bg-surface px-1 py-2"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          What the caller says
        </label>
        <input
          ref={inputRef}
          id={inputId}
          value={message}
          maxLength={1000}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Hello, who is this?"
          className={`${FIELD} mt-0`}
        />
        <ActionButton
          type="submit"
          variant="secondary"
          // Its answer, or its refusal, is said in the conversation. So the button keeps one word and
          // one width, and the box beside it never moves.
          status={sendFeedback.status === "pending" ? "pending" : "idle"}
          pendingLabel=""
          successLabel="Send"
          errorLabel="Send"
          retryable={false}
          disabled={!message.trim()}
        >
          Send
        </ActionButton>
      </form>
      ) : null}
    </div>
  );
}
