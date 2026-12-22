"use client";

import { useState } from "react";

import { TICK_BOX } from "@/components/businessProfile/fields";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NoticeBox, ProblemNotice, RestrictionNote } from "@/components/ui";
import {
  isAcceptanceStale,
  needsAction,
  useAcceptAgreement,
  useAgreementsReadiness,
  type LegalReadiness,
} from "@/lib/api/agreements";
import { useClientSession } from "@/lib/api/session";

import { AGREEMENTS_COPY as COPY, acceptLabel } from "./copy";

/**
 * The tick and the button — or the sentence saying why there is neither.
 *
 * The statement text and its version are the server's and are posted back exactly as they
 * arrived: the stored `statement_version` is evidence only while the text it names can be
 * produced, and a sentence living in this component could not be. A console showing a
 * stale build is REFUSED (`legal_statement_not_current`), never recorded: the screen then
 * reads the agreements again and asks for the tick again, so nothing is accepted unseen.
 */
export function AcceptPanel({ readiness, onAccepted }: { readiness: LegalReadiness; onAccepted: () => void }) {
  const session = useClientSession();
  const { refetch } = useAgreementsReadiness(session);
  const accept = useAcceptAgreement(session);
  const acceptFeedback = useActionFeedback(accept, { errorDisplay: "inline" });
  const [ticked, setTicked] = useState(false);

  const outstanding = readiness.documents.filter(
    (doc) => doc.blocking && needsAction(doc),
  );

  if (outstanding.length === 0) {
    return <p className="mt-4 border-t border-line pt-3 text-meta text-ink-muted">{COPY.askAgain}</p>;
  }

  if (!readiness.can_accept) {
    return (
      <div className="mt-4">
        <RestrictionNote reason={readiness.can_accept_reason} />
      </div>
    );
  }

  /**
   * One POST per document, in order, stopping at the first refusal.
   *
   * `mutateAsync` in a loop rather than four parallel calls: the response to each one is
   * the WHOLE screen, so concurrent writes would race to seed the cache and the last to
   * land would win with the oldest view. Sequential, the final response is the true final
   * state. A refusal (a version that moved under an open tab) leaves the earlier rows
   * recorded, which is what actually happened.
   */
  const submit = async () => {
    try {
      for (const doc of outstanding) {
        await accept.mutateAsync({
          slug: doc.slug,
          version: doc.version,
          statementVersion: readiness.acceptance_statement_version,
        });
      }
    } catch (refused) {
      // Swallowed HERE and nowhere else, and it is not a swallowed error: the refusal is
      // already on `accept.error` and is rendered below, verbatim, with its remediation.
      // What this catch stops is the loop's own rejection escaping into an unhandled
      // promise — `mutateAsync` rejects as well as recording, unlike `mutate` — which in
      // a browser is a console error nobody sees and in the suite is an unhandled
      // rejection that can fail an unrelated test.
      if (isAcceptanceStale(refused)) {
        setTicked(false);
        await refetch();
      }
      return;
    }
    setTicked(false);
    onAccepted();
  };

  return (
    <form
      noValidate
      className="mt-4 border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ticked && !accept.isPending) void submit();
      }}
    >
      <h3 className="text-body font-semibold text-ink">{COPY.agreeHeading}</h3>
      {/* The statement is legal text: shown whole, word for word, never shortened. The
          whole sentence is the tap target, not the small box beside it. */}
      <label className="mt-2 flex max-w-[80ch] cursor-pointer items-start gap-3 text-body leading-relaxed text-ink">
        <input
          type="checkbox"
          checked={ticked}
          onChange={(event) => setTicked(event.target.checked)}
          className={`${TICK_BOX} mt-0.5`}
        />
        <span className="[text-wrap:pretty]">{readiness.acceptance_statement}</span>
      </label>
      {accept.error ? (
        <div className="mt-4">
          {isAcceptanceStale(accept.error) ? (
            <NoticeBox tone="stop" title={COPY.staleTitle}>
              <p role="alert">{COPY.staleBody}</p>
            </NoticeBox>
          ) : (
            <ProblemNotice error={accept.error} />
          )}
        </div>
      ) : null}
      <div className="mt-4 space-y-2">
        <ActionButton
          type="submit"
          // A changed agreement is read and ticked again: the button keeps its own name for that.
          status={isAcceptanceStale(accept.error) ? "idle" : acceptFeedback.status}
          waitingFor={ticked ? null : COPY.tickFirst}
          pendingLabel={COPY.pending}
          successLabel={COPY.success}
          className="max-sm:w-full"
        >
          {acceptLabel(outstanding.length)}
        </ActionButton>
        <p className="text-meta text-ink-muted">{COPY.recordNote}</p>
      </div>
    </form>
  );
}
