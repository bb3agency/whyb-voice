"use client";

import { createContext, useContext, type ReactNode, type Ref } from "react";
import type { LucideIcon } from "lucide-react";

import { OpenUnder, SentenceRow } from "@/components/callSentence";
import { SettingRow } from "@/components/console/settingRow";
import type { Place } from "@/lib/places";

/**
 * A row with something under it (a form, a refusal), in a panel's list: it starts and ends on
 * the panel's own padding, as a bare `SettingRow` does.
 */
export const ROW_BLOCK = "first:*:first:pt-0 last:*:last:pb-0";

/**
 * Whether the account rows are drawn as sentences (D-1237), as the client console's own page does.
 * The sign-in area's pages keep a name, a value and a button.
 */
export const AccountSentences = createContext(false);

/** One row of an account page: what it is, what it is set to, and the form it opens under itself. */
export function AccountRow({
  id,
  rowRef,
  focusRef,
  icon,
  place,
  label,
  hint,
  value,
  action,
  sentence,
  sentenceEnd,
  children,
}: {
  id?: string;
  /** The row, to scroll to. */
  rowRef?: (row: HTMLElement | null) => void;
  /** What takes the focus when the row is what changed. */
  focusRef?: Ref<HTMLDivElement>;
  icon: LucideIcon;
  place: Place;
  label: string;
  hint?: ReactNode;
  value?: ReactNode;
  action?: ReactNode;
  /** The row's words as one sentence, its value in it. */
  sentence: ReactNode;
  /** What stands at the sentence's end, where the value is not itself what is pressed. */
  sentenceEnd?: ReactNode;
  /** The open form. */
  children?: ReactNode;
}) {
  const sentences = useContext(AccountSentences);
  if (sentences)
    return (
      <SentenceRow ref={rowRef} id={id} icon={icon} place={place} plain={sentenceEnd !== undefined} end={sentenceEnd}>
        <div ref={focusRef} tabIndex={focusRef ? -1 : undefined} className="outline-none">
          {sentence}
        </div>
        {hint ? <span className="block text-meta leading-snug text-ink-muted">{hint}</span> : null}
        <OpenUnder open={Boolean(children)}>{children}</OpenUnder>
      </SentenceRow>
    );
  return (
    <div ref={rowRef} id={id} className={`${id ? "scroll-mt-6 " : ""}${ROW_BLOCK}`}>
      <div ref={focusRef} tabIndex={focusRef ? -1 : undefined} className="outline-none">
        <SettingRow label={label} hint={hint} value={value} action={action} />
      </div>
      {children ? <div className="pb-5">{children}</div> : null}
    </div>
  );
}
