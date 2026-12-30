"use client";

import Link from "next/link";

import { PRIMARY_BUTTON_SM, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { knowledgeQuestionsHref } from "@/lib/api/teachQuestions";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";
import { say } from "@/lib/words/say";

/**
 * The one thing only the owner can do about a mistake: answer what a caller asked, or turn Pip on
 * so a fix can be tested (Pip's own panel says what that takes: its switch, or our terms). Nothing for any other state, because every other one is being worked on
 * without them.
 */
export function MistakeAction({
  need,
  label,
  slug,
  main = false,
  onAsk,
}: {
  need: string;
  label: string;
  slug: string;
  /** The row's own main button. */
  main?: boolean;
  /** Runs before Pip opens: a drawer over the page would stand over it. */
  onAsk?: () => void;
}) {
  const look = main ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM;
  const { href } = useClientRealm();
  if (need === "owner_question") {
    return (
      <Link href={href(knowledgeQuestionsHref(slug))} className={look} aria-label={say("Answer it: {label}", { label })}>
        {say("Answer it")}
      </Link>
    );
  }
  if (need === "needs_pip") {
    return (
      <button
        type="button"
        className={look}
        aria-label={say("Turn on {pip}: {label}", { pip: ASSISTANT_NAME, label })}
        onClick={() => {
          onAsk?.();
          openAssistant();
        }}
      >
        {say("Turn on {pip}", { pip: ASSISTANT_NAME })}
      </button>
    );
  }
  return null;
}
