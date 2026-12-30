"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { Send } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { AGENT_SAYS, CALLER_SAYS } from "@/components/onboarding/callCard";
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

import { AgentSays } from "./AgentSays";
import { VoiceBars } from "./VoiceBars";

/** How many of the questions callers ask are offered at a time. */
const OFFERED = 3;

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
 * TYPE TO IT, on the agent's own card: the owner is the person on the phone and the agent answers
 * with this very script. Its first words are the first bubble, then what is asked and answered, then
 * the questions callers of this business ask, from the account's own examples, each sent with one
 * tap; the box to ask another stands at the card's foot. Nobody is called.
 *
 * Not a `<form>`, so Enter is taken here.
 */
export function TalkCard({
  agent,
  work,
  talk,
  status,
  asked = false,
}: {
  agent: Agent;
  work: FirstWork;
  talk: TypedTalk;
  status?: string;
  /** Opened by a press, so its box comes to the reader, focused. */
  asked?: boolean;
}) {
  const { session } = useClientRealm();
  const access = useActAccess(session, "leads:dispatch", "billing.ai_assist", "try this agent");
  // `access.reason` is about sending calls, which is not what this reader came to do.
  const write = useWriteAccess(session, "org:manage", "rehearse a script");
  if (!access.allowed)
    return (
      <AgentSays agent={agent} work={work} status={status}>
        <section aria-label={`Type to ${agent.name}`} className="pt-1">
          <RestrictionNote reason={write.reason ?? access.reason ?? "You cannot try this script."} />
        </section>
      </AgentSays>
    );
  return (
    <AgentSays agent={agent} work={work} status={status} foot={<TalkBox agent={agent} talk={talk} asked={asked} />}>
      <TalkTurns agent={agent} talk={talk} />
    </AgentSays>
  );
}

function TalkTurns({ agent, talk }: { agent: Agent; talk: TypedTalk }) {
  const { turns } = talk.rehearsal;
  const suggested = useExampleQuestions();
  const asked = new Set(turns.flatMap((turn) => (turn.from === "you" ? [turn.text] : [])));
  const offered = suggested.filter((question) => question.trim() && !asked.has(question.trim())).slice(0, OFFERED);
  return (
    <section aria-label={`Type to ${agent.name}`} className="flex min-w-0 flex-col gap-2">
      {turns.length > 0 ? (
        <ol className="flex flex-col gap-2" aria-live="polite">
          {turns.map((turn, index) =>
            turn.from === "you" ? (
              <li key={index} className={`live-enter ${CALLER_SAYS}`}>
                <span className="sr-only">You: </span>
                <p lang={scriptLang(turn.text)}>{turn.text}</p>
              </li>
            ) : (
              <li key={index} className="live-enter flex flex-col gap-1.5">
                <div className={AGENT_SAYS}>
                  <span className="sr-only">Agent: </span>
                  <p lang={scriptLang(turn.text)}>{turn.text}</p>
                </div>
                {turn.actions.length > 0 ? (
                  <ul className="space-y-0.5 self-end" aria-label="What it did">
                    {turn.actions.map((action, i) => (
                      <li key={i} className="flex flex-wrap items-baseline justify-end gap-x-2 text-sm text-ink-muted">
                        <span>{action.said}</span>
                        {action.ran ? null : <span className="font-emphasis">Only shown, not done</span>}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {turn.flags.map((flag) => (
                  <NoticeBox key={flag.kind} tone="warn">
                    {flag.reason}
                  </NoticeBox>
                ))}
              </li>
            ),
          )}
          {talk.pending ? (
            <li role="status" className={`live-enter flex items-center gap-3 ${AGENT_SAYS}`}>
              <VoiceBars live bars={9} className="h-5" />
              <span className="sr-only">The agent is answering…</span>
            </li>
          ) : null}
        </ol>
      ) : null}
      {talk.error ? <ProblemNotice error={talk.error} /> : null}
      {offered.length > 0 && !talk.pending ? (
        <div role="group" aria-label="What callers ask" className="flex flex-wrap gap-2 pt-1">
          {offered.map((question) => (
            <button
              key={question}
              type="button"
              onClick={() => talk.say(question)}
              className="press min-h-11 max-w-full rounded-3xl border border-line px-4 py-2 text-left text-sm leading-5 text-ink transition-colors duration-(--duration-fast) hover:border-ink-faint hover:bg-app focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {question}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function TalkBox({ agent, talk, asked }: { agent: Agent; talk: TypedTalk; asked: boolean }) {
  const { turns, note, runs } = talk.rehearsal;
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const foot = useRef<HTMLDivElement>(null);

  // The press that opens it stands at a phone's foot and the card at the top of the page: from low on
  // the page nothing seemed to happen, and the pressed button, gone, took the focus with it.
  useEffect(() => {
    if (!asked) return;
    input.current?.focus({ preventScroll: true });
    foot.current?.scrollIntoView?.({ block: "center" });
  }, [asked]);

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
  return (
    // Clear of the bar pinned to a phone's foot when it is scrolled to.
    <div ref={foot} role="group" aria-label={`Ask ${agent.name}`} className="scroll-mb-32 lg:scroll-mb-8">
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
          placeholder="Ask your own"
          className={`${FIELD} mt-0 min-h-11! rounded-full! border-transparent! bg-app! px-4! text-base! focus:border-brand!`}
        />
        <ActionButton
          // Its answer, or its refusal, is said in the conversation, so the button only turns.
          status={talk.pending ? "pending" : "idle"}
          aria-label="Send"
          pendingLabel=""
          retryable={false}
          disabled={!talk.message.trim()}
          onClick={submit}
          className="size-11 shrink-0 px-0!"
        >
          <Send aria-hidden className="size-4" />
        </ActionButton>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 px-1">
        <p className="text-sm leading-5 text-ink-muted">
          {hasOpenDrafts()
            ? "It answers with your saved script. Save a change first to try it here."
            : turns.length === 0
              ? "No one is called."
              : runs === "live"
                ? "It answers with the script callers hear now."
                : "It answers with your saved script."}
        </p>
        {/* Not while a reply is on its way: it would land in the cleared chat, under the old session. */}
        {turns.length > 0 && !talk.pending ? (
          <button
            type="button"
            className={TEXT_ACTION}
            onClick={() => {
              talk.startOver();
              input.current?.focus();
            }}
          >
            Start again
          </button>
        ) : null}
      </div>
      {note ? <p className="px-1 text-sm leading-5 text-ink-muted">{note}</p> : null}
    </div>
  );
}
