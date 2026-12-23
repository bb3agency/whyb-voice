"use client";

import { useEffect, useRef, useState } from "react";
import { ListPlus, Lock, TriangleAlert, Undo2 } from "lucide-react";

import type { useAdminAccess } from "@/app/admin/access";
import { MonoValue, dncSourceCopy } from "@/app/admin/ops/opsLanguage";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { useFormValidation } from "@/components/formValidation";
import { WriteReceipt } from "@/components/admin/writeEnd";
import { InfoTip } from "@/components/console/infoTip";
import { Metric } from "@/components/console/metric";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  formatCount,
  formatCountOf,
  formatPhone,
} from "@/components/ui";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import { Why } from "@/components/why";
import { MAX_NUMBERS_PER_ADD, parsePastedNumbers } from "@/lib/api/dnc";
import type {
  GlobalDncEntry,
  GlobalDncSource,
  useReleaseGlobally,
  useSuppressGlobally,
} from "@/lib/api/opsDnc";
import { Term } from "@/lib/glossary";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { DRAWER_FIELDS, DRAWER_FORM, FormFoot } from "../FormFoot";

type Access = ReturnType<typeof useAdminAccess>;

/** The order the two sources are offered in; their words live in `dncSourceCopy`. */
const SOURCE_VALUES: GlobalDncSource[] = ["regulator", "platform_block"];

/**
 * Suppress numbers for every client — the additive direction.
 *
 * A typed word plus a reason, mirroring the `X-Confirm-Action` header the API demands
 * (BACKEND-PATTERNS §7). The reason is trimmed before it is sent because the server strips
 * it and refuses anything under three characters. The API answers with three counts and
 * never echoes the numbers: an operator who pasted the wrong column needs a figure that
 * disagrees with theirs, not their own text handed back.
 */
export function SuppressForm({
  access,
  mutation,
  status,
  onDirty,
  onClose,
}: {
  access: Access;
  mutation: ReturnType<typeof useSuppressGlobally>;
  /** The suppression's state from the screen's `useActionFeedback`. */
  status: FeedbackStatus;
  /** Whether closing now would throw typed words away. */
  onDirty: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const [paste, setPaste] = useState("");
  const [source, setSource] = useState<GlobalDncSource>("regulator");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");

  // One parser and one ceiling with the client realm, so a paste from a regulator's email
  // behaves identically on both surfaces.
  const parsed = parsePastedNumbers(paste);
  const tooMany = parsed.length > MAX_NUMBERS_PER_ADD;
  const valid = useFormValidation();
  // The reason's rule lives on the control, so an empty reason SAYS so on submit. These are
  // the gates that are not answers on a control.
  const ready = parsed.length > 0 && !tooMany && confirmationMatches(confirm, "SUPPRESS", "exact");
  const dirty = paste.trim() !== "" || reason.trim() !== "";
  useUnsavedGuard(dirty);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const numbers = useRef<HTMLTextAreaElement>(null);

  // Counts, and only counts: the API never echoes the numbers back. They take the form's
  // place, so the answer is where the person was looking.
  if (mutation.data) {
    return (
      <WriteReceipt
        // The receipt takes focus, so its name is what a screen reader says: the three figures.
        label={`${formatCount(mutation.data.added)} suppressed, ${formatCount(mutation.data.already_suppressed)} already suppressed, ${formatCount(mutation.data.malformed)} not a usable number`}
        againLabel="Suppress more numbers"
        onAgain={() => {
          mutation.reset();
          requestAnimationFrame(() => numbers.current?.focus());
        }}
        onClose={onClose}
      >
        <div className="grid grid-cols-3 items-end gap-3">
          <Metric label="Suppressed" value={formatCount(mutation.data.added)} />
          <Metric label="Already suppressed" value={formatCount(mutation.data.already_suppressed)} />
          <Metric
            label="Not a usable number"
            value={formatCount(mutation.data.malformed)}
            tone={mutation.data.malformed > 0 ? "warn" : "default"}
          />
        </div>
        <p className="text-meta text-ink-muted">
          Totals, not which number went where: a list of who must not be called is itself
          personal data.
        </p>
      </WriteReceipt>
    );
  }

  return (
      <form
        className={DRAWER_FORM}
        noValidate
        onSubmit={valid.onSubmit(() => {
          mutation.mutate(
            { numbers: parsed, source, reason: reason.trim() },
            {
              onSuccess: () => {
                setPaste("");
                setReason("");
                setConfirm("");
              },
            },
          );
        })}
      >
        <div className={DRAWER_FIELDS}>
        {/* What the button does, above the button: blast radius first, then what is NOT
            affected — an operator who reads only the first line has read the part that
            matters. */}
        <div className="flex gap-3 border-l-2 border-danger py-1 pl-4 text-body">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          <div className="min-w-0">
            <p className="font-semibold text-ink">
              Every client stops dialling these numbers, from the next dispatch decision
            </p>
            <p className="mt-1 text-ink-muted">
              No client can take one off. Inbound calls are unaffected.
            </p>
            <Why label="What this list is" className="mt-1">
              <p>
                It stands above every client&apos;s own do-not-call list, and its numbers show there as
                ones they cannot lift.
              </p>
              <p>
                It is <span className="font-semibold">not</span> the national customer preference register (
                <Term id="dnd" />
                ): that is scrubbed for each campaign on its own.
              </p>
            </Why>
          </div>
        </div>

        <div>
          <label className="block">
            <span className={FIELD_LABEL}>Numbers</span>
            <textarea
              ref={numbers}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              rows={4}
              spellCheck={false}
              disabled={!access.allowed}
              placeholder={"9876543210\n+919876543211"}
              className={`${FIELD} w-full font-mono`}
            />
          </label>
          <p className={`${FIELD_HINT} flex items-center gap-1`}>
            One per line or comma-separated: ten digits, or the full +91 form.
            <InfoTip label="Numbers we cannot read">
              Anything we can&apos;t read is counted as not a usable number, rather than
              suppressed on a guess.
            </InfoTip>
          </p>
        </div>

        {/* Stopped here rather than at the API's 422: the ceiling is the server's, and an
            operator who pasted a whole register should be told before they wait. */}
        {tooMany && (
          <p className="text-body text-warn">
            That is {formatCount(parsed.length)} numbers. Add up to{" "}
            {formatCount(MAX_NUMBERS_PER_ADD)} at a time.
          </p>
        )}

        <label className="block">
          <span className={FIELD_LABEL}>Why this platform refuses these numbers</span>
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as GlobalDncSource)}
            disabled={!access.allowed}
            className={FIELD}
          >
            {SOURCE_VALUES.map((value) => (
              <option key={value} value={value}>
                {dncSourceCopy(value).label}
              </option>
            ))}
          </select>
          <span className={FIELD_HINT}>{dncSourceCopy(source).help}</span>
        </label>

        <div>
          <label className="block">
            <span className={FIELD_LABEL}>Reason</span>
            <input
              {...valid.field("reason", "Say why the platform refuses these numbers.")}
              required
              minLength={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={!access.allowed}
              placeholder="e.g. 'TRAI escalation TR-4471 named this number'"
              className={FIELD}
            />
          </label>
          {valid.error("reason")}
          <p className={`${FIELD_HINT} flex items-center gap-1`}>
            Kept with the numbers.
            <InfoTip label="The reason">
              It is the record of who refused these numbers for the whole platform, and on
              whose instruction: the answer someone will need a year from now.
            </InfoTip>
          </p>
        </div>

        <TypedConfirmation
          match="exact"
          id="global-dnc-suppress-confirm"
          phrase="SUPPRESS"
          value={confirm}
          onChange={setConfirm}
          hint="This confirms you mean the platform-wide list, not one client's."
        />

        {/* A dead control with no explanation cannot be told apart from a broken page. */}
        {!access.allowed && access.reason && (
          <p className="flex items-start gap-2 text-meta text-ink-muted">
            <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {access.reason}
          </p>
        )}

        </div>
        <FormFoot
          problem={mutation.error != null && <WriteFailure error={mutation.error} actionLabel="Suppress" />}
          note={
            !access.allowed || tooMany
              ? null
              : parsed.length === 0
                ? "Add at least one number."
                : ready
                  ? null
                  : "Type SUPPRESS to go on."
          }
          onCancel={onClose}
        >
          <ActionButton
            type="submit"
            status={status}
            title={access.reason ?? undefined}
            disabled={!access.allowed || !ready}
            pendingLabel="Sending…"
            successLabel="Suppressed"
          >
            <ListPlus aria-hidden className="h-4 w-4 max-sm:hidden" />
            <span>
              Suppress {parsed.length === 0 ? "numbers" : formatCountOf(parsed.length, "number")}
              {/* The drawer's title says "for every client"; a phone's half-width button has no room to. */}
              <span className="max-sm:hidden"> platform-wide</span>
            </span>
          </ActionButton>
        </FormFoot>
      </form>
  );
}

/**
 * The confirmation that stands between one suppression and its release.
 *
 * Mounted per entry (the caller keys it by id), so the typed word belongs to one number
 * and cannot be carried to another: a list of forty rows with forty live Release buttons
 * is a mis-click away from calling a complainant. Releasing re-permits dialling somebody
 * who asked not to be dialled, for every client, at the next dispatch tick.
 */
export function ReleaseConfirm({
  entry,
  mutation,
  status,
  onCancel,
  onReleased,
}: {
  entry: GlobalDncEntry;
  mutation: ReturnType<typeof useReleaseGlobally>;
  /** The release's state from the screen's `useActionFeedback`. */
  status: FeedbackStatus;
  onCancel: () => void;
  /** Only after the server has lifted it: the page then says the number was released. */
  onReleased: () => void;
}) {
  const [confirm, setConfirm] = useState("");
  const number = formatPhone(entry.phone_e164);

  return (
    <form
      className={DRAWER_FORM}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (confirmationMatches(confirm, "RELEASE", "exact")) mutation.mutate(entry.id, { onSuccess: () => onReleased() });
      }}
    >
      <div className={DRAWER_FIELDS}>
      <div className="flex gap-3 border-l-2 border-danger py-1 pl-4 text-body">
        <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
        <div className="min-w-0">
          <p className="font-semibold text-ink">
            Releasing <MonoValue>{number}</MonoValue> lets every client dial it again
          </p>
          <p className="mt-1 text-ink-muted">
            From the next dispatch decision, any campaign holding this number may call it
            again. Lift it only if the instruction to refuse it has been withdrawn. A client&apos;s
            own do-not-call entry for the same number still applies.
          </p>
          <p className="mt-1 text-ink-muted">
            Reason on file:{" "}
            {entry.source ? dncSourceCopy(entry.source).label : "no source was recorded"}.
          </p>
          <p className="mt-1 text-meta text-ink-muted">
            The only way back is to add the number again.
          </p>
        </div>
      </div>

      <TypedConfirmation
        match="exact"
        id={`global-dnc-release-confirm-${entry.id}`}
        phrase="RELEASE"
        value={confirm}
        onChange={setConfirm}
        hint={
          <>
            This lifts the suppression on <MonoValue>{number}</MonoValue>.
          </>
        }
      />

      </div>
      <FormFoot
        problem={mutation.error != null && <WriteFailure error={mutation.error} actionLabel="Release" />}
        note={confirmationMatches(confirm, "RELEASE", "exact") ? null : "Type RELEASE to go on."}
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          variant="danger"
          status={status}
          disabled={!confirmationMatches(confirm, "RELEASE", "exact")}
          pendingLabel="Releasing…"
        >
          <Undo2 aria-hidden className="h-4 w-4 max-sm:hidden" />
          {/* The drawer's title names the number; a phone's half-width button has no room to. */}
          <span>
            Release{" "}
            <span className="max-sm:hidden">
              <MonoValue>{number}</MonoValue>
            </span>
          </span>
        </ActionButton>
      </FormFoot>
    </form>
  );
}
