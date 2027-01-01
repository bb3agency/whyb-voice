"use client";

import { CircleCheck } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";
import { STAYED_QUIET } from "@/components/rehearse/rehearseModel";
import { FIELD, ProblemNotice, ScrollRegion, Skeleton } from "@/components/ui";
import { useTestConversations } from "@/lib/api/script";
import { useClientSession } from "@/lib/api/session";
import { useTryChat } from "@/lib/api/teach";

import { TryPart } from "./TryPart";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { scriptLang } from "@/lib/languageNames";

type Turn = { from: "you" | "agent"; text: string; lookedUp?: boolean };

/** On a card that has its own name: the chat alone, its one action after it. */
function OnCard({ action, children }: { action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {children}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/**
 * "TRY IT": a text chat with the LIVE agent, as a caller would talk to it. Nothing it says
 * can reach a real person, and nothing here changes the agent. The chat runs the agent as
 * published on our own keys (`apps/api/agents/own_stack_chat.py`), so the info line promises
 * the live script and knowledge, not a reply identical to a call's. For the agent page:
 * `<TryChat agentId={agent.id} />`.
 */
export function TryChat({
  agentId,
  canWrite = true,
  headingLevel = 2,
  bare = false,
  business = false,
  asks,
}: {
  agentId: string;
  canWrite?: boolean;
  headingLevel?: 2 | 3;
  /** Drawn as one half of the agent page's Try it card, under a small title. */
  bare?: boolean;
  /**
   * "Just the business": the agent with the company training and knowledge and no job's
   * script. The server makes that copy for the chat, so it needs no "Get it ready" first.
   */
  business?: boolean;
  /**
   * Knowledge's "Ask like a caller": the chat stands on that page's own card, under these questions to
   * press, which its caller takes from what the business has told.
   */
  asks?: readonly string[];
}) {
  const session = useClientSession();
  const onCard = asks !== undefined;
  const Frame = onCard ? OnCard : bare ? TryPart : Section;
  const title = bare ? "Chat" : "Try it in a chat";
  const eg = useVerticalExamples();
  const send = useTryChat(session, agentId, business);
  // A refused line is said under the conversation, so it is not toasted.
  const sendFeedback = useActionFeedback(send, { errorDisplay: "inline" });
  /* The same readiness the saved tests read: the chat talks to the agent the engine holds,
     so until it has been published there is nothing to talk to, and the server says why.
     "Just the business" talks to a copy the server makes, so it does not wait for this. */
  const readiness = useTestConversations(session, agentId, !business);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [chat, setChat] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  // A line typed and not sent is asked about before another tab or page takes it away.
  useUnsavedGuard(message.trim() !== "");
  const [note, setNote] = useState<string | null>(null);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const turnsRef = useRef<HTMLOListElement>(null);

  // Each line and answer stands above the box and pushes it down; it is kept on the screen.
  useEffect(() => {
    if (turns.length === 0) return;
    const box = turnsRef.current?.parentElement;
    if (onCard) box?.scrollTo?.({ top: box.scrollHeight });
    formRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [turns.length, onCard]);

  const submit = (ask?: string) => {
    const text = (ask ?? message).trim();
    if (!text || sendFeedback.status === "pending") return;
    setTurns((all) => [...all, { from: "you", text }]);
    if (ask === undefined) setMessage("");
    // Back in the box, so the next question can be typed at once.
    inputRef.current?.focus();
    send.mutate(
      { message: text, chatSession: chat },
      {
        onSuccess: (reply) => {
          setChat(reply.session);
          setNote(reply.cost_note);
          setTurns((all) => [
            ...all,
            {
              from: "agent",
              text: reply.stayed_quiet ? STAYED_QUIET : reply.reply + (reply.cut_short ? " …" : ""),
              lookedUp: reply.looked_up_knowledge,
            },
          ]);
        },
        // The line never reached the agent, so it goes back to the box, unless a new one is there.
        onError: () => {
          setTurns((all) => all.slice(0, -1));
          setMessage((current) => (current.trim() === "" ? text : current));
        },
      },
    );
  };

  if (!business && readiness.isPending) {
    return (
      <Frame headingLevel={headingLevel} title={title}>
        <Skeleton rows={2} label="Checking whether this agent can chat yet" />
      </Frame>
    );
  }
  if (!business && readiness.isError) {
    return (
      <Frame headingLevel={headingLevel} title={title}>
        <ProblemNotice what="The chat did not load." error={readiness.error} onRetry={() => void readiness.refetch()} />
      </Frame>
    );
  }
  if (!business && readiness.data && !readiness.data.available) {
    return (
      <Frame headingLevel={headingLevel} title={title}>
        <p className="text-body text-ink-muted">{readiness.data.unavailable_reason}</p>
      </Frame>
    );
  }

  // One that was asked is in the chat already.
  const left = (asks ?? []).filter((ask) => !turns.some((turn) => turn.from === "you" && turn.text === ask));

  const said = turns.length ? (
    <ol ref={turnsRef} className="space-y-2" aria-live="polite">
      {turns.map((turn, index) => (
        <li
          key={index}
          className={`w-fit max-w-[88%] text-body text-ink [overflow-wrap:anywhere] ${turn.from === "you" ? "ml-auto" : ""}`}
        >
          <span className="sr-only">{turn.from === "you" ? "You: " : "Agent: "}</span>
          <span
            lang={scriptLang(turn.text)}
            className={`block rounded-2xl px-3.5 py-2 ${turn.from === "you" ? "rounded-br-md bg-brand-soft" : "rounded-bl-md bg-surface-muted"}`}
          >
            {turn.text}
          </span>
          {turn.lookedUp ? (
            <span className="mt-1.5 flex items-center gap-1.5 text-meta text-ink-muted">
              <CircleCheck aria-hidden className="size-4 shrink-0 text-brand" />
              Found it in what you taught
            </span>
          ) : null}
        </li>
      ))}
      {sendFeedback.status === "pending" ? (
        <li className="text-meta text-ink-muted" role="status">
          The agent is answering…
        </li>
      ) : null}
    </ol>
  ) : null;

  return (
    <Frame
      headingLevel={headingLevel}
      title={title}
      info={
        business ? (
          <p>Type what a caller would say. The agent answers from what your business knows, with no job&apos;s script.</p>
        ) : (
          <p>
            Type what a caller would say. The agent answers with what is live. Changes not yet live
            are not here.
          </p>
        )
      }
      action={
        turns.length ? (
          <ActionButton
            variant="secondary-sm"
            // The reply still on its way would land in the cleared chat, under the old session.
            disabled={sendFeedback.status === "pending"}
            onClick={() => {
              setTurns([]);
              setChat(null);
              send.reset();
            }}
          >
            Start again
          </ActionButton>
        ) : undefined
      }
    >
      <div className={onCard ? "flex flex-1 flex-col gap-3" : "space-y-3"}>
        {turns.length && onCard ? (
          // A long chat scrolls in its card.
          <ScrollRegion label="What was said" edgeCue={false} className="max-h-72 overflow-y-auto rounded-sm">
            {said}
          </ScrollRegion>
        ) : (
          said
        )}
        {send.error ? <ProblemNotice error={send.error} /> : null}
        {left.length > 0 && canWrite ? (
          <ul aria-label="Questions to try" className="mt-auto flex flex-wrap gap-2">
            {left.map((ask) => (
              <li key={ask} className="min-w-0 max-w-full">
                <button
                  type="button"
                  data-place="garden"
                  disabled={sendFeedback.status === "pending"}
                  onClick={() => submit(ask)}
                  className="press inline-flex max-w-full items-center rounded-full bg-(--place-tint) px-3.5 py-1.5 text-left text-meta text-ink [overflow-wrap:anywhere] [&:not(:disabled)]:hover:bg-brand-soft disabled:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
                >
                  {ask}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <form
          ref={formRef}
          className={`flex scroll-mb-24 gap-2 lg:scroll-mb-4 ${onCard && left.length === 0 ? "mt-auto" : ""}`}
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
            disabled={!canWrite}
            placeholder={onCard ? "Type a question" : eg.factQuestion}
            className={`${FIELD} mt-0`}
          />
          <ActionButton
            type="submit"
            variant={onCard ? "secondary" : "secondary-sm"}
            status={sendFeedback.status}
            pendingLabel={onCard ? "Asking…" : "Sending…"}
            successLabel={onCard ? "Asked" : "Sent"}
            disabled={!canWrite || !message.trim()}
          >
            {onCard ? "Ask" : "Send"}
          </ActionButton>
        </form>
        {note ? <p className="text-meta text-ink-muted">{note}</p> : null}
      </div>
    </Frame>
  );
}
