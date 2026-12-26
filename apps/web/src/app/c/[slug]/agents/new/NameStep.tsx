"use client";

import { useEffect, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FORM_SENTENCE } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { Panel } from "@/components/console/panel";
import { ANY_LENGTH_LABEL, ProblemNotice, RestrictionNote } from "@/components/ui";
import { agentNameProblem } from "@/lib/agentNameProblem";
import { LANGUAGE_NAMES } from "@/lib/agentState";
import { useAgentLanguageChoices } from "@/lib/api/agentLanguages";
import { useAgents, useCreateAgent, type AgentLanguage } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { useBusinessLanguage } from "@/lib/businessCapabilities";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { hasKey } from "@/lib/lookup";
import { useMadeRow } from "@/lib/useMadeRow";

import { ComplianceFloor } from "./BuildAgentForm";
import { LanguageField, NAME_FIELD_ID, NAME_HELP, NameField, nameProblem, type TypedAgent } from "./details";
import { NEW_AGENT } from "../../_ui/copy";

/**
 * STEP 1 OF A NEW AGENT: ITS NAME AND LANGUAGE (founder, 16 Nov 2026: name, voice, done).
 *
 * An agent is staff with no script of its own, so nothing here asks what it will say or
 * which job it does: that is written on the Inbound line or campaign it is given at the end.
 * It is made able to do both (`both`), so either job can use it; "which way it calls" and the
 * longest call are behind the quiet link to the blank flow. The server writes both notice
 * sentences in its language with both switches off (D-669), and the floor below says so
 * before the agent exists.
 */

/** What the next steps need of the agent just made. */
export type CreatedAgent = { id: string; name: string };

/** The name a new agent starts with until the owner types another. */
export const DEFAULT_NAME = "Front desk";

export function NameStep({
  slug,
  typed,
  onTyped,
  onMore,
  onCreated,
}: {
  slug: string;
  typed: TypedAgent;
  onTyped: (next: TypedAgent) => void;
  onMore: () => void;
  onCreated: (agent: CreatedAgent) => void;
}) {
  const session = useClientSession();
  // The languages the server offers this account, and its starting one (null until they
  // are in, so the picker never settles on a language the account was not offered).
  const languageChoices = useAgentLanguageChoices(session);
  const startLanguage = useBusinessLanguage();
  const language = typed.language ?? startLanguage;
  const setLanguage = (next: AgentLanguage) => onTyped({ ...typed, language: next });
  const name = typed.name ?? DEFAULT_NAME;
  const setName = (next: string) => onTyped({ ...typed, name: next });
  const trimmed = name.trim();
  const [tried, setTried] = useState(false);
  const create = useCreateAgent(session);
  const createFeedback = useActionFeedback(create, { errorDisplay: "inline" });
  const sending = useMadeRow(
    create.error,
    useAgents(session).data,
    (agent) => agent.name === create.variables?.name,
    ({ id, name: made }) => onCreated({ id, name: made }),
  );
  // A refusal about the name stands at the name, until it is changed.
  const refusedName = create.variables?.name === trimmed ? agentNameProblem(create.error) : null;
  const shownNameProblem = (tried ? nameProblem(name) : null) ?? refusedName;
  useEffect(() => {
    if (refusedName !== null) document.getElementById(NAME_FIELD_ID)?.focus();
  }, [refusedName]);
  /* `org:manage` is what POST /v1/agents requires (the owner's permission). */
  const write = useWriteAccess(session, "org:manage", "create an agent");
  // Known to be refused: nothing here is theirs to fill in. While it is not known, only the button waits.
  const locked = !write.allowed && !write.unknown;

  useCopilotSurface({
    route: `/c/${slug}/agents/new`,
    title: "New agent",
    realm: "client",
    fields: [
      {
        id: "new-agent-name",
        label: "Name",
        type: "text",
        value: name,
        help: NAME_HELP,
      },
      {
        id: "new-agent-language",
        label: "Language",
        type: "select",
        value: language ?? "",
        options: languageChoices.map(({ value, label }) => ({ value, label })),
      },
    ],
    facts: [
      {
        key: "what_is_next",
        label: "What comes after",
        value: "its voice, then giving it a job: an Inbound line or a campaign, where its script is written",
      },
    ],
    apply: (items) => {
      // One write for all of them: each is a part of the same value.
      const next = { ...typed };
      for (const item of items) {
        const text = asText(item.value);
        if (item.field_id === "new-agent-name") next.name = text;
        else if (item.field_id === "new-agent-language" && hasKey(LANGUAGE_NAMES, text)) next.language = text;
      }
      onTyped(next);
    },
    unsaved: typed.name !== null || language !== startLanguage,
  });

  const submit = () => {
    setTried(true);
    // A created agent moves the flow on to its voice: a second press would make a second one.
    if (nameProblem(name)) {
      document.getElementById(NAME_FIELD_ID)?.focus();
      return;
    }
    if (!write.allowed || language === null || create.isPending || create.isSuccess) return;
    sending();
    create.mutate(
      { name: trimmed, direction: "both", language_primary: language },
      { onSuccess: (agent) => onCreated({ id: agent.id, name: agent.name }) },
    );
  };

  return (
    <Panel className="space-y-4">
      <h2 className="sr-only">Your new agent</h2>
      <RestrictionNote reason={write.reason} />
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className={FORM_SENTENCE}>
          <span data-word aria-hidden>
            Callers hear the name
          </span>
          <NameField inSentence value={name} onChange={setName} error={shownNameProblem} disabled={locked} />
          <span data-word aria-hidden>
            and it greets them in
          </span>
          <LanguageField inSentence value={language} onChange={setLanguage} disabled={locked} />
        </div>
        <div className="border-y border-line">
          <ComplianceFloor />
        </div>
        {create.error && refusedName === null ? <ProblemNotice error={create.error} /> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ActionButton
            type="submit"
            status={createFeedback.status}
            disabled={!write.allowed || language === null || create.isSuccess}
            pendingLabel="Creating…"
            successLabel="Created"
          >
            Create agent
          </ActionButton>
          <p className="text-meta text-ink-muted">{NEW_AGENT.createdOff}</p>
          {/* No way on for someone who cannot create one. */}
          {locked ? null : (
            <button type="button" className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL} mx-0 max-sm:-ml-2 sm:-mr-2 sm:ml-auto`} onClick={onMore}>
              {NEW_AGENT.moreChoices}
            </button>
          )}
        </div>
      </form>
    </Panel>
  );
}
