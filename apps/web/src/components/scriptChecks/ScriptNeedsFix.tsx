"use client";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { NoticeBox, ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useCampaignWorkspace, useRequestCampaignScript } from "@/lib/api/campaignWorkspace";
import { useInboundLine, useRequestLineScript } from "@/lib/api/inboundLines";
import {
  fixLinesAsk,
  showFinding,
  useScriptChecks,
  type ScriptFinding,
  type ScriptHolder,
} from "@/lib/api/scriptChecks";
import { useAiWithheld } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

/** The one line a non-technical owner reads when the checks hold the script back. */
export const SCRIPT_NEEDS_FIX_TEXT = "A line in the script needs fixing before calls can start.";

/**
 * A refusal of Put it live, Start or a put-live after a save (`script_needs_fix`): one short
 * line and the two things to do about it. The lines themselves are shown where they are
 * edited, each under its own line, and "Show me" goes to the first. `quiet` where another
 * button beside it is already the filled one (an open part's Save).
 */
export function ScriptNeedsFix({ quiet, ...props }: FixProps & { holder: ScriptHolder }) {
  return (
    <div role="group" aria-label="The script needs fixing">
      <NoticeBox tone="stop" role="alert" title={SCRIPT_NEEDS_FIX_TEXT}>
        <div className="mt-2">
          <ScriptFixActions {...props} quiet={quiet} />
        </div>
      </NoticeBox>
    </div>
  );
}

interface FixProps {
  canWrite: boolean;
  refusal?: string;
  quiet?: boolean;
}

/** "Let Pip fix it" and "Show me", for the holder's saved script. */
export function ScriptFixActions({ holder, ...props }: FixProps & { holder: ScriptHolder }) {
  return holder.kind === "campaign" ? <CampaignFix id={holder.id} {...props} /> : <LineFix id={holder.id} {...props} />;
}

function CampaignFix({ id, ...props }: FixProps & { id: string }) {
  const { session } = useClientRealm();
  const script = useCampaignWorkspace(session, id).data?.script ?? null;
  const ask = useRequestCampaignScript(session, id);
  const feedback = useActionFeedback(ask, FEEDBACK);
  return (
    <FixButtons
      holder={{ kind: "campaign", id }}
      script={script}
      status={feedback.status}
      error={ask.error}
      onAsk={(instruction) => feedback.run({ instruction })}
      asked={ask.isSuccess}
      {...props}
    />
  );
}

function LineFix({ id, ...props }: FixProps & { id: string }) {
  const { session } = useClientRealm();
  const script = useInboundLine(session, id).data?.script ?? null;
  const ask = useRequestLineScript(session, id);
  const feedback = useActionFeedback(ask, FEEDBACK);
  return (
    <FixButtons
      holder={{ kind: "line", id }}
      script={script}
      status={feedback.status}
      error={ask.error}
      onAsk={(instruction) => feedback.run({ instruction })}
      asked={ask.isSuccess}
      {...props}
    />
  );
}

const FEEDBACK = {
  errorDisplay: "inline",
  successToast: `${ASSISTANT_NAME} is fixing those lines.`,
} as const;

function FixButtons({
  holder,
  script,
  status,
  error,
  asked,
  onAsk,
  canWrite,
  refusal,
  quiet = false,
}: FixProps & {
  holder: ScriptHolder;
  script: unknown;
  status: FeedbackStatus;
  error: unknown;
  /** Pip has taken the request: a second press would ask for the same fix twice. */
  asked: boolean;
  onAsk: (instruction: string) => void;
}) {
  const { session } = useClientRealm();
  const checks = useScriptChecks(session, holder, script);
  const withheld = useAiWithheld(session);
  if (asked) {
    return (
      <p role="status" className="text-body text-ink-muted">
        {ASSISTANT_NAME} is fixing it. Its fix shows in Script when it is ready.
      </p>
    );
  }
  if (checks.isError) {
    return <ProblemNotice what="The lines to fix did not load." error={checks.error} onRetry={() => checks.refetch()} />;
  }
  const blocking: ScriptFinding[] = checks.isSuccess ? checks.data.findings.filter((f) => f.severity === "block") : [];
  const first = blocking[0];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <ActionButton
          variant={quiet ? "secondary-sm" : "primary-sm"}
          status={status}
          pendingLabel={`Asking ${ASSISTANT_NAME}…`}
          disabled={!canWrite || withheld !== null || blocking.length === 0}
          title={withheld ?? refusal}
          onClick={() => onAsk(fixLinesAsk(blocking))}
        >
          Let {ASSISTANT_NAME} fix it
        </ActionButton>
        <button
          type="button"
          className={SECONDARY_BUTTON_SM}
          disabled={!first}
          onClick={() => showFinding(first)}
        >
          Show me
        </button>
      </div>
      {error != null && <ProblemNotice error={error} />}
    </div>
  );
}

/** The checks on the saved script did not answer: said, with a retry, never read as "none". */
export function ChecksUnread({ onRetry }: { onRetry: () => void }) {
  return (
    <NoticeBox
      tone="neutral"
      className="mb-2"
      action={
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onRetry}>
          Try again
        </button>
      }
    >
      Could not check the script&apos;s lines.
    </NoticeBox>
  );
}
