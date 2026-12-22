"use client";

import { useState } from "react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { FIELD, NoticeBox, RestrictionNote, formatIST } from "@/components/ui";
import { FormEnd, WriteReceipt } from "@/components/admin/writeEnd";
import { WriteFailure } from "@/app/admin/writeFailure";
import { useAdminAccess } from "@/app/admin/access";
import { trialStatusLabel, useEndTrial, type TrialOutcome } from "@/lib/api/trials";

import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { Field, describedBy } from "./fields";

/**
 * ENDING a trial — converted (they bought) or stopped (we ended it).
 *
 * Its own file rather than a section of `TrialPanel.tsx`, by subject (UX-DOCTRINE §6):
 * this act and its opposite carry deliberately different ceremony, and splitting them by
 * subject is what keeps that difference legible rather than buried in one long component.
 */

interface EndDraft {
  outcome: TrialOutcome | "";
  reason: string;
}

const NO_END: EndDraft = { outcome: "", reason: "" };

/**
 * End the open trial.
 *
 * A step-up bound to the outcome (D-731), sent by `useEndTrial`. What the panel insists on
 * is naming which ending it is, because the two decide whether this client's leads, calls
 * and transcripts survive. "Converted" makes the account paid with no payment recorded,
 * so it is a super admin's choice (`billing:comp`, D-890); an operator may only stop one.
 */
export function EndTrialForm({
  clientName,
  end,
  status,
  write,
  onClose,
}: {
  clientName: string;
  end: ReturnType<typeof useEndTrial>;
  /** The write's state, from the feedback made beside the mutation in `TrialPanel`. */
  status: FeedbackStatus;
  write: ReturnType<typeof useAdminAccess>;
  onClose?: () => void;
}) {
  const comp = useAdminAccess("billing:comp", "mark a trial converted");
  const [draft, setDraft] = useState<EndDraft>(NO_END);
  useUnsavedGuard(draft !== NO_END);
  const set = (key: keyof EndDraft, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }) as EndDraft);
    resetIfSettled(end);
  };
  const reason = draft.reason.trim();
  const ready = write.allowed && draft.outcome !== "" && reason.length >= 3;

  if (end.data) {
    return (
      <WriteReceipt onClose={onClose}>
        <NoticeBox tone="ok" title={`Trial ended: ${trialStatusLabel(end.data.status)}`}>
          {end.data.erase_after
            ? `They did not convert, so their data becomes erasable on ${formatIST(end.data.erase_after, { year: true })}.`
            : end.data.status === "converted"
              ? "They bought, so their leads, calls and transcripts are kept."
              : "They have paid before, so their leads, calls and transcripts are kept."}
        </NoticeBox>
      </WriteReceipt>
    );
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.outcome === "") return;
        end.mutate({ outcome: draft.outcome, reason }, { onSuccess: () => setDraft(NO_END) });
      }}
    >
      <Field
        label="How it ended"
        id="trial-outcome"
        hint="“Expired” is set by the clock, not here."
        why="A trial we stopped is a different fact from one that ran its course."
        error={null}
      >
        <select
          id="trial-outcome"
          value={draft.outcome}
          disabled={!write.allowed}
          onChange={(event) => set("outcome", event.target.value)}
          aria-describedby={describedBy("trial-outcome", false)}
          className={FIELD}
        >
          <option value="">Choose how this trial ended…</option>
          <option value="converted" disabled={!comp.allowed}>
            {comp.allowed ? "They bought — converted" : "Converted — super admins only"}
          </option>
          <option value="stopped">We ended it — stopped</option>
        </select>
      </Field>

      <Field
        label="Why this trial is ending (required)"
        id="trial-end-reason"
        hint="Stored on the trial."
        error={
          draft.reason.trim() !== "" && reason.length < 3
            ? "Say why in at least a few words."
            : null
        }
      >
        <input
          id="trial-end-reason"
          value={draft.reason}
          disabled={!write.allowed}
          onChange={(event) => set("reason", event.target.value)}
          maxLength={500}
          aria-describedby={describedBy(
            "trial-end-reason",
            draft.reason.trim() !== "" && reason.length < 3,
          )}
          aria-invalid={draft.reason.trim() !== "" && reason.length < 3}
          className={FIELD}
        />
      </Field>

      <NoticeBox
        tone="stop"
        title={`This ends ${clientName}'s trial now and starts a fresh counting period`}
      >
          <p>
            Usage restarts from zero. Nothing is deleted. With an empty wallet, outgoing calls
            and answering stop from the next call, so record any payment first.
          </p>
          <p className="mt-1">
            <span className="font-semibold">Converted</span> keeps this client&apos;s
            leads, calls and transcripts for good.{" "}
            <span className="font-semibold">Stopped</span> erases their data after the agreed
            grace period, unless they have paid before.
          </p>
      </NoticeBox>

      <FormEnd
        error={end.error}
        failure={<WriteFailure error={end.error} actionLabel="End this trial" />}
      >
        <ActionButton
          type="submit"
          title={write.reason ?? undefined}
          status={status}
          pendingLabel="Ending…"
          successLabel="Ended"
          disabled={!ready}
          waitingFor={
            !write.allowed
              ? null
              : draft.outcome === ""
                ? "Choose how it ended."
                : reason.length < 3
                  ? "Say why."
                  : null
          }
        >
          End this trial
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </FormEnd>
    </form>
  );
}
