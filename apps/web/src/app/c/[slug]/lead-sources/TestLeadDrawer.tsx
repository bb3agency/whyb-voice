"use client";

import { useId } from "react";
import { CheckCircle2, XCircle } from "lucide-react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { FieldMessage } from "@/components/formValidation";
import {
  Disclosure,
  FIELD,
  FIELD_LABEL,
  NOTICE_BAR,
  NOTICE_BASE,
  ProblemNotice,
  Skeleton,
} from "@/components/ui";
import type { LeadSource, LeadSourceDryRun, useTestWebhook } from "@/lib/api/leadSources";

import { rowName } from "./SourcesList";

/** The sample as fields, or null while the text under "The whole sample" does not read as one. */
function asObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * THE DRY RUN for one source: a sample through the same checks a real submission meets.
 * Nothing is saved and nobody's phone rings.
 *
 * It runs as the drawer opens, on a sample shaped for this source (`testSample.ts`), so a
 * test is one press. The phone and the name are two boxes; every other field is in the whole
 * sample, folded, for whoever set the form up. An edit retracts the verdict: a verdict about a sample nobody
 * is looking at any more is a stale claim.
 */
export function TestLeadDrawer({
  source,
  onClose,
  test,
  testStatus,
  payloadText,
  onPayloadText,
  jsonError,
  result,
  onRun,
}: {
  source: LeadSource | null;
  onClose: () => void;
  test: ReturnType<typeof useTestWebhook>;
  /** The dry run's state from the screen's `useActionFeedback`. */
  testStatus: FeedbackStatus;
  payloadText: string;
  onPayloadText: (text: string) => void;
  jsonError: string | null;
  result: LeadSourceDryRun | null;
  onRun: () => void;
}) {
  const sample = asObject(payloadText);
  const errorId = useId();
  return (
    <Drawer
      open={source !== null}
      onClose={onClose}
      title="Test lead"
      description={source ? `${rowName(source)} · nothing is saved and no call is placed` : undefined}
      initialFocus="container"
      dirty={false}
      footer={
        <ActionButton onClick={onRun} status={testStatus === "success" ? "idle" : testStatus} pendingLabel="Checking…">
          Run again
        </ActionButton>
      }
    >
      <div className="space-y-4">
        {source && sample ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              { label: "Phone", key: source.mapping?.phone || "phone", type: "tel" },
              { label: "Name", key: source.mapping?.name || "name", type: "text" },
            ].map((box) => (
              <label key={box.key} className="block min-w-0">
                <span className={FIELD_LABEL}>{box.label}</span>
                <input
                  type={box.type}
                  className={FIELD}
                  autoComplete="off"
                  value={String(sample[box.key] ?? "")}
                  onChange={(e) => onPayloadText(JSON.stringify({ ...sample, [box.key]: e.target.value }, null, 2))}
                />
              </label>
            ))}
          </div>
        ) : null}
        {test.isPending && <Skeleton rows={3} />}
        {test.error != null && <ProblemNotice error={test.error} />}
        {result && (
          <>
            {/* Present tense: the gate reads the do-not-call list live, so this is what
                would happen NOW — not a property of the source. */}
            <div
              className={`${NOTICE_BASE} ${NOTICE_BAR[result.would_call ? "ok" : "warn"]}`}
            >
              <p className="font-semibold">
                {result.would_call ? "This lead would be called right now." : "This lead would not be called right now."}
              </p>
              <p className="mt-1">Real leads are checked again.</p>
            </div>
            <ul className="divide-y divide-line">
              {result.steps.map((step) => (
                <li key={step.step} className="flex items-start gap-3 py-2">
                  <span
                    role="img"
                    aria-label={step.ok ? "Passed" : "Failed"}
                    className={step.ok ? "mt-0.5 shrink-0 text-brand-strong" : "mt-0.5 shrink-0 text-danger"}
                  >
                    {step.ok ? <CheckCircle2 aria-hidden className="h-4 w-4" /> : <XCircle aria-hidden className="h-4 w-4" />}
                  </span>
                  <div className="text-body">
                    <p className="text-ink">{step.detail}</p>
                    {step.mapped_fields && step.mapped_fields.length > 0 && (
                      <p className="text-meta text-ink-muted">Found: {step.mapped_fields.map((key) => key.replace(/_/g, " ")).join(", ")}</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <Disclosure
          variant="inline"
          headingLevel={3}
          title="The whole sample"
          subtitle="For whoever set up your form."
          defaultOpen={jsonError !== null}
        >
          <textarea
            value={payloadText}
            onChange={(e) => onPayloadText(e.target.value)}
            rows={6}
            spellCheck={false}
            className={`${FIELD} font-mono text-meta`}
            aria-label="The whole sample"
            aria-invalid={jsonError !== null || undefined}
            aria-describedby={jsonError ? errorId : undefined}
          />
          {jsonError ? <FieldMessage id={errorId}>{jsonError}</FieldMessage> : null}
        </Disclosure>
      </div>
    </Drawer>
  );
}
