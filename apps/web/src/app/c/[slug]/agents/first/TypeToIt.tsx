"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { EMPTY_REHEARSAL, type Rehearsal } from "@/components/rehearse/RehearsePanel";
import { STAYED_QUIET } from "@/components/rehearse/rehearseModel";
import { FIELD, NoticeBox, ProblemNotice, RestrictionNote } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import { useActAccess, useWriteAccess } from "@/lib/api/hooks";
import { useRehearse } from "@/lib/api/rehearse";
import { useClientRealm } from "@/lib/api/session";
import type { FirstWork } from "@/lib/firstAgent";
import { scriptLang } from "@/lib/languageNames";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";
import { useExampleQuestions } from "@/lib/useVerticalExamples";

import { AGENT_BUBBLE } from "./AgentSays";
import { VoiceBars } from "./VoiceBars";

/** How many of the questions callers ask are offered at a time. */
const OFFERED = 3;

/** What the caller types: their own lines, on the right. */
const YOUR_BUBBLE =
  "ml-auto w-fit max-w-[88%] rounded-xl rounded-br-sm bg-brand-strong px-4 py-2.5 text-body leading-relaxed text-white [overflow-wrap:anywhere]";

/**
 * The typed conversation, held by the step and not by what draws it: the step moves the agent from
 * a band to a half of its own as the window widens, and a call can be placed and come back from,
 * and neither may lose what was said.
 */
export function useTypedTalk(work: FirstWork) {
  const { session } = useClientRealm();
  const [rehearsal, setRehearsal] = useState<Rehearsal>(EMPTY_REHEARSAL);
  const [message, setMessage] = useState("");
  const send = useRehearse(session, { kind: work.kind, id: work.id });
  // A refused line is said under the conversation, so it is not toasted.
  const feedback = useActionFeedback(send, { errorDisplay: "inline" });
  const pending = feedback.status === "pending";

  const say = (words: string) => {
    const text = words.trim();
    if (!text || pending) return;
    setRehearsal((was) => ({ ...was, turns: [...was.turns, { from: "you", text }] }));
    send.mutate(
      { message: text, chatSession: rehearsal.chat },
      {
        onSuccess: (reply) =>
          setRehearsal((was) => ({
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
          })),
        // The line never reached the agent, so it goes back to the box, unless a new one is there.
        onError: () => {
          setRehearsal((was) => ({ ...was, turns: was.turns.slice(0, -1) }));
          setMessage((current) => (current.trim() === "" ? text : current));
        },
      },
    );
  };
  const startOver = () => {
    setRehearsal(EMPTY_REHEARSAL);
    send.reset();
  };
  return { rehearsal, message, setMessage, say, startOver, pending, error: send.error };
}

export type TypedTalk = ReturnType<typeof useTypedTalk>;

/**
 * TYPE TO IT: the owner is the person on the phone and the agent answers with this very script. Its
 * first words (`AgentSays`) are the first bubble, so this starts with what callers of this business
 * ask, from the account's own examples, each a line to send with one tap. Nobody is called.
 *
 * Not a `<form>`: on a phone it stands inside the step's own, where a second one is not allowed. So
 * Enter is taken here, or it would press the step's button and ring the owner's phone.
 */
export function TypeToIt({ agent, talk }: { agent: Agent; talk: TypedTalk }) {
  const { session } = useClientRealm();
  const access = useActAccess(session, "leads:dispatch", "billing.ai_assist", "try this agent");
  // `access.reason` is about sending calls, which is not what this reader came to do.
  const write = useWriteAccess(session, "org:manage", "rehearse a script");
  const { turns, note, runs } = talk.rehearsal;
  const suggested = useExampleQuestions();
  const asked = new Set(turns.flatMap((turn) => (turn.from === "you" ? [turn.text] : [])));
  const offered = suggested.filter((question) => question.trim() && !asked.has(question.trim())).slice(0, OFFERED);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const foot = useRef<HTMLDivElement>(null);

  // A line sent or answered pushes the box down; it is followed, or the reply lands out of sight.
  useEffect(() => {
    if (turns.length === 0) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    foot.current?.scrollIntoView?.({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [turns.length]);

  const submit = () => {
    if (!talk.message.trim() || talk.pending) return;
    talk.say(talk.message);
    talk.setMessage("");
    // Back in the box, so the next question can be typed at once.
    input.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  if (!access.allowed)
    return (
      <section aria-label={`Type to ${agent.name}`}>
        <RestrictionNote reason={write.reason ?? access.reason ?? "You cannot try this script."} />
      </section>
    );

  return (
    <section aria-label={`Type to ${agent.name}`} className="space-y-4">
      {turns.length > 0 ? (
        <ol className="space-y-3" aria-live="polite">
          {turns.map((turn, index) => (
            <li key={index} className={`live-enter ${turn.from === "you" ? YOUR_BUBBLE : "space-y-1.5"}`}>
              <span className="sr-only">{turn.from === "you" ? "You: " : "Agent: "}</span>
              {turn.from === "you" ? (
                <p lang={scriptLang(turn.text)}>{turn.text}</p>
              ) : (
                <>
                  <p className={`${AGENT_BUBBLE} text-body leading-relaxed [overflow-wrap:anywhere]`} lang={scriptLang(turn.text)}>{turn.text}</p>
                  {turn.actions.length > 0 ? (
                    <ul className="space-y-0.5 pl-1" aria-label="What it did">
                      {turn.actions.map((action, i) => (
                        <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-meta text-ink-muted">
                          <span>{action.said}</span>
                          {action.ran ? null : <span className="font-semibold">Only shown, not done</span>}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {turn.flags.map((flag) => (
                    <NoticeBox key={flag.kind} tone="warn">
                      {flag.reason}
                    </NoticeBox>
                  ))}
                </>
              )}
            </li>
          ))}
          {talk.pending ? (
            <li role="status" className={`live-enter flex items-center gap-3 ${AGENT_BUBBLE}`}>
              <VoiceBars live bars={9} className="h-5" />
              <span className="text-meta text-ink-muted">The agent is answering…</span>
            </li>
          ) : null}
        </ol>
      ) : null}
      {talk.error ? <ProblemNotice error={talk.error} /> : null}

      {offered.length > 0 && !talk.pending ? (
        <div role="group" aria-label="What callers ask" className="flex flex-col items-end gap-2">
          <p className="text-meta text-ink-muted">{turns.length === 0 ? "Tap what a caller may ask" : "Ask another"}</p>
          {offered.map((question) => (
            <button
              key={question}
              type="button"
              onClick={() => talk.say(question)}
              className="press min-h-10 max-w-[88%] rounded-xl rounded-br-sm border border-brand/50 bg-surface px-4 py-2 text-left text-body text-brand-strong transition-colors duration-(--duration-fast) hover:border-brand-strong hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
            >
              {question}
            </button>
          ))}
        </div>
      ) : null}

      {/* Clear of the bar pinned to a phone's foot when it is scrolled to. */}
      <div ref={foot} className="scroll-mb-32 lg:scroll-mb-6">
        <div className="flex items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            What the caller says
          </label>
          <input
            ref={input}
            id={inputId}
            value={talk.message}
            maxLength={1000}
            enterKeyHint="send"
            autoComplete="off"
            onChange={(event) => talk.setMessage(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Or type your own"
            className={`${FIELD} mt-0 text-[1rem]`}
          />
          <ActionButton
            variant="secondary"
            // Its answer, or its refusal, is said in the conversation. So the button keeps one word
            // and one width, and the box beside it never moves.
            status={talk.pending ? "pending" : "idle"}
            pendingLabel=""
            successLabel="Send"
            errorLabel="Send"
            retryable={false}
            disabled={!talk.message.trim()}
            onClick={submit}
          >
            Send
          </ActionButton>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4">
          <p className="text-meta text-ink-muted">
            {hasOpenDrafts()
              ? "It answers with your saved script. Save a change first to try it here."
              : turns.length === 0
                ? "No one is called."
                : runs === "live"
                  ? "It answers with the script callers hear now."
                  : "It answers with your saved script."}
          </p>
          {turns.length > 0 ? (
            <button
              type="button"
              className={TEXT_ACTION}
              // The reply still on its way would land in the cleared chat, under the old session.
              disabled={talk.pending}
              onClick={() => {
                talk.startOver();
                input.current?.focus();
              }}
            >
              Start again
            </button>
          ) : null}
        </div>
        {note ? <p className="text-meta text-ink-muted">{note}</p> : null}
      </div>
    </section>
  );
}
