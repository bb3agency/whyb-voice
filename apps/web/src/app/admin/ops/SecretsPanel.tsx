"use client";

import { useEffect, useRef, useState } from "react";

import { StatusPill } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { FoldPanel, FoldPanels } from "@/components/console/foldPanel";
import { Panel } from "@/components/console/panel";
import { SavedTick } from "@/components/console/savedTick";
import { Section, TEXT_ACTION, TEXT_ACTION_DANGER } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";

import { useLanded } from "@/app/admin/useLanded";
import { WriteFailure } from "@/app/admin/writeFailure";
import { WithheldPanel, forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { TriangleAlert } from "lucide-react";

import {
  FIELD,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { Why } from "@/components/why";
import { CopyButton } from "@/components/interior/copy-button";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import { useFormValidation } from "@/components/formValidation";
import { Answer } from "@/app/admin/ops/Answer";
import { Facts } from "@/app/admin/ops/Facts";
import { FormFoot } from "@/app/admin/ops/FormFoot";
import { KeyField, LockedReason, MonoValue, TestOutcome } from "@/app/admin/ops/opsLanguage";
import type { InlineForm } from "@/app/admin/ops/RecordRow";
import { useInlineForm } from "@/app/admin/ops/useInlineForm";
import { groupCredentials } from "@/app/admin/ops/credentialGroups";
import { credentialAnchor } from "@/app/admin/ops/config/configSections";
import {
  useKekState,
  useRemoveSecret,
  useRewrapKeks,
  useSecrets,
  useSetSecret,
  useTestSecret,
  type KekState,
  type PlatformSecret,
  type RewrapResult,
} from "@/lib/api/opsSecrets";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/**
 * Credentials (§8 panel 3) and key management (§8 panel 4).
 *
 * ## What this screen can and cannot do, and why the asymmetry is the security model
 *
 * It can INSTALL a credential and it can TEST one. It can never READ one. §7: "There is
 * no read-back route and there will not be one" — a console that can display a
 * credential leaks every credential through one screenshot or one compromised session.
 * So every row here shows a key name, four characters, a version and a date, and the
 * form is write-only. That is not a UI limitation to work around; it is the property
 * that makes §10's accepted trade acceptable.
 *
 * §10 states the trade plainly and this screen is where it lands: today, stealing every
 * vendor credential requires VPS access; after this, one compromised admin session is
 * enough to REPLACE them. It cannot exfiltrate them, every write is audited into the
 * hash-chained ledger, and every write fires an alert.
 *
 * ## Test before set, and the three ways a test can fail to be a yes
 *
 * `POST /test` sends the candidate to the vendor and stores nothing, so a wrong key is
 * refused at the screen rather than at the next call. The outcomes are deliberately not
 * collapsed: `rejected` is the vendor saying no, `unreachable` is the vendor having a
 * bad day, and `no_probe` is this build having no way to ask. Only the first is a
 * reason to go and find a different key, and rendering the other two as failures would
 * send an operator to rotate a credential that was fine.
 *
 * A green result also states its own limits: it proves the credential authenticates for
 * one read, not that it has every scope this platform uses.
 *
 * ## A failed read shows no rows
 *
 * A credential list drawn from a failed read would show every key as "Not set", and somebody
 * would then install one over a working key.
 */

export function SecretsPanel({
  access,
}: {
  access: { allowed: boolean; reason: string | null };
}) {
  const query = useSecrets();

  // Before the failed read: a 403 is an answer, and asking again can only get it a second time.
  if (isForbidden(query.error)) {
    return (
      <Panel>
        <WithheldPanel
          title="Vendor credentials"
          reason={forbiddenReason(query.error) ?? "Your admin role cannot see the saved credentials."}
          subject="The key names this platform holds and the last four characters of each."
        />
      </Panel>
    );
  }

  const listed = query.data?.secrets;
  const heading = (
    <div className="flex min-w-0 flex-col gap-1">
      <Section
        title="Vendor credentials"
        description="The vendor keys this platform holds, shown only by their last four characters."
        info="You can save a key here and test it with the vendor, but this screen can never show you a stored key. If you need the value itself, get it from your vendor's dashboard: it is never kept anywhere you can read it back."
      />
      {listed && (
        <p className="text-meta tabular-nums text-ink-muted">
          {listed.filter(inForce).length} of {listed.length} set
        </p>
      )}
    </div>
  );
  // The list is read again every minute: one failed read says so above the rows and leaves them,
  // because one may be open with a pasted key that nobody can show again. With no list at all,
  // no rows: a made-up "Not set" gets a key installed over a working one.
  const problem = query.error && (
    <Panel>
      <ProblemNotice
        error={query.error}
        what={listed ? "The credentials did not refresh." : "The credentials did not load."}
        note={listed ? "The list below is from before." : "Do not save a key over one that may be working."}
        onRetry={() => query.refetch()}
      />
    </Panel>
  );
  if (!listed) {
    return (
      <>
        {heading}
        {problem || (
          <Panel>
            <Skeleton rows={3} label="Reading the credentials" />
          </Panel>
        )}
      </>
    );
  }
  return (
    <>
      {problem}
      <FoldPanels header={heading}>
        {groupCredentials(listed).map(({ title, held }) => (
          <FoldPanel
            key={title}
            title={title}
            aside={`${held.filter(inForce).length} of ${held.length} set`}
            hint={missing(held)}
            defaultOpen={listed.length <= SHORT_LIST}
          >
            <ul className="divide-y divide-line [&>li:first-child>div]:pt-0 [&>li:last-child>div]:pb-0">
              {held.map((secret) => (
                <li
                  key={secret.key}
                  id={credentialAnchor(secret.key)}
                  className="scroll-mt-4 data-[search-hit]:rounded-md"
                >
                  <SecretRow secret={secret} access={access} />
                </li>
              ))}
            </ul>
          </FoldPanel>
        ))}
      </FoldPanels>
    </>
  );
}

/** With this many credentials or fewer, every group opens. */
const SHORT_LIST = 8;
/** Missing keys named on a folded group before "and N more". */
const NAMED = 3;

/** A value saved here or on the server itself is the one in force. */
export function inForce(secret: PlatformSecret): boolean {
  return secret.installed || secret.shadowed_by_env;
}

function missing(held: readonly PlatformSecret[]): string | undefined {
  const names = held.filter((secret) => !inForce(secret)).map((secret) => credentialLabel(secret.key));
  if (names.length === 0) return undefined;
  const more = names.length - NAMED;
  return `Not set: ${names.slice(0, NAMED).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * A plain name for a credential. Its machine key is in the row's Details.
 *
 * It only reshapes the key's own words, and makes no claim about the vendor,
 * so a new credential the console has never seen still gets a readable title.
 */
function credentialLabel(key: string): string {
  return key
    .split("_")
    .map((word) => {
      if (word === "api") return "API";
      if (word === "url") return "URL";
      if (word === "id") return "ID";
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

export function SecretRow({
  secret: listed,
  access,
}: {
  secret: PlatformSecret;
  access: { allowed: boolean; reason: string | null };
}) {
  const inline = useInlineForm();
  // The server's own row for what was just stored or removed, until the list has it too: its
  // four characters are the proof that it holds the key the operator meant.
  const [written, setWritten] = useState<PlatformSecret | null>(null);
  const secret = written && written.version > listed.version ? written : listed;
  const [removing, setRemoving] = useState(false);
  const [removedAt, setRemovedAt] = useState(0);
  const name = credentialLabel(secret.key);
  const act = secret.installed ? "Replace" : "Save";

  return (
    <div className="py-3.5">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-4">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-body font-emphasis text-ink">
            {name}
            {/* The server's own value is the one in force, whether or not one is saved here. */}
            <StatusPill tone={inForce(secret) ? "ok" : "neutral"}>
              {secret.shadowed_by_env ? "Set on the server" : secret.installed ? "Set" : "Not set"}
            </StatusPill>
          </p>
          {secret.installed ? (
            <p className="text-meta text-ink-muted">
              Ends{" "}
              <MonoValue className="whitespace-nowrap font-semibold text-ink">…{secret.last_four}</MonoValue>,
              set {formatIST(secret.created_at)} by {secret.created_by ?? "unknown"}
            </p>
          ) : secret.version > 0 ? (
            <p className="text-meta text-ink-muted">
              Removed {formatIST(secret.created_at)} by {secret.created_by ?? "unknown"}
            </p>
          ) : null}
          {secret.shadowed_by_env && (
            // Without this a rotation here would do nothing, in silence.
            <p className="flex items-start gap-1.5 text-meta text-warn">
              <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>
                The key set on the server is the one in use, as <MonoValue>{secret.env_var}</MonoValue>.
                Change or remove it there.
              </span>
            </p>
          )}
          <Why label="Details">
            <Facts
              rows={[
                ["Code name", <MonoValue key="key" className="break-all">{secret.key}</MonoValue>],
                [
                  "Version",
                  secret.version > 0 ? `${secret.version} (${formatCount(secret.versions)} kept)` : "None yet",
                ],
              ]}
            />
          </Why>
        </div>
        {!inline.open && (
          <div className="flex shrink-0 items-center gap-4 sm:-my-1.5 sm:touch:-my-3">
            <SavedTick at={inline.savedAt} label="Saved" />
            <SavedTick at={removedAt} label="Removed" />
            <button
              ref={inline.opener}
              type="button"
              onClick={() => {
                setRemovedAt(0);
                inline.show();
              }}
              disabled={!access.allowed}
              title={access.reason ?? undefined}
              aria-label={`${act} ${name}`}
              className={TEXT_ACTION}
            >
              {act}
            </button>
            {/* No Remove on a key set on the server: its own value would stay in force. */}
            {secret.installed && !secret.shadowed_by_env && (
              <button
                type="button"
                onClick={() => setRemoving(true)}
                disabled={!access.allowed}
                title={access.reason ?? undefined}
                aria-label={`Remove ${name}`}
                className={TEXT_ACTION_DANGER}
              >
                Remove
              </button>
            )}
          </div>
        )}
      </div>

      {inline.open && (
        <SecretForm
          secret={secret}
          inline={inline}
          onStored={(row) => {
            setWritten(row);
            inline.saved();
          }}
        />
      )}

      {removing && (
        <RemoveSecretDialog
          secret={secret}
          onClose={() => setRemoving(false)}
          onRemoved={(row) => {
            setWritten(row);
            setRemovedAt(Date.now());
            setRemoving(false);
            // The Remove button went with the key; the dialog hands focus back a frame later.
            requestAnimationFrame(() => requestAnimationFrame(() => inline.opener.current?.focus()));
          }}
        />
      )}
    </div>
  );
}

/**
 * What stops working when a key is removed, in the operator's terms. Named for the keys
 * whose effect is known; every other key gets the general sentence rather than a guess.
 */
export function removalConsequence(key: string): string {
  switch (key) {
    case "gemini_api_key":
      return "Pip, calls our own model answers and anything else on Google stop using it until a new key is added.";
    case "openai_api_key":
      return "Anything using OpenAI models will stop using OpenAI until a new key is added.";
    default:
      return "Anything on this platform that uses this key stops using it until a new one is saved.";
  }
}

/**
 * Removing a key: the consequence first, then the same typed confirmation an install asks
 * for. Red appears only on the final button, inside the dialog.
 */
function RemoveSecretDialog({
  secret,
  onClose,
  onRemoved,
}: {
  secret: PlatformSecret;
  onClose: () => void;
  onRemoved: (row: PlatformSecret) => void;
}) {
  const remove = useRemoveSecret();
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  const [confirm, setConfirm] = useState("");
  const word = secret.key.toUpperCase();
  const ready = confirmationMatches(confirm, word, "exact");

  return (
    <ConfirmDialog
      title={`Remove the ${credentialLabel(secret.key)}?`}
      confirmLabel="Remove key"
      pendingLabel="Removing…"
      status={removeFeedback.status}
      successLabel="Removed"
      confirmDisabled={!ready}
      // A step-up refusal needs WriteFailure's re-confirm path, so the error is shown in
      // the body rather than through the dialog's generic notice.
      error={null}
      onCancel={onClose}
      onConfirm={() => {
        if (!ready || remove.isPending) return;
        remove.mutate({ key: secret.key }, { onSuccess: (row) => onRemoved(row) });
      }}
    >
      <p className="text-ink">{removalConsequence(secret.key)}</p>
      <p>
        The key ending <MonoValue>…{secret.last_four}</MonoValue> stops being used here. Revoke
        it in the vendor&apos;s dashboard too.
      </p>
      <TypedConfirmation
        match="exact"
        id={`secret-remove-${secret.key}`}
        phrase={word}
        value={confirm}
        onChange={setConfirm}
      />
      {remove.error && <WriteFailure error={remove.error} actionLabel="Remove" />}
    </ConfirmDialog>
  );
}

/** 256 random bits as hex: long enough for every shared secret we hold, and safe to paste. */
function newSharedSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The write-only credential form.
 *
 * ITS OWN COMPONENT, and that is a property rather than tidiness: the test and set
 * mutations live here, so closing the form unmounts them — which is what drops both the
 * verdict (it belonged to a candidate that no longer exists) and TanStack's reference to
 * the plaintext in `variables` (see `CREDENTIAL_MUTATION_GC_MS`). Held on the row, as
 * they were, a green "the vendor accepted this credential" survived Cancel and reappeared
 * above an empty box the next time the form was opened.
 */
function SecretForm({
  secret,
  inline,
  onStored,
}: {
  secret: PlatformSecret;
  inline: InlineForm;
  onStored: (row: PlatformSecret) => void;
}) {
  const [value, setValue] = useState("");
  // Nothing is replaced by a first key, so its reason is known and there is nothing to
  // confirm by typing: that is kept for a key calls are running on.
  const first = !secret.installed;
  const firstReason = first ? "First set-up" : "";
  const [reason, setReason] = useState(firstReason);
  const [made, setMade] = useState<string | null>(null);
  const copyMade = useRef<HTMLDivElement>(null);
  const ours = secret.ours_also_goes;
  const [confirm, setConfirm] = useState("");
  const test = useTestSecret();
  const save = useSetSecret();
  // Never toasted, not even once this form is gone: a failure toast carries a retry that would
  // hold the plaintext key in its closure.
  const testFeedback = useActionFeedback(test, { errorDisplay: "inline-only" });
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline-only" });
  useUnsavedGuard(value !== "" || reason !== firstReason || confirm !== "");
  // "Make one" leaves the page as it is pressed; the next step, copying it, takes its place.
  useEffect(() => {
    if (made !== null) copyMade.current?.querySelector("button")?.focus();
  }, [made]);

  // The key is shown by its last four characters only, so those and a newer version are the proof.
  // Trimmed, as the server stores it: a pasted key often ends in a space.
  const [openedAt] = useState(secret.version);
  useLanded(
    save.error,
    secret.installed && secret.version > openedAt && secret.last_four === save.variables?.value.trim().slice(-4),
    () => {
      setValue("");
      onStored(secret);
    },
  );

  const act = secret.installed ? "Replace" : "Save";
  const word = secret.key.toUpperCase();
  const valid = useFormValidation();
  const ready = first || confirmationMatches(confirm, word, "exact");
  // A tick only for a key the vendor is confirmed to have taken. Refused, out of reach and
  // "no check for this kind" are answers too, and the notice over the buttons gives them.
  const works = test.data?.outcome === "accepted" && test.data.verified;
  const answered = test.isSuccess && !works;

  return (
    <form
      ref={inline.form}
      className="mt-3 space-y-4 border-t border-line pt-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (!ready || save.isPending) return;
        save.mutate(
          { key: secret.key, value, reason: reason.trim() },
          {
            onSuccess: (row) => {
              // Cleared before the form goes rather than by it going: this is the one string
              // on the screen worth being explicit about.
              setValue("");
              setReason("");
              setConfirm("");
              onStored(row);
            },
          },
        );
      })}
    >
      <KeyField
        id={`secret-value-${secret.key}`}
        label={secret.installed ? "New key" : "Key"}
        required
        control={valid.track("value", ours ? "Paste the value, or make one." : "Paste the key from the vendor's dashboard.")}
        error={valid.message("value")}
        value={value}
        onChange={(next) => {
          setValue(next);
          setMade(null);
          // An answer is about the exact string that was sent, never the one typed after it.
          test.reset();
        }}
        placeholder={ours ? "Paste the value" : "Paste the key"}
        hint={
          ours
            ? "Only its last four characters are shown after it is saved."
            : "From the vendor's dashboard. Only its last four characters are shown after it is saved."
        }
      />

      {ours && made === null && (
        <button
          type="button"
          className={SECONDARY_BUTTON_SM}
          onClick={() => {
            const fresh = newSharedSecret();
            setValue(fresh);
            setMade(fresh);
            test.reset();
          }}
        >
          Make one
        </button>
      )}
      {ours && (
        <div ref={copyMade} className="space-y-2">
          {made !== null && <CopyButton variant="text" value={made} label="Copy new value" />}
          <p className="text-meta text-ink-muted">
            {made !== null && "Copy it before saving. "}
            {ours}
          </p>
        </div>
      )}

      <label className="block">
        <span className={FIELD_LABEL}>Why</span>
        <input
          {...valid.field("reason", "Say why this key is being saved.")}
          required
          minLength={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={FIELD}
        />
        {valid.error("reason")}
      </label>

      {!first && (
        <TypedConfirmation
          match="exact"
          id={`secret-confirm-${secret.key}`}
          phrase={word}
          value={confirm}
          onChange={setConfirm}
        />
      )}

      {/* A wrong key stored here is silent until a call drops, so the reader is told it was not
          tested. It does not stop the save: "we could not reach the vendor" and "there is no
          check for this one" are answers a key must be able to be stored past. */}
      <div className="space-y-1.5 text-meta text-ink-muted">
        {secret.testable && value.length > 0 && !test.data && !test.isPending && (
          <p className="flex items-start gap-1.5 text-warn">
            <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            Not tested yet. A wrong key shows up only when a call drops.
          </p>
        )}
        {!secret.testable && !ours && (
          <p>
            There is no automatic check for this vendor. The key is safe to store, and is first
            tried when the platform uses it.
          </p>
        )}
        <p>Saving sends a security alert.</p>
      </div>

      <FormFoot
        problem={
          save.error ? (
            <WriteFailure error={save.error} actionLabel={act} />
          ) : test.error ? (
            <ProblemNotice error={test.error} />
          ) : test.data ? (
            <TestOutcome
              outcome={test.data.outcome}
              detail={test.data.detail}
              verified={test.data.verified}
              lastFour={test.data.candidate_last_four}
            />
          ) : null
        }
        onCancel={inline.cancel}
      >
        {/* No typed word for the test: it stores nothing, and a confirmation on a check only
            teaches people to type past them. */}
        {!ours && (
          <ActionButton
            variant="secondary"
            disabled={value.length === 0 || save.isPending}
            status={answered ? "idle" : testFeedback.status}
            pendingLabel="Testing…"
            successLabel="It works"
            onClick={() => {
              save.reset();
              testFeedback.run({ key: secret.key, value });
            }}
          >
            Test with the vendor
          </ActionButton>
        )}
        <ActionButton
          type="submit"
          disabled={!ready}
          status={saveFeedback.status}
          pendingLabel="Saving…"
          successLabel="Saved"
        >
          {act}
        </ActionButton>
      </FormFoot>
    </form>
  );
}

/**
 * The word an operator types before the re-lock. It is NOT `REWRAP_CONFIRMATION`, the
 * `X-Confirm-Action` string the API checks (`rewrap_platform_keks`), so changing the word here
 * never changes the request.
 */
const REWRAP_WORD = "REWRAP";

/**
 * Both stores the master key protects, as one figure: the platform's own vendor keys and
 * clients' saved integration credentials. The retired key is safe to remove only when
 * BOTH are moved, so the panel never shows the first alone. The `??` defaults cover an
 * API that predates the tenant half; they read as "nothing there", which is what such an
 * API would have meant.
 */
function kekTotals(kek: KekState) {
  const tenantTotal = kek.tenant_credentials ?? 0;
  const tenantPending = kek.tenant_credentials_pending ?? 0;
  return {
    total: kek.versions + tenantTotal,
    current: kek.current + (tenantTotal - tenantPending),
    pending: kek.pending + tenantPending,
    complete: kek.tenant_credentials_complete ?? true,
  };
}

function rewrapTotals(result: RewrapResult) {
  const unreadable = [...result.unreadable, ...(result.tenant_credentials_unreadable ?? [])];
  return {
    examined: result.examined + (result.tenant_credentials_examined ?? 0),
    rewrapped: result.rewrapped + (result.tenant_credentials_rewrapped ?? 0),
    unreadable,
    complete: result.tenant_credentials_complete ?? true,
  };
}

/**
 * Key management (§8 panel 4): which master key is live, how many stored keys it locks, and the
 * re-lock.
 *
 * The number that matters is `pending`. While it is above zero, taking `PLATFORM_KEK_RETIRED` off
 * the server would make those keys unreadable for good, so the panel says that in words: what the
 * operator does next (clean up the server, or run the re-lock again) hangs on this one count.
 */
export function KeyManagementPanel({
  access,
}: {
  access: { allowed: boolean; reason: string | null };
}) {
  const query = useKekState();
  const rewrap = useRewrapKeks();
  const [asking, setAsking] = useState(false);
  const kek: KekState | null = query.error ? null : (query.data ?? null);
  const totals = kek ? kekTotals(kek) : null;
  const relocked = rewrap.data ? rewrapTotals(rewrap.data) : null;

  if (isForbidden(query.error)) {
    return (
      <Panel>
        <WithheldPanel
          title="Key management"
          reason={forbiddenReason(query.error) ?? "Your admin role cannot see key-management state."}
          subject="Which master key is active and how many stored keys are still locked with an older one."
        />
      </Panel>
    );
  }

  return (
    <Section
      panel
      title="Key management"
      description="Which master key locks the stored keys, and how many still use an older one."
      info={
        <p>
          Each stored key is encrypted with its own key, and those keys are locked by this
          platform&apos;s master key, the one key that locks all the others. The master key
          lives on the server (as <MonoValue>PLATFORM_KEK</MonoValue>), never in the
          database. Re-locking updates every stored key to the current master key; your
          vendor keys are never unlocked or read to do it.
        </p>
      }
    >
      <div className="space-y-4">

        {/* Never only a gap where the count was: the count decides whether removing
            PLATFORM_KEK_RETIRED destroys data. */}
        {query.error && (
          <ProblemNotice
            error={query.error}
            what="The key management did not load."
            note="The count is unknown, so do not remove PLATFORM_KEK_RETIRED yet. The re-lock below still works."
            onRetry={() => query.refetch()}
          />
        )}
        {query.isLoading && <Skeleton rows={2} label="Reading the key-management state" />}

        {kek && totals && (
          <>
            <SettingRows className="border-y border-line">
              {/* A key ID (a short code identifying the key without revealing it), NOT a
                  counter (D-96). Shown as an ID, because "#1633907231" invites an operator
                  to read it as a version number and conclude a rotation went badly wrong. */}
              <SettingRow label="Active master key ID" value={<MonoValue className="[overflow-wrap:anywhere]">{kek.active_kek_id}</MonoValue>} />
              <SettingRow
                label="Locked with it"
                value={`${formatCount(totals.current)} of ${formatCount(totals.total)}`}
              />
              <SettingRow label="Previous master key set" value={kek.has_retired_kek ? "Yes" : "No"} />
            </SettingRows>

            {!totals.complete ? (
              <NoticeBox
                tone="warn"
                title="We could not count every client's saved keys in time"
              >
                <p className="mt-1">
                  At least {formatCount(totals.pending)} stored keys still use a previous
                  master key.{" "}
                  <span className="font-semibold">
                    Do not remove the previous master key (
                    <MonoValue>PLATFORM_KEK_RETIRED</MonoValue>) from the server yet.
                  </span>{" "}
                  Run the re-lock below until every client is counted.
                </p>
              </NoticeBox>
            ) : totals.pending > 0 ? (
              <NoticeBox
                tone="warn"
                title={`${formatCountOf(totals.pending, "stored key")} ${totals.pending === 1 ? "is" : "are"} still locked with a previous master key`}
              >
                <p className="mt-1">
                  <span className="font-semibold">
                    Do not remove the previous master key (
                    <MonoValue>PLATFORM_KEK_RETIRED</MonoValue>) from the server yet.
                  </span>{" "}
                  Removing it makes these keys unreadable. Run the re-lock below first.
                </p>
              </NoticeBox>
            ) : (
              <NoticeBox
                tone="ok"
                title="Every stored key is locked with the current master key"
              >
                <p className="mt-1">
                  The previous master key (<MonoValue>PLATFORM_KEK_RETIRED</MonoValue>) can be
                  removed at the next deploy. After that, people who have not signed in since
                  the change will have to choose a new password.
                </p>
              </NoticeBox>
            )}
          </>
        )}

        <div className="space-y-3">
          <ActionButton
            variant="secondary"
            title={access.reason ?? undefined}
            disabled={!access.allowed}
            onClick={() => {
              rewrap.reset();
              setAsking(true);
            }}
          >
            Re-lock every key
          </ActionButton>
          {!access.allowed && <LockedReason reason={access.reason} />}
          {rewrap.data && relocked && !asking && (
            <Answer at={rewrap.data}>
              <NoticeBox
                tone={relocked.unreadable.length > 0 ? "stop" : "ok"}
                title={`${formatCount(relocked.rewrapped)} of ${formatCount(relocked.examined)} stored keys re-locked`}
              >
                {relocked.unreadable.length > 0 ? (
                  <>
                    <p className="mt-1 font-semibold">
                      {formatCount(relocked.unreadable.length)} could NOT be unlocked by any
                      master key the server has.
                    </p>
                    <p className="mt-1">
                      Find the master key they were locked with and set it as{" "}
                      <MonoValue>PLATFORM_KEK_RETIRED</MonoValue> before anything else, or they
                      are lost.
                    </p>
                    <ul className="mt-2 space-y-0.5 text-meta break-words">
                      {relocked.unreadable.map((entry) => (
                        <li key={entry}>
                          <MonoValue>{entry}</MonoValue>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="mt-1">
                    Every stored key the server can unlock is now locked with the master key
                    whose ID is <MonoValue>{rewrap.data.active_kek_id}</MonoValue>. No vendor key
                    was unlocked to do it.
                  </p>
                )}
                {!relocked.complete && (
                  <p className="mt-1 font-semibold">Not finished. Run it again until this line goes.</p>
                )}
              </NoticeBox>
            </Answer>
          )}
        </div>
        {asking && <RelockDialog rewrap={rewrap} onClose={() => setAsking(false)} />}
      </div>
    </Section>
  );
}

function RelockDialog({ rewrap, onClose }: { rewrap: ReturnType<typeof useRewrapKeks>; onClose: () => void }) {
  const feedback = useActionFeedback(rewrap, { errorDisplay: "inline" });
  const [confirm, setConfirm] = useState("");
  // A ref, because neither the disabled button nor `isPending` closes the gap between two fast
  // presses: both run against the render that armed the first one.
  const firing = useRef(false);
  const ready = confirmationMatches(confirm, REWRAP_WORD, "exact");
  return (
    <ConfirmDialog
      title="Re-lock every stored key?"
      confirmLabel="Re-lock every key"
      pendingLabel="Re-locking…"
      tone="primary"
      status={feedback.status}
      successLabel="Done"
      confirmDisabled={!ready}
      // WriteFailure in the body instead: a step-up refusal needs its own way to confirm again.
      error={null}
      onCancel={onClose}
      onConfirm={() => {
        if (firing.current || !ready || rewrap.isPending) return;
        firing.current = true;
        rewrap.mutate(undefined, {
          onSuccess: onClose,
          // On a failure too: a re-lock that failed must be able to run again.
          onSettled: () => {
            firing.current = false;
          },
        });
      }}
    >
      <p>
        Every stored key, older versions included, is locked again with the current master key. No
        vendor key is unlocked or read to do it.
      </p>
      <TypedConfirmation
        match="exact"
        phrase={REWRAP_WORD}
        value={confirm}
        onChange={setConfirm}
        disabled={rewrap.isPending}
      />
      {rewrap.error && <WriteFailure error={rewrap.error} actionLabel="Re-lock every key" />}
    </ConfirmDialog>
  );
}
