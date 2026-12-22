"use client";

import { useState } from "react";

import { SavedNote } from "@/components/admin/kit";
import { useActionFeedback } from "@/components/arc/feedback";
import { NumberField } from "@/components/arc/number-field";
import { SaveBar } from "@/components/console/saveBar";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow } from "@/components/console/settingRow";
import { ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import type { useAdminAccess } from "@/app/admin/access";
import { useReplyLength, useSetReplyLength } from "@/lib/api/replyLength";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/**
 * Reply length: the longest reply this agent may give, in tokens (D-769). Operators only; a
 * client never sees it. A reply that reaches it is cut off where it stands, so the row says
 * so. Empty inherits the console's setting, which the editor names.
 */
export function ReplyLengthRow({
  tenantId,
  agentId,
  write,
}: {
  tenantId: string;
  agentId: string;
  write: ReturnType<typeof useAdminAccess>;
}) {
  const held = useReplyLength(tenantId, agentId);
  const save = useSetReplyLength(tenantId, agentId);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);
  useUnsavedGuard(editing && draft !== (held.data?.max_reply_tokens ?? null));

  if (held.isLoading) return <Skeleton rows={1} />;
  if (held.error || !held.data) {
    return (
      <ProblemNotice
        what="The reply length did not load."
        error={held.error ?? new Error("No answer came back.")}
        onRetry={() => void held.refetch()}
      />
    );
  }
  const data = held.data;
  const own = data.max_reply_tokens ?? null;
  const changed = draft !== own;

  return (
    <div>
      <SettingRow
        label="Longest reply"
        hint={own === null ? "Platform default" : "Set for this agent"}
        info="A longer reply is cut off where it stands. A token is a short piece of a word."
        value={<span className="tabular-nums">{formatCount(data.effective)} tokens</span>}
        action={
          editing || !write.allowed ? undefined : (
            <button
              type="button"
              aria-label="Change the longest reply"
              onClick={() => {
                save.reset();
                setDraft(own);
                setEditing(true);
              }}
              className={TEXT_ACTION}
            >
              Change
            </button>
          )
        }
      />
      {editing && (
        <form
          className="settings-enter space-y-3 pb-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!changed) return;
            save.mutate({ max_reply_tokens: draft }, { onSuccess: () => setEditing(false) });
          }}
        >
          <NumberField
            label="Longest reply"
            hint={`${formatCount(data.min)} to ${formatCount(data.max)} tokens. Empty uses the platform default, ${formatCount(data.default)}.`}
            value={draft}
            onChange={setDraft}
            optional
            unit="tokens"
            min={data.min}
            max={data.max}
            step={1}
            largeStep={10}
            className="w-56"
          />
          {changed || save.isPending ? (
            <SaveBar
              label="Save"
              status={feedback.status}
              error={save.error}
              onCancel={() => setEditing(false)}
              note={draft === null ? "Back to the platform default." : undefined}
            />
          ) : (
            <button type="button" onClick={() => setEditing(false)} className={TEXT_ACTION}>
              Close
            </button>
          )}
        </form>
      )}
      {save.isSuccess && !editing && (
        <div className="pb-3.5">
          <SavedNote>Saved. Used from the next call.</SavedNote>
        </div>
      )}
    </div>
  );
}
