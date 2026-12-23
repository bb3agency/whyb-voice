"use client";

import { useState } from "react";

import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD, FIELD_HINT, FIELD_LABEL } from "@/components/ui";
import { reviewStamp, usePublishSpokenStyle, type LanguageStyle } from "@/lib/api/spokenStyle";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { Why } from "@/components/why";

import { FormFoot } from "../FormFoot";

/**
 * Publishes a language: everything decided so far, whether or not anything is left to check. It
 * is the one step here that reaches callers, so it sends the server's own confirmation.
 */
export function PublishForm({
  view,
  onPublished,
  goOn,
  onBack,
}: {
  view: LanguageStyle;
  onPublished: () => void;
  /** The way back to the review, in words, while something is left to check. */
  goOn: string | null;
  onBack: () => void;
}) {
  const publish = usePublishSpokenStyle(view.language);
  const feedback = useActionFeedback(publish, { errorDisplay: "inline", successToast: "Published" });
  // Whoever published last time, so the same person does not type it again.
  const [reviewer, setReviewer] = useState(view.reviewed_by ?? "");
  const [note, setNote] = useState("");
  const named = reviewer.trim().length >= 2;
  useUnsavedGuard(!publish.isSuccess && (reviewer !== (view.reviewed_by ?? "") || note !== ""));
  return (
    <form
      className="max-w-md space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!named) return;
        publish.mutate(
          { reviewerName: reviewer.trim(), note, confirmation: view.publish_confirmation },
          { onSuccess: onPublished },
        );
      }}
    >
      <label className="block" htmlFor="style-reviewer">
        <span className={FIELD_LABEL}>Checked by</span>
        <input
          id="style-reviewer"
          required
          maxLength={80}
          autoComplete="name"
          value={reviewer}
          onChange={(e) => setReviewer(e.target.value)}
          className={FIELD}
        />
        <span className={FIELD_HINT}>The {view.name} speaker who read the words.</span>
      </label>
      <label className="block" htmlFor="style-note">
        <span className={FIELD_LABEL}>Note (optional)</span>
        <input
          id="style-note"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={FIELD}
        />
      </label>
      <FormFoot
        problem={publish.error != null && <WriteFailure error={publish.error} actionLabel="Publish" />}
        note={named ? null : "Write who checked the words."}
        onCancel={goOn === null ? undefined : onBack}
        cancelLabel={goOn ?? undefined}
      >
        <ActionButton
          type="submit"
          status={feedback.status}
          disabled={view.unpublished_changes === 0 || !named}
          pendingLabel="Publishing…"
          successLabel="Published"
        >
          Publish to live agents
        </ActionButton>
      </FormFoot>
    </form>
  );
}

/** Who published this language before, and when. */
export function PublishedBefore({ view }: { view: LanguageStyle }) {
  if (view.history.length === 0) return null;
  return (
    <Why label={`Published before (${view.history.length})`}>
      <ul className="space-y-1">
        {view.history.map((item) => (
          <li key={item.published_at}>
            {reviewStamp({ reviewed_by: item.reviewer_name, reviewed_on: item.reviewed_on })}
            {item.note ? `: “${item.note}”` : ""}
          </li>
        ))}
      </ul>
    </Why>
  );
}
