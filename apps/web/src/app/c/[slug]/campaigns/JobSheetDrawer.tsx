"use client";

/**
 * A SPREADSHEET FOR ONE CAMPAIGN OR LINE: a new one in the owner's own Google Drive, named after
 * it, or one they have; which columns a call fills; and whether its calls still go to the
 * business's shared sheet as well. The file is made when this is saved.
 */

import { AskUs } from "@/components/askUs/AskUs";
import { useId, useState } from "react";

import { ActionButton, useAsyncAction, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { SpreadsheetField, newSheetDraft, sheetReady, useSheetFile, type SheetDraft } from "@/components/spreadsheetField";
import { FIELD_LABEL, NoticeBox, ProblemNotice } from "@/components/ui";
import { useConnectionsStatus, useCredentials, type JobRef } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { SHEET_KIND, useCreateSheetsEndpoint } from "@/lib/api/integrations";
import type { JobIntegrations } from "@/lib/api/jobIntegrations";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** Our own ids: there for a developer who joins two systems, and ticked by nobody else. */
const FOR_DEVELOPERS: readonly string[] = ["call_id", "lead_id"];

export function JobSheetDrawer({
  page,
  job,
  jobName,
  session,
  onClose,
}: {
  page: JobIntegrations;
  job: JobRef;
  jobName: string;
  session: Session;
  onClose: () => void;
}) {
  const formId = useId();
  const valid = useFormValidation();
  const [sheet, setSheetState] = useState<SheetDraft>(() => newSheetDraft(jobName));
  const [touched, setTouched] = useState(false);
  const [picked, setPicked] = useState<string[]>(() =>
    page.columns.map((c) => c.field).filter((field) => !FOR_DEVELOPERS.includes(field)),
  );
  const shared = page.results.find((r) => r.kind === SHEET_KIND && r.enabled && r.shared);
  const [insteadOf, setInsteadOf] = useState(true);
  const [missing, setMissing] = useState<string | null>(null);
  const makeFile = useSheetFile(session);
  const create = useCreateSheetsEndpoint(session);
  useActionFeedback(create, { errorDisplay: "inline" });
  const accounts = useCredentials(session);
  const connections = useConnectionsStatus(session);
  const noAccount = accounts.data !== undefined && !accounts.data.some((c) => c.kind === "google_sheets");
  const switchedOff = noAccount && connections.data?.google_sheets === false;
  const noun = job.kind === "campaign" ? "campaign" : "line";
  const setSheet = (next: SheetDraft) => {
    setSheetState(next);
    setMissing(null);
  };

  const save = useAsyncAction(
    async () => {
      const file = await makeFile(sheet);
      // Kept before the next step can fail, so trying again never makes a second file.
      setSheetState(file);
      await create.mutateAsync({
        spreadsheet: file.spreadsheetId,
        credential_id: file.credentialId,
        worksheet: file.worksheet,
        name: file.name,
        events: ["call.completed"],
        columns: page.columns.filter((c) => picked.includes(c.field)),
        every_call: false,
        for_job: { kind: job.kind, id: job.id, instead_of: shared && insteadOf ? shared.id : null },
      });
      onClose();
    },
    { errorDisplay: "inline", successToast: `Results of ${jobName} now go to their own sheet` },
  );
  useUnsavedGuard(touched && save.status !== "success");

  // Nothing in the form can be saved while Google cannot be connected at all.
  if (switchedOff) {
    return (
      <Drawer
        open
        onClose={onClose}
        title={`A spreadsheet for ${jobName}`}
        width="md"
        footer={
          <ActionButton variant="secondary" onClick={onClose}>
            Close
          </ActionButton>
        }
      >
        <p className="text-body font-semibold text-ink">Google Sheets is not available on your account yet.</p>
        <p className="mt-1 text-body text-ink-muted">
          <AskUs session={session} kind="connect_service" subject="google_sheets">
            Ask us to switch it on
          </AskUs>
        </p>
      </Drawer>
    );
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={`A spreadsheet for ${jobName}`}
      description={`One row after each call of this ${noun}.`}
      width="md"
      footer={
        <>
          <ActionButton variant="secondary" onClick={onClose}>
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            form={formId}
            status={save.status}
            pendingLabel="Saving…"
            successLabel="Saved"
            waitingFor={noAccount && !sheet.credentialId ? "Connect Google Sheets first." : undefined}
          >
            {sheet.mode === "new" && !sheet.spreadsheetId ? "Make the spreadsheet" : "Use this spreadsheet"}
          </ActionButton>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="space-y-6"
        onChange={() => setTouched(true)}
        onSubmit={valid.onSubmit(() => {
          if (save.status === "pending") return;
          if (!sheetReady(sheet)) {
            setMissing(!sheet.credentialId ? "Connect Google Sheets first." : "Choose the spreadsheet and its tab.");
            return;
          }
          if (picked.length === 0) {
            setMissing("Tick at least one column.");
            return;
          }
          save.run();
        })}
      >
        <SpreadsheetField session={session} value={sheet} onChange={setSheet} allowNew onlyWhenChoice valid={valid} />
        <fieldset className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <legend className={FIELD_LABEL}>Columns</legend>
            <button
              type="button"
              className={`${TEXT_ACTION_SM} -mr-2`}
              onClick={() => setPicked(picked.length === page.columns.length ? [] : page.columns.map((c) => c.field))}
            >
              {picked.length === page.columns.length ? "Clear all" : "Tick all"}
            </button>
          </div>
          <div className="mt-1 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            {page.columns.map((column) => (
              <label key={column.field} className="flex items-center gap-2 text-body text-ink touch:min-h-11">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5"
                  checked={picked.includes(column.field)}
                  onChange={(e) => {
                    setMissing(null);
                    setPicked((now) =>
                      e.target.checked ? [...now, column.field] : now.filter((field) => field !== column.field),
                    );
                  }}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{column.heading}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {shared ? (
          <label className="flex items-start gap-2 text-body text-ink touch:min-h-11">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5"
              checked={insteadOf}
              onChange={(e) => setInsteadOf(e.target.checked)}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Stop sending this {noun}&rsquo;s calls to {shared.name ?? "the shared sheet"}
            </span>
          </label>
        ) : null}
        {missing ? <NoticeBox tone="warn" title={missing} /> : null}
        {save.error ? <ProblemNotice error={save.error} /> : null}
      </form>
    </Drawer>
  );
}
