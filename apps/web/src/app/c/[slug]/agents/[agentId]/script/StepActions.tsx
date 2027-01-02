"use client";

import { ArrowDown, ArrowUp, Plus } from "lucide-react";

import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, QUIET_ICON_BUTTON } from "@/components/ui";

import { WarningLines } from "./StepExamplesEditor";
import { chars, moveAction, type Issue, type Limits, type StepAction } from "./scriptModel";
import { stageWarnings, type LineWarning } from "./stepExamples";

/**
 * A step's actions (D-908), in the order the agent takes them: what it is told to get done here,
 * beside the step's own text. They are their own list in what the agent is told, so rewriting the
 * step's text leaves them standing; every editor of a step shows them for that reason.
 *
 * A step that only talks has none, and then only the way to add one is here.
 */
export function StepActions({
  idBase,
  stageId,
  actions,
  limits,
  issues,
  warnings = [],
  readOnly = false,
  onChange,
}: {
  idBase: string;
  stageId: string;
  actions: StepAction[];
  limits: Limits;
  /** The step's problems from `validate`; `procedure-<n>` is action n's. */
  issues: Issue[];
  warnings?: readonly LineWarning[];
  readOnly?: boolean;
  onChange: (actions: StepAction[]) => void;
}) {
  const set = (i: number, patch: Partial<StepAction>) =>
    onChange(actions.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const tooMany = issues.filter((issue) => issue.field === "procedure");
  if (readOnly && actions.length === 0) return null;
  return (
    <div className="max-w-prose" data-testid="step-actions">
      {actions.length > 0 && (
        <>
          <p className="text-meta font-emphasis text-ink">Its actions, in order</p>
          <p className="text-meta text-ink-muted">What the agent gets done here, one at a time, in plain English.</p>
          <ol className="mt-2 space-y-2">
            {actions.map((action, i) => {
              const problems = issues.filter((issue) => issue.field === `procedure-${i}`);
              const id = `${idBase}-action-${i}`;
              const errId = `${id}-err`;
              return (
                <li key={i} className="rounded-card border border-line bg-surface p-3">
                  <div className="mb-2 flex items-center gap-1">
                    <span className="mr-auto text-meta font-emphasis text-ink">Action {i + 1}</span>
                    {!readOnly && (
                      <>
                        {actions.length > 1 && (
                          <>
                            <button
                              type="button"
                              className={QUIET_ICON_BUTTON}
                              aria-label={`Move action ${i + 1} up`}
                              disabled={i === 0}
                              onClick={() => onChange(moveAction(actions, i, i - 1))}
                            >
                              <ArrowUp aria-hidden className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              className={QUIET_ICON_BUTTON}
                              aria-label={`Move action ${i + 1} down`}
                              disabled={i === actions.length - 1}
                              onClick={() => onChange(moveAction(actions, i, i + 1))}
                            >
                              <ArrowDown aria-hidden className="h-4 w-4" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="ml-2 text-meta text-danger hover:underline touch:min-h-11"
                          aria-label={`Remove action ${i + 1}`}
                          onClick={() => onChange(actions.filter((_, j) => j !== i))}
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                  <textarea
                    id={id}
                    rows={1}
                    className={`${FIELD} field-sizing-content min-h-10 resize-none touch:min-h-11`}
                    aria-label={`Action ${i + 1}`}
                    value={action.action}
                    maxLength={limits.procedureStepMax}
                    readOnly={readOnly}
                    aria-invalid={problems.length > 0 || undefined}
                    aria-describedby={problems.length > 0 ? errId : undefined}
                    onChange={(e) => set(i, { action: e.target.value })}
                  />
                  {(!readOnly || action.wait_for.trim()) && (
                    <label className="mt-2 block text-meta text-ink-muted">
                      Wait until (optional)
                      <input
                        className={`${FIELD} mt-0.5`}
                        value={action.wait_for}
                        maxLength={limits.procedureWaitMax}
                        readOnly={readOnly}
                        onChange={(e) => set(i, { wait_for: e.target.value })}
                      />
                    </label>
                  )}
                  {!readOnly && chars(action.action) >= limits.procedureStepMax * 0.8 && (
                    <p className="mt-1 text-meta tabular-nums text-ink-muted">
                      {limits.procedureStepMax - chars(action.action)} letters left.
                    </p>
                  )}
                  {problems.length > 0 && (
                    <p id={errId} className="mt-1 text-meta text-danger">
                      {problems.map((p) => p.message).join(" ")}
                    </p>
                  )}
                  <WarningLines
                    warnings={[
                      ...stageWarnings(warnings, stageId, `procedure.${i}.action`, action.action),
                      ...stageWarnings(warnings, stageId, `procedure.${i}.wait_for`, action.wait_for),
                    ]}
                    idBase={`${id}-warn`}
                  />
                </li>
              );
            })}
          </ol>
          {tooMany.length > 0 && <p className="mt-1 text-meta text-danger">{tooMany.map((p) => p.message).join(" ")}</p>}
        </>
      )}
      {!readOnly &&
        (actions.length < limits.maxProcedureSteps ? (
          <button
            type="button"
            className={`${TEXT_ACTION} text-meta ${actions.length > 0 ? "mt-2" : ""}`}
            onClick={() => {
              onChange([...actions, { action: "", wait_for: "" }]);
              window.requestAnimationFrame(() => document.getElementById(`${idBase}-action-${actions.length}`)?.focus());
            }}
          >
            <Plus aria-hidden className="h-3.5 w-3.5" />
            Add an action
          </button>
        ) : (
          <p className="mt-1 text-meta text-ink-muted">{limits.maxProcedureSteps} is the most.</p>
        ))}
    </div>
  );
}
