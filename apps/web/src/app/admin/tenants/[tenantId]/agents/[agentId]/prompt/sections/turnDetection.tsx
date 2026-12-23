"use client";

/**
 * An operator's turn detection for one agent (D-901): Silence, Ear, Smart or Silence + check
 * (D-940) for this agent alone, or the console's mode that every agent follows. For trying a mode on one agent
 * without moving every client; never on a client's screen.
 */

import { useActionFeedback } from "@/components/arc/feedback";
import {
  CALL_HANDLING_EDITOR,
  DefaultLine,
  RowAction,
  RowEditor,
  useRowChange,
  useRowEditor,
} from "@/components/callHandlingRows";
import { SettingRow } from "@/components/console/settingRow";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ProblemNotice, Skeleton } from "@/components/ui";
import type { useAdminAccess } from "@/app/admin/access";
import {
  formatPause,
  useAdminAgentTurnDetection,
  useAdminSetAgentTurnDetection,
  type TurnDetection,
} from "@/lib/api/callHandling";

/** The console's own words for each mode (`config_catalog` `own_loop_turn_detection`). */
export const TURN_DETECTION_LABELS: Record<TurnDetection, string> = {
  timer: "Silence",
  ear: "Ear",
  smart: "Smart",
  timer_v2: "Silence + check",
};

const MODE_INFO: Record<TurnDetection, string> = {
  timer: "Silence ends the caller's turn after the pause above.",
  ear: "Ear waits when the caller stops mid-sentence.",
  smart: "Smart lets a model judge, and replies start later.",
  timer_v2: "Silence + check asks AI whether the caller has finished.",
};
const INFO = "Set one here to try it on this agent only.";

export function TurnDetectionRow({
  tenantId,
  agentId,
  write,
}: {
  tenantId: string;
  agentId: string;
  write: ReturnType<typeof useAdminAccess>;
}) {
  const state = useAdminAgentTurnDetection(tenantId, agentId);
  const save = useAdminSetAgentTurnDetection(tenantId, agentId);
  // The row says "Saved" itself, where the editor closes.
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const own = state.data?.turn_detection ?? null;
  // `null` is a real choice: follow the console.
  const editor = useRowEditor<TurnDetection | null>(() => own, save.error);
  const changed = editor.editing && editor.form !== own;
  useRowChange(editor, changed);

  if (state.isLoading) return <Skeleton rows={1} />;
  if (!state.data) {
    return (
      <ProblemNotice
        what="This setting did not load."
        error={state.error ?? new Error("No answer came back.")}
        onRetry={() => void state.refetch()}
      />
    );
  }
  const data = state.data;
  const consoleMode = TURN_DETECTION_LABELS[data.console_turn_detection];

  return (
    <div>
      <SettingRow
        label="How this agent knows the caller has finished"
        hint={own === null ? undefined : "Set for this agent"}
        info={<p>{[...data.modes.map((mode) => MODE_INFO[mode]), INFO].join(" ")}</p>}
        value={`${TURN_DETECTION_LABELS[data.turn_detection_effective]}, pause ${formatPause(data.turn_silence_ms_effective)}`}
        action={
          <RowAction
            name="How this agent knows the caller has finished"
            canChange={write.allowed}
            editing={editor.editing}
            changed={changed}
            status={feedback.status}
            onOpen={editor.open}
            onClose={editor.close}
          />
        }
      />
      {editor.editing && (
        <RowEditor
          label="Save"
          changed={changed}
          status={feedback.status}
          refusal={editor.refusal}
          onCancel={editor.close}
          onSave={() => save.mutate(editor.form, { onSuccess: editor.close })}
        >
          <div className={CALL_HANDLING_EDITOR}>
            <SegmentedControl
              label="Turn detection"
              options={data.modes.map((mode) => ({ value: mode, label: TURN_DETECTION_LABELS[mode] }))}
              value={editor.form ?? data.console_turn_detection}
              onValueChange={(value) => editor.setForm(value as TurnDetection)}
            />
            <DefaultLine
              label={`WHYB Voice default: ${consoleMode}`}
              following={editor.form === null}
              onFollow={() => editor.setForm(null)}
            />
          </div>
        </RowEditor>
      )}
    </div>
  );
}
