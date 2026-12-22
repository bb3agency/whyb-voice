"use client";

import { Field } from "@/components/arc/field";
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
}: {
  value: string;
  onChange: (next: string) => void;
  error: string | null;
  disabled?: boolean;
}) {
  return (
    <Field id={NAME_FIELD_ID} className="max-w-sm" label="Name" hint={NEW_AGENT.nameHint} error={error}>
      {(control) => (
        <input
          {...control}
          value={value}
          disabled={disabled}
          maxLength={AGENT_NAME_MAX_CHARS}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          className={FIELD}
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
}: {
  /** Null until the languages are in. */
  value: AgentLanguage | null;
  onChange: (next: AgentLanguage) => void;
  disabled?: boolean;
}) {
  const choices = useAgentLanguageChoices(useClientSession());
  return (
    <Field id="new-agent-language" className="max-w-sm" label="Language" hint={NEW_AGENT.languageHint}>
      {(control) => (
        <select
          {...control}
          value={value ?? ""}
          disabled={disabled}
          // Narrowed by `hasKey`, never cast: the value is a string and the field a closed union.
          onChange={(event) => {
            if (hasKey(LANGUAGE_NAMES, event.target.value)) onChange(event.target.value);
          }}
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
