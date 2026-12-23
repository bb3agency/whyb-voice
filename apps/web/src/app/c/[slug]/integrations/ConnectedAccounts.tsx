"use client";

/**
 * ACCOUNTS YOUR AGENTS USE — the calendar, sheet, CRM, WhatsApp, payment and API accounts
 * this business's agents act in (D-700).
 *
 * Account-wide, which is why it lives on the Integrations page and not on an agent: one
 * WhatsApp account or one CRM serves every agent that uses it. Two ways in:
 *
 * - SIGN IN (Google Calendar, Google Sheets, Zoho CRM, HubSpot): `useAccountSignIn` opens
 *   the consent page in a popup and finishes the connection when it comes back.
 * - PASTE A KEY (WhatsApp providers, Razorpay, the client's own API): sealed on save and
 *   never shown again — the list carries a fingerprint only.
 *
 * Every service stands in ONE place: a connected one is a box with its accounts, and one that is
 * not yet is a box under "Connect more". Never both, or the owner reads the same fact twice and
 * matches them up themselves (REDESIGN-2).
 *
 * Only the owner connects or removes an account; an operator viewing the account is
 * refused by the server with the reason, which renders here as the error.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { KeyRound, Plus } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Why } from "@/components/why";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION, TEXT_ACTION_DANGER } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { FieldMessage, useFormValidation } from "@/components/formValidation";
import { PasswordInput } from "@/components/passwordInput";
import { WrapAddress } from "@/components/wrapAddress";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
} from "@/components/ui";
import {
  PROVIDER_LABELS,
  useConnectionsStatus,
  useCreateCredential,
  useCredentialUsage,
  useCredentials,
  useDeleteCredential,
  useReplaceCredential,
  useTestCredential,
  type CredentialTest,
  type IntegrationCredential,
  type OAuthKind,
} from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";
import { WHATSAPP_ANCHOR } from "@/lib/api/whatsapp";

import type { KeyKind } from "../agents/actions/params";
import { CALLER_MESSAGES, INTEGRATIONS_ON_CALLS, INTEGRATION_ACCOUNTS, INTEGRATION_KEYS } from "./anchors";
import { AccountLine, ProviderBox, ProviderGrid } from "./ProviderBox";
import { SectionBoundary } from "./SectionBoundary";
import { UsedBy, WhatStops } from "./UsedBy";
import { useAccountSignIn } from "./useAccountSignIn";
import { WhatsAppEntry, useWhatsAppState } from "./whatsapp/WhatsAppEntry";
import { WhatsAppSection } from "./whatsapp/WhatsAppSection";
import { CallerMessagesPanel } from "@/components/whatsapp/CallerMessages";
import { wordsFor } from "@/lib/plainWords";
import { useScrollToHash } from "@/lib/scrollToHash";

/** What we do in a CRM, behind "Why?": the line above it stays short. */
const CRM_WHY = [
  "We find callers by their number, with or without +91 or a 0 in front.",
  "We add a new record or update the one we find. We never delete anything.",
  "A save made after a call adds a note with the call's summary.",
];

/** `why` opens after `what`, one sentence per line. */
const SIGN_IN: { kind: OAuthKind; label: string; what: string; why?: string | string[] }[] = [
  {
    kind: "google_calendar",
    label: "Google Calendar",
    what: "Book callers into free times.",
    why: "We only read when you are free and add bookings. We never change or delete your events.",
  },
  {
    kind: "google_sheets",
    label: "Google Sheets",
    what: "Write calls and leads into your sheets.",
    why: "We open only the sheets you pick in Google's file picker, nothing else in your Drive.",
  },
  { kind: "zoho_crm", label: "Zoho CRM", what: "Find callers and save them as leads.", why: CRM_WHY },
  { kind: "hubspot", label: "HubSpot", what: "Find callers and save them as contacts.", why: CRM_WHY },
];
const SIGN_IN_KINDS: readonly string[] = SIGN_IN.map((s) => s.kind);
const WHATSAPP_KINDS: readonly string[] = ["aisensy", "interakt", "meta_cloud"];

/** `named` is an example of what an owner calls one of these. */
const KEY_KINDS: { kind: KeyKind; label: string; hint: string; named: string }[] = [
  { kind: "aisensy", label: "AiSensy API key", hint: "AiSensy → Manage → API key.", named: "Main WhatsApp number" },
  {
    kind: "meta_cloud",
    label: "WhatsApp Cloud API token",
    hint: "A permanent system user token from Meta Business Settings.",
    named: "Main WhatsApp number",
  },
  { kind: "interakt", label: "Interakt API key", hint: "Interakt → Settings → Developer Settings.", named: "Main WhatsApp number" },
  {
    kind: "razorpay",
    label: "Razorpay keys",
    hint: "Razorpay → Account & Settings → Websites & API keys.",
    named: "Payments account",
  },
  { kind: "custom_api", label: "Your own API key", hint: "Sent only to your own address.", named: "Our booking system" },
];

export function ConnectedAccounts({
  session,
  canWrite,
  canConnect = canWrite,
  onBroken,
  children,
}: {
  session: Session;
  canWrite: boolean;
  /** Connecting, replacing or removing an account is the owner's (`integrations.connect`):
   * a view-as operator may check one, never connect or disconnect it. */
  canConnect?: boolean;
  /** Told when an account here needs reconnecting, whose filled button is then the page's one. */
  onBroken?: (broken: boolean) => void;
  /** Stands between the accounts and WhatsApp, whose set-up is long: where results go. */
  children?: ReactNode;
}) {
  const { href } = useClientRealm();
  const creds = useCredentials(session);
  const status = useConnectionsStatus(session);
  // "Connect WhatsApp" on a campaign and in this list names the section below.
  useScrollToHash(!creds.isLoading && !status.isLoading);
  const { signIn, connect, complete, error: signInError, statusFor } = useAccountSignIn(session);
  const usage = useCredentialUsage(session);
  const remove = useDeleteCredential(session);
  // The dialog shows the refusal.
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  const probe = useTestCredential(session);
  const probeFeedback = useActionFeedback(probe, { errorDisplay: "inline" });
  const [tested, setTested] = useState<{ id: string; result: CredentialTest } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<IntegrationCredential | null>(null);
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState<string | null>(null);
  // The key just replaced: its form is gone, so its row says so and its button takes the focus.
  const [replaced, setReplaced] = useState<string | null>(null);
  useEffect(() => {
    if (replaced) document.getElementById(replaceId(replaced))?.focus();
  }, [replaced]);
  // The key just added: its form is gone, so its box says so and what to do next.
  const [added, setAdded] = useState<string | null>(null);
  // Its box comes with the next read of the list; the focus goes there once, not with every later read.
  const focusDue = useRef(false);
  useEffect(() => {
    const button = focusDue.current && added ? document.getElementById(testId(added)) : null;
    if (!button) return;
    focusDue.current = false;
    button.focus();
  }, [added, creds.data]);
  const [addKind, setAddKind] = useState<KeyKind>("aisensy");
  const keysRef = useRef<HTMLDivElement>(null);

  /** A signed-in account whose last test said the account itself refused us. */
  const needsReconnect = (c: IntegrationCredential) =>
    tested?.id === c.id &&
    tested.result.reconnect === true &&
    SIGN_IN_KINDS.includes(c.kind) &&
    !(complete.isSuccess && complete.variables?.replaces === c.id);

  const broken = creds.data !== undefined && creds.data.some(needsReconnect);
  useEffect(() => onBroken?.(broken), [broken, onBroken]);

  /**
   * One button for the state the account is in: Test while it is connected, Reconnect once a
   * test says it refused us (signing in again renews it in place, so its actions keep
   * working). Disconnect is always beside it.
   */
  const accountActions = (c: IntegrationCredential, more?: ReactNode) => (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:gap-x-4">
      {needsReconnect(c) ? (
        <ActionButton
          variant="primary-sm"
          status={statusFor(c.kind as OAuthKind, c.id)}
          disabled={!canConnect || (connect.isPending && connect.variables !== c.kind)}
          onClick={() => signIn(c.kind as OAuthKind, c.id)}
          aria-label={`Reconnect ${c.label}`}
          pendingLabel={complete.isPending ? "Finishing…" : "Opening sign-in…"}
          successLabel="Reconnected"
        >
          Reconnect
        </ActionButton>
      ) : (
        <ActionButton
          variant="secondary-sm"
          id={testId(c.id)}
          status={probe.variables === c.id ? probeFeedback.status : "idle"}
          disabled={!canWrite || (probe.isPending && probe.variables !== c.id)}
          onClick={() => probe.mutate(c.id, { onSuccess: (result) => setTested({ id: c.id, result }) })}
          aria-label={`Test ${c.label}`}
          pendingLabel="Testing…"
          successLabel="Tested"
        >
          Test
        </ActionButton>
      )}
      {canConnect ? (
        <button
          type="button"
          className={TEXT_ACTION_DANGER}
          onClick={() => setPendingDelete(c)}
          aria-label={`Disconnect ${c.label}`}
        >
          Disconnect
        </button>
      ) : null}
      {more}
    </span>
  );
  // A reconnect that went through answers the test that asked for it.
  const checkResult = (c: IntegrationCredential) =>
    probe.isError && probe.variables === c.id ? (
      <ProblemNotice error={probe.error} />
    ) : tested?.id === c.id && !(complete.isSuccess && complete.variables?.replaces === c.id) ? (
      <p className={`text-meta ${tested.result.ok ? "text-ink-muted" : "text-danger"}`} role="status">
        {tested.result.message}
      </p>
    ) : null;

  /** What the last sign-in for this service came to, in its own row. */
  const signInResult = (kind: OAuthKind) => {
    if (signInError) {
      const failed = connect.error ? connect.variables : complete.variables?.kind;
      return failed === kind ? <ProblemNotice error={signInError} /> : null;
    }
    if (!complete.isSuccess || complete.variables.kind !== kind) return null;
    return complete.variables.replaces ? (
      <NoticeBox tone="ok" role="status" title={`${complete.data.label} works again`}>
        Everything that uses it carries on as before.
      </NoticeBox>
    ) : (
      <NoticeBox
        tone="ok"
        role="status"
        title={`${complete.data.label} is connected`}
        action={
          <a href={`#${INTEGRATIONS_ON_CALLS}`} className={SECONDARY_BUTTON_SM}>
            Set it up
          </a>
        }
      >
        Next, choose what your agents do with it.
      </NoticeBox>
    );
  };

  // A WhatsApp connected through Meta is shown and disconnected in its own section;
  // deleting its key here would leave that section saying "Connected" with nothing to send with.
  const keys =
    creds.data?.filter(
      (c) => !SIGN_IN_KINDS.includes(c.kind) && c.non_secret?.connected_via !== "embedded_signup",
    ) ?? [];

  const whatsAppKeys = keys.filter((c) => WHATSAPP_KINDS.includes(c.kind));

  const keysPanel = (
    <div id={INTEGRATION_KEYS} ref={keysRef} className="scroll-mt-5">
      <Section
        title="Keys"
        description="Paste a key once. We never show it again."
        descriptionOnPhone
        action={
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={!canConnect}
            onClick={() => setAdding((v) => !v)}
            aria-expanded={adding}
          >
            <Plus aria-hidden className="h-3.5 w-3.5" />
            Add a key
          </button>
        }
      >
        {adding ? (
          <Panel className={keys.length > 0 ? "mb-4" : ""}>
            <div className="max-w-xl">
              <AddKey
                key={addKind}
                session={session}
                initialKind={addKind}
                onDone={(id) => {
                  setAdding(false);
                  setAdded(id ?? null);
                  focusDue.current = id !== undefined;
                }}
              />
            </div>
          </Panel>
        ) : null}
        {/* The same read as the accounts list, whose notice carries the retry: here the
            failure is named, never left as an empty card that reads like "no keys". */}
        {creds.isPending ? (
          <Skeleton rows={2} label="Loading your keys…" />
        ) : creds.isError ? (
          <p className="text-body text-ink-muted">Your keys did not load.</p>
        ) : null}
        {creds.data && keys.length === 0 && !adding ? (
          <p className="text-body text-ink-muted">No keys yet.</p>
        ) : null}
        {keys.length > 0 ? (
          <ProviderGrid roomy>
            {keys.map((c) => (
              <ProviderBox
                key={c.id}
                service={c.kind}
                icon={KeyRound}
                name={c.label}
                what={
                  <>
                    <p>
                      {wordsFor(PROVIDER_LABELS, c.kind)} · ····{c.last_four}
                    </p>
                    <UsedBy usage={usage.data} ids={[c.id]} />
                  </>
                }
                result={
                  <>
                    {checkResult(c)}
                    {replacing === c.id ? (
                      <ReplaceKey
                        session={session}
                        saved={c}
                        onDone={(done) => {
                          setReplacing(null);
                          if (done) setReplaced(c.id);
                        }}
                      />
                    ) : null}
                    {added === c.id && tested?.id !== c.id && replacing !== c.id ? (
                      <p role="status" className="text-meta text-ink-muted">
                        Saved. Press Test to check that it works.
                      </p>
                    ) : null}
                    {replaced === c.id && replacing !== c.id ? (
                      <p role="status" className="text-meta text-ink-muted">
                        Replaced. What uses it carries on.
                      </p>
                    ) : null}
                  </>
                }
                action={
                  <>
                    {accountActions(c)}
                    {canConnect && KEY_KINDS.some((k) => k.kind === c.kind) ? (
                      <button
                        type="button"
                        id={replaceId(c.id)}
                        className={TEXT_ACTION}
                        aria-expanded={replacing === c.id}
                        aria-label={`Replace ${c.label}`}
                        onClick={() => {
                          setReplaced(null);
                          setReplacing((open) => (open === c.id ? null : c.id));
                        }}
                      >
                        Replace
                      </button>
                    ) : null}
                  </>
                }
              />
            ))}
          </ProviderGrid>
        ) : null}
      </Section>
    </div>
  );

  const whatsApp = useWhatsAppState(session, whatsAppKeys);
  const services = SIGN_IN.map((s) => ({
    ...s,
    mine: creds.data?.filter((c) => c.kind === s.kind) ?? [],
    available: status.data?.[s.kind] === true,
  }));
  const connected = services.filter((s) => s.mine.length > 0);
  const others = services.filter((s) => s.mine.length === 0);

  /** The one press that starts a sign-in for a service, whichever way it looks. */
  const signInButton = (s: (typeof services)[number]) => ({
    status: statusFor(s.kind),
    disabled: !canConnect || !s.available || (connect.isPending && connect.variables !== s.kind),
    onClick: () => signIn(s.kind),
    pendingLabel: complete.isPending ? "Finishing…" : "Opening sign-in…",
    successLabel: "Connected",
  });
  // What we do in the account, behind "Why?" after the line it explains.
  const whatWeDo = (s: (typeof services)[number]) => (
    <>
      {s.what}{" "}
      {s.why && (s.available || s.mine.length > 0) ? (
        <Why inline about={s.label}>
          {(Array.isArray(s.why) ? s.why : [s.why]).map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </Why>
      ) : null}
    </>
  );

  const anyUnavailable = status.data !== undefined && creds.data !== undefined && others.some((s) => !s.available);

  return (
    <>
      <div id={INTEGRATION_ACCOUNTS} className="scroll-mt-5">
        <Section
          title="Accounts your agents use"
          description="Connect each one once. Then choose which agents may use it."
          descriptionOnPhone
        >
          {/* Both reads decide each row: without the status, every service would read "Not
              available yet" while it loads or after it failed, which is a false statement. */}
          {creds.isPending || status.isPending || whatsApp.loading ? (
            <Skeleton rows={4} />
          ) : creds.isError ? (
            <ProblemNotice what="Your accounts did not load." error={creds.error} onRetry={() => void creds.refetch()} />
          ) : status.isError ? (
            <ProblemNotice what="The services you can connect did not load." error={status.error} onRetry={() => void status.refetch()} />
          ) : (
            <div className="space-y-5">
              {connected.length > 0 || whatsApp.connected ? (
                <ProviderGrid roomy>
                  {connected.map((s) => {
                    // A second account is the rare case: a quiet button, after the accounts' own.
                    // With one account it stands on that account's line, not on a line of its own.
                    const another = (
                      <ActionButton variant="text" {...signInButton(s)}>
                        <Plus aria-hidden className="h-3.5 w-3.5" />
                        Connect another
                      </ActionButton>
                    );
                    const alone = s.mine.length === 1;
                    return (
                    <ProviderBox
                      key={s.kind}
                      service={s.kind}
                      name={s.label}
                      state={
                        s.mine.some(needsReconnect) ? (
                          <StatusPill wrap tone="warn">Needs reconnecting</StatusPill>
                        ) : (
                          <StatusPill tone="ok">Connected</StatusPill>
                        )
                      }
                      what={whatWeDo(s)}
                      result={signInResult(s.kind)}
                      action={alone ? undefined : another}
                    >
                      {s.mine.map((c) => (
                        <AccountLine key={c.id} actions={accountActions(c, alone ? another : undefined)} result={checkResult(c)}>
                          <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
                            <WrapAddress>{c.label}</WrapAddress>
                          </p>
                          <UsedBy usage={usage.data} ids={[c.id]} />
                        </AccountLine>
                      ))}
                    </ProviderBox>
                    );
                  })}
                  {whatsApp.connected ? <WhatsAppEntry whatsApp={whatsApp} usage={usage.data} /> : null}
                </ProviderGrid>
              ) : null}
              {others.length > 0 || !whatsApp.connected ? (
                <div className="space-y-3">
                  {connected.length > 0 || whatsApp.connected ? (
                    <h3 className="text-body font-semibold text-ink">Connect more</h3>
                  ) : null}
                  <ProviderGrid>
                    {others.map((s) => (
                      <ProviderBox
                        key={s.kind}
                        service={s.kind}
                        name={s.label}
                        state={s.available ? null : <StatusPill wrap>Not available yet</StatusPill>}
                        what={whatWeDo(s)}
                        result={signInResult(s.kind)}
                        // Nothing to press while it cannot be connected: no dead button.
                        action={
                          s.available ? (
                            <ActionButton variant="secondary-sm" {...signInButton(s)}>
                              Connect {s.label}
                            </ActionButton>
                          ) : null
                        }
                      />
                    ))}
                    {whatsApp.connected ? null : <WhatsAppEntry whatsApp={whatsApp} usage={usage.data} />}
                  </ProviderGrid>
                </div>
              ) : null}
            </div>
          )}
          {anyUnavailable ? (
            <p className="mt-3 text-meta text-ink-muted">
              Need one that is not available yet?{" "}
              <Link href={href(`/c/${session.orgSlug}/help`)} className="underline underline-offset-2">
                Ask us
              </Link>
              .
            </p>
          ) : null}
        </Section>
      </div>
      {keysPanel}

      {children}

      <div id={WHATSAPP_ANCHOR} className="scroll-mt-5">
        <SectionBoundary name="WhatsApp">
        <WhatsAppSection
          session={session}
          canWrite={canConnect}
          providerKeys={whatsAppKeys}
          onPasteKey={(kind) => {
            setAddKind(kind);
            setAdding(true);
            requestAnimationFrame(() => keysRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
          }}
        />
        </SectionBoundary>
      </div>
      <div id={CALLER_MESSAGES} className="scroll-mt-5">
        <SectionBoundary name="messages to your callers">
          <CallerMessagesPanel session={session} />
        </SectionBoundary>
      </div>

      {pendingDelete && (
        <ConfirmDialog
          title={`Disconnect “${pendingDelete.label}”?`}
          confirmLabel="Disconnect"
          pendingLabel="Disconnecting…"
          successLabel="Disconnected"
          status={removeFeedback.status}
          error={remove.error}
          onCancel={() => {
            remove.reset();
            setPendingDelete(null);
          }}
          onConfirm={() => remove.mutate(pendingDelete.id, { onSuccess: () => setPendingDelete(null) })}
        >
          <WhatStops usage={usage.data} id={pendingDelete.id} />
          {pendingDelete.kind === "zoho_crm" || pendingDelete.kind === "hubspot" ? (
            <p>We also end our access in {wordsFor(PROVIDER_LABELS, pendingDelete.kind)}.</p>
          ) : null}
          <p>Connect it again any time, then choose it where it was used.</p>
          {KEY_KINDS.some((k) => k.kind === pendingDelete.kind) ? (
            <p>Only changing the key? Use Replace, and nothing stops.</p>
          ) : null}
        </ConfirmDialog>
      )}
    </>
  );
}

const testId = (credentialId: string) => `test-account-${credentialId}`;

const replaceId = (credentialId: string) => `replace-key-${credentialId}`;

/** A new key in the old one's place, so nothing that uses it has to be set up again. */
function ReplaceKey({
  session,
  saved,
  onDone,
}: {
  session: Session;
  saved: IntegrationCredential;
  /** True once the new key is in; false on Cancel. */
  onDone: (done: boolean) => void;
}) {
  const replace = useReplaceCredential(session);
  const feedback = useActionFeedback(replace, { errorDisplay: "inline" });
  const [secret, setSecret] = useState("");
  const [keyId, setKeyId] = useState("");
  const valid = useFormValidation();
  const paired = saved.kind === "razorpay";

  return (
    <form
      className="mt-3 max-w-md space-y-3"
      noValidate
      onSubmit={valid.onSubmit(() =>
        replace.mutate(
          {
            id: saved.id,
            // A copied key often brings a space with it, which the service would refuse.
            secret: secret.trim(),
            expected_version: saved.version,
            key_id: paired ? keyId.trim() : null,
          },
          { onSuccess: () => onDone(true) },
        ),
      )}
    >
      {paired ? <KeyIdField valid={valid} value={keyId} onChange={setKeyId} /> : null}
      <KeySecretField
        valid={valid}
        label={paired ? "New Key Secret" : "New key"}
        value={secret}
        onChange={setSecret}
      />
      {replace.isError ? <ProblemNotice error={replace.error} /> : null}
      <div className="flex flex-wrap gap-2">
        <ActionButton type="submit" variant="primary-sm" status={feedback.status} successLabel="Replaced">
          Replace
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type Validation = ReturnType<typeof useFormValidation>;

function KeyIdField({
  valid,
  value,
  onChange,
}: {
  valid: Validation;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="block">
        <span className={FIELD_LABEL}>Key ID</span>
        <input
          {...valid.field("keyId", "Paste the Key ID.")}
          className={FIELD}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          required
        />
      </label>
      {valid.error("keyId")}
    </div>
  );
}

function KeySecretField({
  valid,
  label,
  value,
  onChange,
}: {
  valid: Validation;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const track = valid.track("secret", "Paste the key.");
  return (
    <div>
      <label htmlFor={id} className={`block ${FIELD_LABEL}`}>
        {label}
      </label>
      <PasswordInput
        inputRef={track.ref}
        onInput={track.onInput}
        id={id}
        reveals="key"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        aria-invalid={valid.message("secret") ? true : undefined}
        aria-describedby={valid.message("secret") ? `${id}-error` : undefined}
      />
      {valid.message("secret") ? (
        <FieldMessage id={`${id}-error`}>{valid.message("secret")}</FieldMessage>
      ) : null}
    </div>
  );
}

function AddKey({
  session,
  initialKind = "aisensy",
  onDone,
}: {
  session: Session;
  initialKind?: KeyKind;
  /** With the new key's id once it is in; without one on Cancel. */
  onDone: (id?: string) => void;
}) {
  const create = useCreateCredential(session);
  const createFeedback = useActionFeedback(create, { errorDisplay: "inline" });
  const [kind, setKind] = useState<KeyKind>(initialKind);
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [keyId, setKeyId] = useState("");
  const valid = useFormValidation();
  const chosen = KEY_KINDS.find((k) => k.kind === kind);

  return (
    <form
      className="max-w-md space-y-3"
      noValidate
      onSubmit={valid.onSubmit(() => {
        create.mutate(
          {
            kind,
            label,
            secret: secret.trim(),
            non_secret: kind === "razorpay" ? { key_id: keyId.trim() } : null,
          },
          { onSuccess: (made) => onDone(made.id) },
        );
      })}
    >
      <label className="block">
        <span className={FIELD_LABEL}>What is it?</span>
        <span className="mt-1 flex items-center gap-2">
          <ServiceLogo service={kind} className="h-5 w-5" />
          <select className={`${FIELD} mt-0`} value={kind} onChange={(e) => setKind(e.target.value as KeyKind)}>
            {KEY_KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
        </span>
      </label>
      {chosen ? <p className={FIELD_HINT}>{chosen.hint}</p> : null}
      <div>
        <label className="block">
          <span className={FIELD_LABEL}>Name it</span>
          <input
            {...valid.field("label", "Give it a name you will recognise.")}
            className={FIELD}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={chosen?.named}
            required
          />
        </label>
        {valid.error("label")}
      </div>
      {kind === "razorpay" ? <KeyIdField valid={valid} value={keyId} onChange={setKeyId} /> : null}
      <KeySecretField
        valid={valid}
        label={kind === "razorpay" ? "Key Secret" : "Key"}
        value={secret}
        onChange={setSecret}
      />
      {create.isError ? <ProblemNotice error={create.error} /> : null}
      <div className="flex flex-wrap gap-2">
        <ActionButton type="submit" variant="primary-sm" status={createFeedback.status} successLabel="Saved">
          Save
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
