"use client";

import { useState, type Ref } from "react";
import { PhoneCall, PhoneOff } from "lucide-react";

import { useLanded } from "@/app/admin/useLanded";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SavedTick } from "@/components/console/savedTick";
import { FIELD, FIELD_HINT, FIELD_LABEL, NoticeBox } from "@/components/ui";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { useFormValidation } from "@/components/formValidation";
import { useSetPlatformState, type PlatformState } from "@/lib/api/admin";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormFoot } from "./FormFoot";
import { Consequence, DangerZone, LockedReason } from "./opsLanguage";
import type { OpsAccess } from "./opsAccess";
import { useInlineForm } from "./useInlineForm";

/**
 * The big red switch, with its current position and its reason.
 *
 * The confirmation is the screen's existing pattern kept intact: a typed word plus a
 * reason, mirroring the `X-Confirm-Action` header the API demands (BACKEND-PATTERNS §7).
 * The reason is trimmed before it is measured, because the server strips it and refuses
 * anything under three characters — a form that enables its button on `"   "` teaches the
 * operator the API is flaky.
 *
 * ## Why `DangerZone` and not `Card`
 *
 * `opsLanguage.DangerZone` was written for exactly this lever — "the wrapper for a lever
 * that changes platform state for every customer at once" — and then nothing used it: it
 * was an exported component with no importer, while the one control it describes sat in
 * the same plain `Card` as the everyday settings around it. Adopting it beats deleting it
 * because the separation is the point (UX-DOCTRINE §4: a destructive control is never
 * dressed like an ordinary one, and GitHub's "Danger zone" is the convention every
 * operator already reads), and because the zone is a fact about the LEVER, not about its
 * current position — a resume is as platform-wide as a halt, which is why the rose
 * section stays put while the button inside it changes class.
 *
 * The heading level is unchanged by the swap: `Card`'s title is an `<h2>` and so is the
 * zone's, under the `<h1>` the admin shell prints (`admin/layout.tsx`).
 */
export function OutboundHaltPanel({
  state,
  known,
  access,
}: {
  state: PlatformState;
  /** False while a later read has failed: `state` is then from before, and is not said. */
  known: boolean;
  access: OpsAccess;
}) {
  const form = useInlineForm();
  const halted = state.outbound_halted;
  // What was done, from the form that did it: the state above is read again only after the tick shows.
  const [did, setDid] = useState("Halted");

  return (
    <DangerZone title="Outbound calling: every client at once">
      <div className="space-y-4">
        {known && (
          <NoticeBox
            tone={halted ? "stop" : "ok"}
            title={halted ? "Outbound calling is halted for every client" : "Outbound calling is running"}
          >
            {halted ? (
              <>
                <p>No outbound call is placed for any client. Inbound calls are unaffected.</p>
                {/* The one question whoever finds the platform halted asks first. */}
                <p>
                  <span className="font-semibold text-ink">Reason on the record:</span>{" "}
                  {state.halt_reason ?? "none was recorded with this halt."}
                </p>
              </>
            ) : (
              <p className="mt-1">Campaigns dial normally, each within its own compliance gate.</p>
            )}
          </NoticeBox>
        )}

        {form.open ? (
          <HaltForm
            halted={halted}
            form={form.form}
            onCancel={form.cancel}
            onSaved={(resumed) => {
              setDid(resumed ? "Resumed" : "Halted");
              form.saved();
            }}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton
              ref={form.opener}
              variant={halted ? "primary" : "danger"}
              title={access.reason ?? undefined}
              disabled={!access.allowed}
              onClick={form.show}
            >
              {halted ? <PhoneCall aria-hidden className="h-4 w-4" /> : <PhoneOff aria-hidden className="h-4 w-4" />}
              {actionOf(halted)}
            </ActionButton>
            <SavedTick at={form.savedAt} label={did} />
          </div>
        )}
        {!access.allowed && <LockedReason reason={access.reason} />}
      </div>
    </DangerZone>
  );
}

function actionOf(halted: boolean): string {
  return halted ? "Resume outbound calling" : "Halt all outbound calling";
}

function HaltForm({
  halted,
  form,
  onCancel,
  onSaved,
}: {
  halted: boolean;
  form: Ref<HTMLFormElement>;
  onCancel: () => void;
  onSaved: (resumed: boolean) => void;
}) {
  const setState = useSetPlatformState();
  const feedback = useActionFeedback(setState, { errorDisplay: "inline" });
  // The act this form was opened for: the state behind it turns the moment the server says yes.
  const [resuming] = useState(halted);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const valid = useFormValidation();
  useUnsavedGuard(reason.trim() !== "" || confirm !== "");
  const confirmWord = resuming ? "RESUME" : "HALT";
  useLanded(setState.error, halted !== resuming, () => onSaved(resuming));
  return (
    <form
      ref={form}
      className="space-y-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (setState.isPending) return;
        setState.mutate({ outboundHalted: !resuming, reason: reason.trim() }, { onSuccess: () => onSaved(resuming) });
      })}
    >
      <Consequence
        title={
          resuming
            ? "Resuming lets every client's outbound dialling start again"
            : "Halting stops every client's outbound dialling immediately"
        }
      >
        <p className="text-ink-muted">
          {resuming
            ? "Paused campaigns restart within a minute. Each campaign's compliance gate still applies."
            : "Running campaigns stop within a minute. Inbound calls are unaffected."}
        </p>
      </Consequence>
      <label className="block">
        <span className={FIELD_LABEL}>Reason</span>
        <input
          {...valid.field("reason", "Say why you are making this change.")}
          required
          minLength={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={resuming ? "The suspension was lifted" : "A spike in complaints"}
          className={FIELD}
        />
        {valid.error("reason")}
        <span className={FIELD_HINT}>Shown here, so others can tell whether it still holds.</span>
      </label>
      <TypedConfirmation match="exact" phrase={confirmWord} value={confirm} onChange={setConfirm} />
      <FormFoot
        problem={setState.error ? <WriteFailure error={setState.error} actionLabel={actionOf(resuming)} /> : null}
        note={confirm === confirmWord ? null : `Type ${confirmWord} to go on.`}
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          disabled={confirm !== confirmWord}
          variant={resuming ? "primary" : "danger"}
          status={feedback.status}
          pendingLabel="Sending…"
          successLabel={resuming ? "Resumed" : "Halted"}
        >
          {actionOf(resuming)}
        </ActionButton>
      </FormFoot>
    </form>
  );
}
