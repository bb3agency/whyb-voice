"use client";

import { Plus } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { callsAtOnce, useAddCallLines, useMyCallLines } from "@/lib/api/callLines";
import { useWriteAccess } from "@/lib/api/hooks";
import { formatINRExact } from "@/lib/numberDisplay";

/**
 * ADD A LINE YOURSELF (W6.6): one more call at once, up to the server's `self_serve_up_to`,
 * applied at once while the shared pool has room. Past that, or with the pool busy, the
 * server sends it to our team and says so; the price of a line past the self-serve ones is
 * the founder's console figure, "not available yet" until it is set.
 */
export function AddCallLine({ session }: { session: Session }) {
  const lines = useMyCallLines(session);
  const add = useAddCallLines(session);
  const write = useWriteAccess(session, "org:manage", "add calls at once");
  const feedback = useActionFeedback(add, {
    errorDisplay: "inline",
    // Sent to our team, the line under the button says so and stays.
    successToast: (out) =>
      out.outcome === "raised" ? `Added. You now have ${callsAtOnce(out.call_lines)}.` : null,
  });
  const data = lines.data;
  // At the most an account can have there is no line to add and none to price.
  if (!data || data.on_trial || (data.call_lines >= data.max_lines && add.data === undefined)) return null;

  const upTo = data.self_serve_up_to;
  const price = data.extra_line_inr_per_month;
  const canAdd = data.call_lines < upTo;
  // The answer to the press was lost and the line was added all the same: asking for one more now
  // would add a second.
  const added = add.error != null && add.variables !== undefined && add.variables <= data.call_lines;
  const queued = add.data?.outcome === "queued" ? add.data.reason : null;
  return (
    <div className="space-y-2 py-3">
      {canAdd ? (
        <ActionButton
          variant="secondary-sm"
          status={added ? "idle" : feedback.status}
          pendingLabel="Adding"
          successLabel={add.data?.outcome === "queued" ? "Sent" : "Added"}
          disabled={!write.allowed || queued !== null}
          title={write.allowed ? undefined : (write.reason ?? undefined)}
          onClick={() => feedback.run(data.call_lines + 1)}
        >
          <Plus aria-hidden className="h-3.5 w-3.5" />
          {`Add a line (up to ${upTo})`}
        </ActionButton>
      ) : null}
      {queued && (
        <p role="status" className="text-meta text-ink">
          {queued}
        </p>
      )}
      {added ? (
        <p role="status" className="text-meta text-ink">
          {`Added. You now have ${callsAtOnce(data.call_lines)}.`}
        </p>
      ) : (
        add.error != null && <ProblemNotice error={add.error} />
      )}
      {data.call_lines < data.max_lines && (
      <p className="text-meta text-ink-muted">
        {`More than ${upTo} at once: `}
        {price ? `${formatINRExact(price)} a month for each extra line. Our team sets it up.` : "price not available yet."}
      </p>
      )}
    </div>
  );
}
