"use client";

/**
 * SETTING UP OR CHANGING ONE INTEGRATION — the guided form for every job except booking. It is
 * the same form for the business's shared set-up and for one campaign's or line's own version
 * (D-1178): the caller says what a save does with the body.
 *
 * What a client needs is up front: which service (when a job offers more than one), the
 * job's own settings (`KindFields.tsx`) and the account it uses. The machine half — the
 * action's `name`, what the agent is told, the values it collects and what
 * it says while it works — is derived (`jobs.ts`) and sits under Advanced, closed, with
 * the fact in its subtitle. A custom API opens Advanced, because there the values ARE the
 * job (REDESIGN-2). The wire body is unchanged.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { ActionButton, useAsyncAction } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { SettingRows } from "@/components/console/settingRow";
import { useFormValidation } from "@/components/formValidation";
import { Why } from "@/components/why";
import { Disclosure, FIELD, FIELD_HINT, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { useCredentials, type ActionToolInput } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useWhatsApp } from "@/lib/api/whatsapp";

import { FormFoot } from "@/components/formFoot";
import { AccountRow } from "./AccountRow";
import { DEFAULT_INSTRUCTIONS, NAME_BASE, defaultParams, uniqueName } from "./jobs";
import { KindFields, buildConfig, initialDraft, type KindDraft } from "./KindFields";
import { ParamEditor } from "./ParamEditor";
import type { StoredAction } from "./rows";
import { ConnectWhatsApp, WhatsAppMessage } from "./WhatsAppMessage";
import { credentialKindFor, fromParam, toParam, type CapturedField, type DraftParam, type Kind, type Provider } from "./params";

const DEFAULT_PROVIDER: Partial<Record<Kind, Provider>> = {
  whatsapp: "aisensy",
  calendar: "google",
  payment_link: "razorpay",
  crm: "zoho",
  caller_lookup: "zoho",
};

/** Which providers a kind offers, in the order shown. */
const PROVIDER_CHOICES: Partial<Record<Kind, { value: Provider; label: string }[]>> = {
  whatsapp: [
    { value: "aisensy", label: "AiSensy" },
    { value: "meta_cloud", label: "My own key from Meta" },
    { value: "interakt", label: "Interakt" },
  ],
  crm: [
    { value: "zoho", label: "Zoho CRM" },
    { value: "hubspot", label: "HubSpot" },
  ],
  caller_lookup: [
    { value: "zoho", label: "Zoho CRM" },
    { value: "hubspot", label: "HubSpot" },
    { value: "sheet", label: "A Google Sheet" },
    { value: "api", label: "Your own API" },
  ],
};

const NAME_PATTERN = "[a-zA-Z][a-zA-Z0-9_]{2,39}";

export function ActionForm({
  kind,
  session,
  onSave,
  onDone,
  existing,
  takenNames = [],
  fields,
  saveLabel,
  onlyHere = false,
}: {
  kind: Kind;
  session: Session;
  /** Write it. A refusal stays under the form with everything typed still there. */
  onSave: (body: ActionToolInput) => Promise<unknown>;
  /** After a save, and on Cancel. */
  onDone: () => void;
  /** What is stored now; absent, this sets a new one up. */
  existing?: StoredAction;
  /** Names already used, so a derived name never collides. */
  takenNames?: readonly string[];
  /** The details a value can be filled from; null while they are not known. */
  fields: readonly CapturedField[] | null;
  /** The button says what the save reaches. */
  saveLabel: string;
  /** One campaign's or line's version: its name is the shared one's to change. */
  onlyHere?: boolean;
}) {
  const submit = useAsyncAction(
    async (body: ActionToolInput) => {
      await onSave(body);
      onDone();
    },
    { errorDisplay: "inline" },
  );
  const formId = useId();
  const [touched, setTouched] = useState(false);
  useUnsavedGuard(touched && submit.status !== "success");
  const valid = useFormValidation();
  const choices = PROVIDER_CHOICES[kind];
  const [provider, setProvider] = useState<Provider>(
    choices?.find((c) => c.value === existing?.provider)?.value ?? DEFAULT_PROVIDER[kind] ?? "custom",
  );
  const base = kind === "calendar" ? "calendar_step" : NAME_BASE[kind];
  const [name, setName] = useState(existing?.name ?? uniqueName(base, takenNames));
  const [description, setDescription] = useState(
    existing?.description ?? (kind === "calendar" ? "" : DEFAULT_INSTRUCTIONS[kind]),
  );
  // Not a choice: a new action runs during the call (after-call work is a Follow-up), and
  // an older after-call one keeps its trigger until its owner moves it.
  const trigger = existing?.trigger === "after_call" ? "after_call" : "during_call";
  const [preCall, setPreCall] = useState(existing?.pre_call_message ?? "");
  const [credentialId, setCredentialId] = useState(existing?.credential_id ?? "");
  const [params, setParams] = useState<DraftParam[]>(() =>
    existing ? existing.params.map(fromParam) : defaultParams(kind, provider),
  );
  const [draft, setDraft] = useState<KindDraft>(() => initialDraft(kind, existing));
  // WhatsApp connected through our own sign-in lists its messages; a pasted key cannot.
  const whatsapp = useWhatsApp(session, kind === "whatsapp");
  const creds = useCredentials(session);
  const signedIn = whatsapp.data?.accounts.some((a) => a.status === "connected") === true;
  const [ownKey, setOwnKey] = useState(existing !== undefined && existing.provider !== "meta_cloud");
  const holdsKey = creds.data?.some((c) => ["aisensy", "interakt", "meta_cloud"].includes(c.kind)) === true;
  // Once, when the accounts land: a new set-up starts on a service that is connected, never on
  // one the owner would first have to notice is not theirs.
  const started = useRef(existing !== undefined);
  useEffect(() => {
    if (started.current || !creds.data) return;
    started.current = true;
    const holds = (accountKind: string | null) => creds.data.some((c) => c.kind === accountKind);
    if (kind === "payment_link") {
      const sender = ["meta_cloud", "aisensy", "interakt"].find(holds);
      if (sender) setDraft((d) => (d.msg_credential_id ? d : { ...d, msg_provider: sender }));
    } else if ((kind === "crm" || kind === "caller_lookup") && !holds(credentialKindFor(kind, provider))) {
      const next = choices?.find((c) => holds(credentialKindFor(kind, c.value)))?.value;
      if (next) {
        setProvider(next);
        setParams(defaultParams(kind, next));
      }
    }
  }, [creds.data, kind, provider, choices]);
  const pickCredential = useCallback((id: string) => setCredentialId(id), []);

  // Once, when the reads land: a new action uses the connected WhatsApp, or the key there is.
  const unread = kind === "whatsapp" && !signedIn && !holdsKey && !existing ? (whatsapp.error ?? creds.error) : null;
  const way: "loading" | "unread" | "connect" | "message" | "key" =
    kind !== "whatsapp"
      ? "key"
      : whatsapp.isPending || creds.isPending
        ? "loading"
        : ownKey
          ? "key"
          : signedIn
            ? "message"
            : holdsKey || existing
              ? "key"
              : unread
                ? "unread"
                : "connect";
  if (kind === "whatsapp" && way === "message" && provider !== "meta_cloud") setProvider("meta_cloud");

  const credentialKind = credentialKindFor(kind, provider);
  const fills = params.map((p) => p.name).filter(Boolean);
  const advancedFact = [
    `Named ${name || "—"}`,
    fills.length ? `fills ${fills.join(", ")}` : null,
    trigger === "after_call" ? "runs after the call" : "runs during the call",
  ]
    .filter(Boolean)
    .join(" · ");

  // The server refuses a save with no account where one is required
  // (`action_credential_required`), so the button waits for one instead of failing.
  const accountOptional = kind === "custom_api" || provider === "api";
  const accountMissing =
    credentialKind !== null &&
    !accountOptional &&
    !(credentialKind === "google_sheets" ? draft.sheet_credential : credentialId);
  const whatsappMissing = kind === "payment_link" && !draft.msg_credential_id;
  const messageMissing = way === "message" && !draft.template;
  const waitingFor =
    messageMissing ? (
      "Choose a message first."
    ) : accountMissing || whatsappMissing ? (
      <>
        {whatsappMissing && !accountMissing ? "Choose a WhatsApp account first." : "Choose an account first."}{" "}
        <Why inline>
          Your agent uses this account to do the job. Connect one on Integrations if none is listed.
        </Why>
      </>
    ) : null;

  function buildBody(): ActionToolInput {
    const needsProvider = kind !== "custom_api" && kind !== "sheets";
    return {
      kind,
      provider: needsProvider ? provider : null,
      name,
      description,
      trigger,
      pre_call_message: preCall || null,
      // A sheet's Google account is chosen with the spreadsheet itself.
      credential_id: (credentialKind === "google_sheets" ? draft.sheet_credential : credentialId) || null,
      params: params.map(toParam),
      config: buildConfig(kind, provider, draft, params),
    };
  }

  if (way === "loading") return <Skeleton rows={3} label="Checking your WhatsApp…" />;
  if (way === "connect" || way === "unread") {
    return (
      <div>
        {way === "unread" ? (
          <ProblemNotice
            what="We could not check your WhatsApp."
            error={unread}
            onRetry={() => {
              if (whatsapp.error) void whatsapp.refetch();
              if (creds.error) void creds.refetch();
            }}
          />
        ) : (
          <ConnectWhatsApp session={session} onOwnKey={() => setOwnKey(true)} />
        )}
        <FormFoot>
          <button type="button" className={SECONDARY_BUTTON} onClick={onDone}>
            Cancel
          </button>
        </FormFoot>
      </div>
    );
  }
  return (
    <form
      id={formId}
      className="min-w-0"
      noValidate
      onChange={() => setTouched(true)}
      onSubmit={valid.onSubmit(() => {
        if (submit.status !== "pending") submit.run(buildBody());
      })}
    >
      <div>
        <div className="space-y-4">
          {way === "message" ? (
            <WhatsAppMessage
              session={session}
              draft={draft}
              onChange={setDraft}
              params={params}
              onParams={setParams}
              when={description}
              onWhen={setDescription}
              fields={fields}
              valid={valid}
            />
          ) : null}
          {choices && way !== "message" ? (
            <label className="block">
              <span className={FIELD_LABEL}>{kind === "caller_lookup" ? "Look the caller up in" : "Using"}</span>
              {/* The logo sits inside the field, so this select spans the form like the fields under it. */}
              <span className="relative mt-1 block">
              <ServiceLogo
                service={provider}
                className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2"
              />
              <select
                className={`${FIELD} mt-0 pl-11`}
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as Provider;
                  // Values still at the old service's defaults follow the new service.
                  if (!existing && JSON.stringify(params) === JSON.stringify(defaultParams(kind, provider))) {
                    setParams(defaultParams(kind, next));
                  }
                  setProvider(next);
                  setCredentialId("");
                }}
              >
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              </span>
            </label>
          ) : null}

          {way === "message" ? null : (
            <KindFields kind={kind} provider={provider} draft={draft} onChange={setDraft} session={session} valid={valid} onlyWhenChoice={onlyHere} />
          )}

          {credentialKind && credentialKind !== "google_sheets" ? (
            <SettingRows className="border-y border-line first:-mt-3 first:border-t-0">
              <AccountRow
                label={way === "message" ? "Sent from" : "Account"}
                service={way === "message" ? { name: "WhatsApp", logo: "whatsapp" } : undefined}
                kind={credentialKind}
                value={credentialId}
                onChange={pickCredential}
                session={session}
                optional={accountOptional}
                onlyWhenChoice={onlyHere}
              />
            </SettingRows>
          ) : null}
          {kind === "whatsapp" && way === "key" && signedIn ? (
            <button type="button" className={TEXT_ACTION} onClick={() => {
                setOwnKey(false);
                setCredentialId("");
              }}>
              Use my connected WhatsApp
            </button>
          ) : null}
        </div>

        <Disclosure
          variant="inline"
          headingLevel={4}
          title="Advanced"
          defaultOpen={kind === "custom_api" && !existing}
          className="mt-3"
        >
          <p className="mb-3 text-meta text-ink-muted">{advancedFact}</p>
          <div className="space-y-3">
            {way === "message" ? null : (
            <div>
              <label className="block">
                <span className={FIELD_LABEL}>What your agent is told</span>
                <textarea
                  {...valid.field("description", "Say when your agent should do this.")}
                  className={FIELD}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  minLength={10}
                  required
                />
              </label>
              {valid.error("description")}
              <span className={FIELD_HINT}>Your agent decides when to do this from these words alone.</span>
            </div>
            )}
            {kind !== "caller_lookup" && way !== "message" ? (
              <ParamEditor params={params} onChange={setParams} fields={fields} />
            ) : null}
            <div className="flex flex-wrap gap-3">
              <label className="block flex-1 sm:min-w-[12rem]">
                <span className={FIELD_LABEL}>What your agent says while it works</span>
                <input
                  className={FIELD}
                  value={preCall}
                  maxLength={200}
                  onChange={(e) => setPreCall(e.target.value)}
                  placeholder="One moment, let me check."
                />
              </label>
            </div>
            {onlyHere ? null : (
            <div>
              <label className="block max-w-sm">
                <span className={FIELD_LABEL}>Name (for your developer)</span>
                <input
                  {...valid.field("name", "Name it with 3 to 40 letters, digits or _, starting with a letter.")}
                  className={FIELD}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  pattern={NAME_PATTERN}
                  required
                />
              </label>
              {valid.error("name")}
            </div>
            )}
            {way === "message" && !existing ? (
              <button
                type="button"
                className={TEXT_ACTION}
                onClick={() => {
                  setOwnKey(true);
                  setProvider("aisensy");
                  setCredentialId("");
                  setParams(defaultParams(kind, "aisensy"));
                }}
              >
                I use AiSensy or Interakt
              </button>
            ) : null}
          </div>
        </Disclosure>

        <FormFoot problem={submit.error ? <ProblemNotice error={submit.error} /> : null}>
          <button type="button" className={SECONDARY_BUTTON} onClick={onDone}>
            Cancel
          </button>
          <ActionButton
            type="submit"
            form={formId}
            status={submit.status}
            successLabel="Saved"
            waitingFor={waitingFor}
          >
            {saveLabel}
          </ActionButton>
        </FormFoot>
      </div>
    </form>
  );
}
