"use client";

/**
 * THE WHATSAPP ACTION, for somebody who has never heard of a template (D-1155).
 *
 * - Nothing connected: one line and one button, Connect WhatsApp, with a quiet way in for a
 *   business that already sends through another company.
 * - Connected: which approved message, how it will look, when to send it, and what goes in
 *   each blank, every one a plain choice.
 *
 * Messages are read from the same list Integrations shows (`useWhatsAppTemplates`), so an
 * owner never types a template name, a language code or a phone number id. Those boxes exist
 * only for a pasted key, where we cannot read the account's messages.
 */

import Link from "next/link";
import { useId } from "react";

import { ServiceLogo } from "@/components/console/serviceLogo";
import { TEXT_ACTION } from "@/components/console/section";
import type { FormValidation } from "@/components/formValidation";
import { FIELD, FIELD_HINT, FIELD_LABEL, PRIMARY_BUTTON, ProblemNotice, Skeleton } from "@/components/ui";
import { MessagePreview } from "@/components/whatsapp/MessagePreview";
import type { Session } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";
import {
  PURPOSE_LABELS,
  SENT_BY_ITSELF,
  templateLanguageLabel,
  templateNameFrom,
  useWhatsAppTemplates,
  whatsappConnectPath,
  type WhatsAppTemplate,
} from "@/lib/api/whatsapp";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";
import { detailsOf, draftOf, placesInUse } from "@/lib/whatsappMessage";

import type { KindDraft } from "./KindFields";
import { LEAD_FIELD_PREFIX, newParam, type CapturedField, type DraftParam } from "./params";

/** Before any WhatsApp is connected: connect first, choose the message after. */
export function ConnectWhatsApp({ session, onOwnKey }: { session: Session; onOwnKey: () => void }) {
  const { href } = useClientRealm();
  return (
    <div className="flex flex-col items-center gap-4 py-6 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl border border-line bg-surface">
        <ServiceLogo service="whatsapp" className="h-9 w-9" />
      </span>
      <p className="max-w-sm text-body text-ink [text-wrap:balance]">
        Connect your WhatsApp once. Then choose the message your agents send.
      </p>
      <Link className={PRIMARY_BUTTON} href={href(whatsappConnectPath(session.orgSlug))}>
        Connect WhatsApp
      </Link>
      <button type="button" className={TEXT_ACTION} onClick={onOwnKey}>
        I use AiSensy or Interakt
      </button>
    </div>
  );
}

/** A message's name in the owner's words, with its language. */
export function messageTitle(t: Pick<WhatsAppTemplate, "purpose" | "name" | "language">): string {
  return `${lookup(PURPOSE_LABELS, t.purpose) ?? plainWords(t.name)} · ${templateLanguageLabel(t.language)}`;
}

/** The parameter that says who it goes to; every other one fills a blank, in order. */
export function blanksOf(params: readonly DraftParam[]): DraftParam[] {
  const recipient = params.find((p) => p.source === "lead_var" && p.lead_var === "caller_phone");
  return params.filter((p) => p !== recipient);
}

/** The details standing in a message: one the owner took out is filled by nobody. */
function inMessage(t: Pick<WhatsAppTemplate, "variables" | "body">): WhatsAppTemplate["variables"] {
  return placesInUse(t.body, t.variables.length).map((place) => t.variables[place]);
}

/**
 * The parameters a chosen message needs. A blank about the business itself ("Your phone
 * number") starts as always the same, with the example Meta was given, which for our own
 * messages is the business's real one; any other is filled from the call.
 */
export function paramsFor(template: Pick<WhatsAppTemplate, "variables" | "body">): DraftParam[] {
  const taken = new Set(["recipient"]);
  const blanks = inMessage(template).map((variable, i): DraftParam => {
    const label = variable.label || `Blank ${i + 1}`;
    const slug = templateNameFrom(label).slice(0, 40).replace(/_+$/, "");
    let name = /^[a-z]/.test(slug) ? slug : `blank_${i + 1}`;
    if (taken.has(name)) name = `${name}_${i + 1}`;
    taken.add(name);
    const fixed = label.startsWith("Your ") && Boolean(variable.example);
    return {
      ...newParam(),
      name,
      description: variable.example ? `${label}, for example ${variable.example}.` : `${label}.`,
      required: true,
      source: fixed ? "static" : "ai",
      value: fixed ? (variable.example ?? "") : "",
    };
  });
  return [{ ...newParam(), name: "recipient", source: "lead_var", description: "The caller's number." }, ...blanks];
}

/** The four plain ways to fill a blank, as one select value. */
function choiceOf(p: DraftParam): string {
  return p.source === "lead_var" ? `detail:${p.lead_var}` : p.source;
}

export function WhatsAppMessage({
  session,
  draft,
  onChange,
  params,
  onParams,
  when,
  onWhen,
  fields,
  valid,
}: {
  session: Session;
  draft: KindDraft;
  onChange: (next: KindDraft) => void;
  params: DraftParam[];
  onParams: (next: DraftParam[]) => void;
  /** When the agent sends it, in plain words: what the model decides from. */
  when: string;
  onWhen: (next: string) => void;
  fields: readonly CapturedField[] | null;
  valid: FormValidation;
}) {
  const id = useId();
  const { href } = useClientRealm();
  const templates = useWhatsAppTemplates(session);
  if (templates.isPending) return <Skeleton rows={3} label="Loading your messages…" />;
  if (!templates.data) {
    return (
      <ProblemNotice
        what="Your approved messages did not load."
        error={templates.error ?? new Error("We could not load your approved messages.")}
        onRetry={() => void templates.refetch()}
      />
    );
  }
  const offered = templates.data.filter((t) => !SENT_BY_ITSELF.includes(t.purpose ?? ""));
  const approved = offered.filter((t) => t.status === "approved");
  const key = (t: Pick<WhatsAppTemplate, "name" | "language">) => `${t.name}|${t.language}`;
  const chosen = approved.find((t) => t.name === draft.template && t.language === draft.language);
  const gone = Boolean(draft.template) && !chosen;
  const blanks = blanksOf(params);
  const places = chosen ? placesInUse(chosen.body, chosen.variables.length) : [];
  const shown = (chosen ? detailsOf(chosen) : []).map((detail, place) => {
    const filler = blanks[places.indexOf(place)];
    return filler?.source === "static" && filler.value ? { ...detail, example: filler.value } : detail;
  });
  const setBlank = (index: number, change: Partial<DraftParam>) => {
    const target = blanks[index];
    onParams(params.map((p) => (p === target ? { ...p, ...change } : p)));
  };

  if (approved.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-body text-ink">
          {offered.length > 0
            ? "Your messages are waiting for WhatsApp to approve them. It usually takes a day."
            : "You have no approved message to send yet."}
        </p>
        <Link className={TEXT_ACTION} href={href(whatsappConnectPath(session.orgSlug))}>
          See your messages
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <label className="block">
          <span className={FIELD_LABEL}>Which message?</span>
          <select
            {...valid.field("template", "Choose a message.")}
            className={FIELD}
            required
            value={chosen ? key(chosen) : ""}
            onChange={(e) => {
              const picked = approved.find((t) => key(t) === e.target.value);
              if (!picked) return;
              onChange({ ...draft, template: picked.name, language: picked.language, phone_number_id: "" });
              onParams(paramsFor(picked));
            }}
          >
            <option value="">Choose a message</option>
            {approved.map((t) => (
              <option key={t.id} value={key(t)}>
                {messageTitle(t)}
              </option>
            ))}
          </select>
        </label>
        {valid.error("template")}
        {gone ? (
          <p className="mt-1 text-meta text-warn">The message it used is not approved now. Choose another.</p>
        ) : null}
      </div>

      {chosen ? (
        <div className="max-w-md">
          <MessagePreview draft={draftOf(chosen, shown)} details={shown} label="How it will look" />
        </div>
      ) : null}

      <div>
        <label className="block" htmlFor={`${id}-when`}>
          <span className={FIELD_LABEL}>When should your agent send it?</span>
        </label>
        <textarea
          {...valid.field("description", "Say when your agent should send it.")}
          id={`${id}-when`}
          className={FIELD}
          rows={2}
          minLength={10}
          required
          value={when}
          onChange={(e) => onWhen(e.target.value)}
        />
        {valid.error("description")}
        <p className={FIELD_HINT}>It always asks the caller first.</p>
      </div>

      {chosen && places.length > 0 ? (
        <fieldset className="space-y-3">
          <legend className="text-body font-semibold text-ink">What goes in the message</legend>
          {inMessage(chosen).map((variable, i) => {
            const param = blanks[i];
            if (!param) return null;
            const label = variable.label || `Blank ${i + 1}`;
            const choice = choiceOf(param);
            const details = (fields ?? []).map((f) => ({ value: `detail:${LEAD_FIELD_PREFIX}${f.key}`, label: f.label }));
            const known = ["ai", "static", "detail:caller_phone", ...details.map((d) => d.value)].includes(choice);
            return (
              <div key={`${param.name}-${i}`} className="grid grid-cols-1 gap-2 sm:has-[>:nth-child(2)]:grid-cols-2">
                <label className="block">
                  <span className={FIELD_LABEL}>{label}</span>
                  <select
                    className={FIELD}
                    value={choice}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next.startsWith("detail:")) setBlank(i, { source: "lead_var", lead_var: next.slice(7) });
                      else setBlank(i, { source: next === "static" ? "static" : "ai" });
                    }}
                  >
                    <option value="ai">Your agent fills it from the call</option>
                    <option value="static">Always the same</option>
                    <option value="detail:caller_phone">The caller&rsquo;s phone number</option>
                    {details.map((d) => (
                      <option key={d.value} value={d.value}>
                        {`What they told us: ${d.label}`}
                      </option>
                    ))}
                    {known ? null : (
                      <option value={choice}>
                        {fields === null ? "What they told us" : "A detail your agent no longer notes"}
                      </option>
                    )}
                  </select>
                </label>
                {param.source === "static" ? (
                  <div>
                    <label className="block">
                      <span className={FIELD_LABEL}>Always say</span>
                      <input
                        {...valid.field(`blank-${i}`, "Type what it should say.")}
                        className={FIELD}
                        required
                        value={param.value}
                        onChange={(e) => setBlank(i, { value: e.target.value })}
                      />
                    </label>
                    {valid.error(`blank-${i}`)}
                  </div>
                ) : null}
              </div>
            );
          })}
        </fieldset>
      ) : null}
    </div>
  );
}
