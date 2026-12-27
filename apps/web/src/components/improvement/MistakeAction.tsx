"use client";

import Link from "next/link";

import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { knowledgeQuestionsHref } from "@/lib/api/teachQuestions";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";
import { say } from "@/lib/words/say";

/**
 * The one thing only the owner can do about a mistake: answer what a caller asked, or turn Pip on
 * so a fix can be tested. Nothing for any other state, because every other one is being worked on
 * without them.
 */
export function MistakeAction({ need, label, slug }: { need: string; label: string; slug: string }) {
  const { href } = useClientRealm();
  if (need === "owner_question") {
    return (
      <Link href={href(knowledgeQuestionsHref(slug))} className={SECONDARY_BUTTON_SM} aria-label={say("Answer it: {label}", { label })}>
        {say("Answer it")}
      </Link>
    );
  }
  if (need === "needs_pip") {
    return (
      <button
        type="button"
        className={SECONDARY_BUTTON_SM}
        aria-label={say("Turn on {pip}: {label}", { pip: ASSISTANT_NAME, label })}
        onClick={() => openAssistant()}
      >
        {say("Turn on {pip}", { pip: ASSISTANT_NAME })}
      </button>
    );
  }
  return null;
}
