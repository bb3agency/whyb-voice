"use client";

import { Field } from "@/components/arc/field";
import { PickChip } from "@/components/callSentence";
import { FIELD } from "@/components/ui";
import { LANGUAGE_NAMES } from "@/lib/agentState";
import { useAgentLanguageChoices } from "@/lib/api/agentLanguages";
import type { AgentLanguage } from "@/lib/api/agents";
import { useClientSession } from "@/lib/api/session";
import { hasKey } from "@/lib/lookup";
import { AGENT_NAME_MAX_CHARS } from "@/lib/textLimits";

import { NEW_AGENT } from "../../_ui/copy";

/** The name and language typed so far, kept while the owner moves between the two forms. Null
 *  is "not touched": the form's own default stands. */
export type TypedAgent = { name: string | null; language: AgentLanguage | null };

export const NAME_FIELD_ID = "new-agent-name";
/** What the screen assistant is told about the name. */
export const NAME_HELP = "2-80 characters. The agent says this name on calls.";

export const nameProblem = (name: string) =>
  name.trim().length < 2 ? "Give this agent a name of at least two characters." : null;

/** An agent's name, asked the same way in both forms. */
export function NameField({
  value,
  onChange,
  error,
  disabled,
  inSentence = false,
}: {
  value: string;
  onChange: (next: string) => void;
  error: string | null;
  disabled?: boolean;
  /** Its words are the sentence it stands in. */
  inSentence?: boolean;
}) {
  return (
    <Field
      id={NAME_FIELD_ID}
      className={inSentence ? "max-sm:basis-full sm:w-56" : "max-w-sm"}
      label="Name"
      hideLabel={inSentence}
      hint={inSentence ? undefined : NEW_AGENT.nameHint}
      error={error}
    >
      {(control) => (
        <input
          {...control}
          value={value}
          disabled={disabled}
          maxLength={AGENT_NAME_MAX_CHARS}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          className={inSentence ? `${FIELD} mt-0!` : FIELD}
        />
      )}
    </Field>
  );
}

/** The languages the server offers this account, asked the same way in both forms. */
export function LanguageField({
  value,
  onChange,
  disabled,
  inSentence = false,
}: {
  /** Null until the languages are in. */
  value: AgentLanguage | null;
  onChange: (next: AgentLanguage) => void;
  disabled?: boolean;
  inSentence?: boolean;
}) {
  const choices = useAgentLanguageChoices(useClientSession());
  // Narrowed by `hasKey`, never cast: the value is a string and the field a closed union.
  const pick = (next: string) => {
    if (hasKey(LANGUAGE_NAMES, next)) onChange(next);
  };
  if (inSentence)
    return (
      <PickChip
        id="new-agent-language"
        label="Language"
        value={value ?? ""}
        disabled={disabled}
        options={value === null ? [{ value: "", label: "its language" }, ...choices] : choices}
        onChange={pick}
      />
    );
  return (
    <Field id="new-agent-language" className="max-w-sm" label="Language" hint={NEW_AGENT.languageHint}>
      {(control) => (
        <select
          {...control}
          value={value ?? ""}
          disabled={disabled}
          onChange={(event) => pick(event.target.value)}
          className={FIELD}
        >
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
