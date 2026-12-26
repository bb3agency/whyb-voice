"use client";

/**
 * The fields that describe WHAT an agent is — its name, which way its calls go, and the
 * languages it replies in (its main language first, D-815).
 *
 * ## Why these three are a client's and the rest of the configuration is not
 *
 * D-21's boundary is about what an agent SAYS and what it CAPTURES: a script change or an
 * extraction-schema change regenerates prompt hints and needs a regression run against
 * real calls, so both route through us. None of the three below does. They are the
 * object's own description, and they are exactly what `lifecycle.update_agent` accepts.
 *
 * ## Two things the server does that this form must not describe as a column write
 *
 * - **A LIVE agent is republished in the same transaction.** All three ride on
 *   `AgentConfig` and reach the vendor's agent object, so the row write happens first and
 *   the engine push second — a vendor failure rolls the row back with it, and our record
 *   never claims a configuration the engine was not sent. That is why saving on a live
 *   agent can fail, and why the failure is rendered rather than swallowed.
 * - **Direction rings a phone.** Republishing runs `route_inbound_numbers`, which BINDS
 *   this agent's numbers when it answers inbound and RELEASES them when it does not — so
 *   moving a "both" agent to outbound genuinely stops it picking up. The hint says so,
 *   because a client who thinks this only changes a label will change it on a Friday.
 *
 * ## Each is a value in a sentence, and saves by itself (founder, 26 Dec 2026)
 *
 * Three rows of a `SentenceList`: what callers know it as and what it is for, which way its calls
 * go, what it speaks. A pressed value opens its own editor under its row and sends its own field.
 *
 * A deleted agent's page never draws these: the server refuses the edit
 * (`agent_archived`), and `sections/deletedAgent` states what the agent was instead.
 */

import Link from "next/link";
import { languageLabel } from "@/lib/languageNames";
import { useState } from "react";
import { Languages, Phone, User } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";

import { CALL_HANDLING_EDITOR, EditableSetting, RowEditor, useRowChange, useRowEditor } from "@/components/callHandlingRows";
import { OpenUnder, SentenceRow } from "@/components/callSentence";
import { ANY_LENGTH_LABEL, FIELD, FIELD_HINT, NOTICE_BAR, NOTICE_BASE, SECONDARY_BUTTON_SM } from "@/components/ui";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { useFormValidation } from "@/components/formValidation";
import { LANGUAGE_NAMES } from "@/lib/agentState";
import { useAgentLanguageChoices } from "@/lib/api/agentLanguages";
import {
  useUpdateAgent,
  type Agent,
  type AgentDirection,
  type AgentLanguage,
  type AgentUpdateIn,
} from "@/lib/api/agents";
import { clientCatalogueAudience, useEngineCatalogue, useHeldVoice } from "@/lib/api/engineCatalogue";
import { useWriteAccess } from "@/lib/api/hooks";
import { useAgentJobs } from "@/lib/api/agentJobs";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { laterOnLines } from "@/lib/laterOnLines";
import { hasKey } from "@/lib/lookup";
import { unspokenNote } from "@/lib/voiceShelf";

import { useRowSurface } from "./rowSurface";
import { DIRECTIONS } from "./DirectionChoice";
import { PURPOSES, type AgentPurpose } from "./PurposeChoice";
import { asText } from "@/lib/copilot/types";
import { AGENT_NAME_MAX_CHARS } from "@/lib/textLimits";

type Which = "name" | "purpose" | "direction" | "language" | "extras";

/** Which way its calls go, as the sentence says it. */
const DIRECTION_SAID: Record<AgentDirection, string> = {
  inbound: "answers calls",
  outbound: "makes calls",
  both: "answers and makes calls",
};
const DIRECTION_PICK: Record<AgentDirection, string> = { inbound: "Answers calls", outbound: "Makes calls", both: "Both" };

export function AgentIdentity({ agent }: { agent: Agent }) {
  const session = useClientSession();
  const languageChoices = useAgentLanguageChoices(session);
  const save = useUpdateAgent(session, agent.id);
  // The value itself says "Saved"; a toast only where a line or a campaign gets the change later.
  const feedback = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: (saved) => (saved.engine_synced === false ? laterOnLines("Saved", saved) : null),
  });
  const [last, setLast] = useState<Which | null>(null);
  /* After a main-language change is saved: the language the notices moved to, said until the
     owner closes it (D-838). */
  const [rewriteOffer, setRewriteOffer] = useState<string | null>(null);
  const write = useWriteAccess(session, "org:manage", "change this agent's details");
  const valid = useFormValidation();

  /* Each editor holds only the owner's EDIT (`null` = untouched) and shows the server's value
     otherwise. A seeded copy went stale when the agent was changed elsewhere (Pip's rename, another
     tab): the screen showed an unsaved change nobody made, and the next save wrote the old value
     back over the newer one. */
  const errorOf = (which: Which) => (last === which ? save.error : null);
  const name = useRowEditor<string | null>(() => null, errorOf("name"));
  const purpose = useRowEditor<AgentPurpose | null>(() => null, errorOf("purpose"));
  const direction = useRowEditor<AgentDirection | null>(() => null, errorOf("direction"));
  /* `AgentOut.language_primary` is a bare `str` on the wire while `AgentUpdateIn` accepts a closed
     union, so a stored language this build cannot offer stays the selected option and is never sent. */
  const language = useRowEditor<AgentLanguage | null>(() => null, errorOf("language"));
  const extras = useRowEditor<AgentLanguage[] | null>(() => null, errorOf("extras"));

  const nameNow = name.form ?? agent.name;
  const purposeNow = purpose.form ?? agent.purpose;
  const directionNow = direction.form ?? agent.direction;
  // A live line answers in this agent's voice whatever this setting says (D-997).
  const onALine = useAgentJobs(session, agent.id).data?.jobs.some((job) => job.kind === "inbound_line" && job.status === "published");
  const mainLanguage = language.form ?? agent.language_primary;
  /* The other languages it replies in (D-815), in the order the server holds them. The main
     language is always first on the wire, so it is never also one of these. */
  const storedExtras = agent.reply_languages.slice(1);
  const extrasNow = extras.form ?? storedExtras;

  const changed: Record<Which, boolean> = {
    // An emptied name counts as a change, so Save is there to say that it needs one.
    name: name.editing && nameNow.trim() !== agent.name,
    purpose: purpose.editing && purposeNow !== agent.purpose,
    direction: direction.editing && directionNow !== agent.direction,
    language: language.editing && mainLanguage !== agent.language_primary,
    extras: extras.editing && extrasNow.join() !== storedExtras.join(),
  };
  useRowChange(name, changed.name);
  useRowChange(purpose, changed.purpose);
  useRowChange(direction, changed.direction);
  useRowChange(language, changed.language);
  useRowChange(extras, changed.extras);

  const catalogue = useEngineCatalogue(session);
  const voiceId = agent.engine_voice_id ?? null;
  const held = useHeldVoice(session, clientCatalogueAudience(session), agent.id, voiceId, catalogue.data);
  const voice = held ?? catalogue.data?.voices.find((entry) => entry.voice_id === voiceId);
  const unspoken = voice ? unspokenNote(voice, mainLanguage) : null;

  useRowSurface({
    route: "/c/{slug}/agents/{id}",
    title: "Agent: what it is",
    realm: "client",
    fields: [
      { id: "agent-name", label: "Name (callers hear it)", type: "text", value: nameNow },
      {
        id: "agent-direction",
        label: "What it does",
        type: "select",
        value: directionNow,
        options: DIRECTIONS.map((d) => ({ value: d.value, label: d.label })),
        help: "Changing this on a switched-on agent changes which numbers it answers.",
      },
      {
        id: "agent-language",
        label: "Language",
        type: "select",
        value: mainLanguage,
        options: languageChoices.map((c) => ({ value: c.value, label: c.label })),
      },
      {
        id: "agent-purpose",
        label: "What this agent is for",
        type: "select",
        value: purposeNow,
        options: PURPOSES.map((p) => ({ value: p.value, label: p.label })),
        help: "A helping agent never marks a caller interested from their tone alone.",
      },
    ],
    facts: [{ key: "agent_id", label: "Agent id", value: agent.id }],
    // Each value it fills stands in its own open editor, to be saved or cancelled there.
    apply: (items) => {
      if (!write.allowed) return;
      for (const item of items) {
        const value = asText(item.value);
        if (item.field_id === "agent-name" && value.trim()) fill(name, value);
        const dir = DIRECTIONS.find((d) => d.value === value);
        if (item.field_id === "agent-direction" && dir) fill(direction, dir.value);
        if (item.field_id === "agent-language" && hasKey(LANGUAGE_NAMES, value)) fill(language, value);
        const aim = PURPOSES.find((p) => p.value === value);
        if (item.field_id === "agent-purpose" && aim) fill(purpose, aim.value);
      }
    },
  });

  /* ONLY what moved: the API treats an omitted field as "leave this alone", which is what stops two
     edits on one screen racing each other into a read-modify-write. */
  const send = (which: Which, patch: AgentUpdateIn, done: () => void) => {
    if (save.isPending) return;
    setLast(which);
    save.mutate(patch, { onSuccess: done });
  };
  const setting = (which: Which, editor: { editing: boolean; open: () => void; close: () => void }) => ({
    canChange: write.allowed,
    editing: editor.editing,
    changed: changed[which],
    status: last === which ? feedback.status : ("idle" as const),
    onOpen: editor.open,
    onClose: editor.close,
  });
  const bar = (which: Which, editor: { refusal: Error | null; close: () => void }) => ({
    label: "Save",
    changed: changed[which],
    status: last === which ? feedback.status : ("idle" as const),
    // One write serves them all: while one saves, the others wait.
    waitingFor: save.isPending && last !== which ? "Waiting for your other change to save." : null,
    refusal: editor.refusal,
    onCancel: editor.close,
  });

  return (
    <>
      <SentenceRow icon={User} place="sunrise">
        Callers know it as{" "}
        <EditableSetting name="Name" hint="Callers hear this name." value={agent.name} {...setting("name", name)}>
          <RowEditor
            {...bar("name", name)}
            onSave={valid.onSubmit(() => {
              if (changed.name) send("name", { name: nameNow.trim() }, name.close);
            })}
          >
            <div className={CALL_HANDLING_EDITOR}>
              <input
                {...valid.field("name", "Give this agent a name.")}
                aria-label="Name"
                required
                minLength={2}
                maxLength={AGENT_NAME_MAX_CHARS}
                value={nameNow}
                onChange={(event) => name.setForm(event.target.value)}
                className={FIELD}
              />
              {valid.error("name")}
            </div>
          </RowEditor>
        </EditableSetting>
        , for{" "}
        <EditableSetting
          name="What this agent is for"
          value={PURPOSES.find((p) => p.value === agent.purpose)?.label.toLowerCase() ?? agent.purpose}
          {...setting("purpose", purpose)}
        >
          <RowEditor
            {...bar("purpose", purpose)}
            onSave={() => {
              if (changed.purpose) send("purpose", { purpose: purposeNow }, purpose.close);
            }}
          >
            <OneOfAFew label="What this agent is for" options={PURPOSES} value={purposeNow} onChange={purpose.setForm} />
          </RowEditor>
        </EditableSetting>
      </SentenceRow>

      <SentenceRow icon={Phone} place="sea">
        It{" "}
        <EditableSetting name="What it does" value={DIRECTION_SAID[agent.direction]} {...setting("direction", direction)}>
          <RowEditor
            {...bar("direction", direction)}
            onSave={() => {
              if (changed.direction) send("direction", { direction: directionNow }, direction.close);
            }}
          >
            <OneOfAFew
              label="What it does"
              options={DIRECTIONS.map((d) => ({ ...d, label: DIRECTION_PICK[d.value] }))}
              value={directionNow}
              onChange={direction.setForm}
              note={
                directionNow === "outbound" && onALine
                  ? "It still answers its Inbound lines."
                  : agent.status === "live"
                    ? "Changing it changes which numbers it answers."
                    : null
              }
            />
          </RowEditor>
        </EditableSetting>
      </SentenceRow>

      <SentenceRow icon={Languages} place="evening">
        Speaks{" "}
        <EditableSetting
          name="Main language"
          hint="Its notices switch to it. Your script is not translated."
          value={languageLabel(agent.language_primary)}
          {...setting("language", language)}
        >
          <RowEditor
            {...bar("language", language)}
            onSave={() => {
              if (!changed.language) return;
              send("language", { reply_languages: [mainLanguage, ...storedExtras.filter((tag) => tag !== mainLanguage)] }, () => {
                language.close();
                setRewriteOffer(mainLanguage);
              });
            }}
          >
            <div className={CALL_HANDLING_EDITOR}>
              <select
                aria-label="Main language"
                value={mainLanguage}
                onChange={(event) => {
                  if (hasKey(LANGUAGE_NAMES, event.target.value)) language.setForm(event.target.value);
                }}
                className={FIELD}
              >
                {/* A language the API added or retired is still shown as the agent's own, so opening
                    this never changes it. */}
                {!languageChoices.some((choice) => choice.value === mainLanguage) && (
                  <option value={mainLanguage}>{languageLabel(mainLanguage)}</option>
                )}
                {languageChoices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </div>
          </RowEditor>
        </EditableSetting>{" "}
        {storedExtras.length ? "and also" : "and"}{" "}
        <EditableSetting
          name="It also replies in"
          hint="Callers who speak these are answered in them."
          value={storedExtras.length ? languagesSaid(storedExtras.map(languageLabel)) : "no other language"}
          {...setting("extras", extras)}
        >
          <RowEditor
            {...bar("extras", extras)}
            onSave={() => {
              if (changed.extras) send("extras", { reply_languages: [agent.language_primary, ...extrasNow] }, extras.close);
            }}
          >
            <fieldset className="space-y-2">
              <legend className="sr-only">It also replies in</legend>
              {languageChoices
                .filter((choice) => choice.value !== agent.language_primary)
                .map((choice) => (
                  <label key={choice.value} className="flex items-center gap-2 text-body text-ink touch:min-h-11">
                    <input
                      type="checkbox"
                      checked={extrasNow.includes(choice.value)}
                      onChange={(event) =>
                        extras.setForm(
                          event.target.checked
                            ? [...extrasNow, choice.value]
                            : extrasNow.filter((tag) => tag !== choice.value),
                        )
                      }
                    />
                    {choice.label}
                  </label>
                ))}
            </fieldset>
          </RowEditor>
        </EditableSetting>
        {unspoken ? (
          <span role="status" className="block text-meta leading-snug text-warn">
            {unspoken}
          </span>
        ) : null}
        <OpenUnder open={rewriteOffer !== null}>
          {rewriteOffer !== null ? (
            <OpeningLineOffer agentId={agent.id} language={rewriteOffer} onDismiss={() => setRewriteOffer(null)} />
          ) : null}
        </OpenUnder>
      </SentenceRow>
    </>
  );
}

/** Pip's value for one setting, in that setting's own open editor. */
function fill<T>(editor: { open: () => void; setForm: (value: T) => void }, value: T) {
  editor.open();
  editor.setForm(value);
}

/** "English, Hindi and Tamil". */
export function languagesSaid(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One short choice, each in its own box, with what the chosen one does under them. */
function OneOfAFew<T extends string>({
  label,
  options,
  value,
  onChange,
  note = null,
}: {
  label: string;
  options: readonly { value: T; label: string; hint: string }[];
  value: T;
  onChange: (next: T) => void;
  note?: string | null;
}) {
  return (
    <div>
      <SegmentedControl
        label={label}
        labels
        // In a box this small a row that scrolls cuts its last word, so it takes a second line.
        className="max-sm:mx-0! max-sm:flex-wrap max-sm:px-0!"
        options={options.map(({ value: key, label: words }) => ({ value: key, label: words }))}
        value={value}
        onValueChange={(next) => {
          const option = options.find((one) => one.value === next);
          if (option) onChange(option.value);
        }}
      />
      <p className={`${FIELD_HINT} mt-2`}>
        {options.find((option) => option.value === value)?.hint} {note}
      </p>
    </div>
  );
}

/**
 * Said after the main language changed (D-838): the notices are already rewritten by the
 * server. What a call opens with is written on each Inbound line and campaign, not on the
 * agent (D-997, D-1005), so the agent's jobs are linked here to change theirs; an agent with
 * none is pointed to where jobs are made.
 */
function OpeningLineOffer({
  agentId,
  language,
  onDismiss,
}: {
  agentId: string;
  language: string;
  onDismiss: () => void;
}) {
  const { session, href } = useClientRealm();
  const jobs = useAgentJobs(session, agentId);
  const slug = session.orgSlug;
  const name = languageLabel(language);
  const listed = jobs.data ? jobs.data.jobs : null;
  const generic = jobs.isError || (listed != null && listed.length === 0);
  return (
    <div role="status" className={`${NOTICE_BASE} ${NOTICE_BAR.neutral}`}>
      <p>Its notices are now in {name}.</p>
      <p>Each line and campaign has its own opening. Change it there.</p>
      {jobs.isError && <p>Its lines and campaigns did not load.</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        {listed?.map((job) => (
          <Link
            key={`${job.kind}-${job.id}`}
            href={href(
              job.kind === "inbound_line" ? `/c/${slug}/inbound/${job.id}` : `/c/${slug}/campaigns/${job.id}`,
            )}
            className={`${SECONDARY_BUTTON_SM} ${ANY_LENGTH_LABEL}`}
          >
            {job.name}
          </Link>
        ))}
        {generic && (
          <>
            <Link href={href(`/c/${slug}/inbound`)} className={SECONDARY_BUTTON_SM}>
              Inbound
            </Link>
            <Link href={href(`/c/${slug}/campaigns`)} className={SECONDARY_BUTTON_SM}>
              Campaigns
            </Link>
          </>
        )}
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onDismiss}>
          Done
        </button>
      </div>
    </div>
  );
}
