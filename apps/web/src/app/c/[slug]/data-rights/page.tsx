"use client";

import { useCallback, useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { FootedDrawer } from "@/components/formFoot";
import { PageTop } from "@/components/console/pageTop";
import { InOrder, PageColumns, PageStack } from "@/components/console/panel";
import { NoticeBox, PRIMARY_BUTTON, RestrictionNote, SECONDARY_BUTTON } from "@/components/ui";
import { useDeletionRequests } from "@/lib/api/dataRights";
import { useLogRightsRequest, useRightsDesk } from "@/lib/api/compliancePack";
import { useActAccess, useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { useSubjectExportAccess } from "./access";
import { Erasure } from "./Erasure";
import { Register } from "./Register";
import { RememberedCallers } from "./RememberedCallers";
import { LogForm, RightsDesk } from "./RightsDesk";
import { SubjectExport } from "./SubjectExport";
import { DATA_RIGHTS_COPY as COPY, otherNumber } from "./copy";
import { DESK_COPY } from "./deskCopy";

/**
 * Data rights (DPDP §11, SEC-COMP §4): the two requests a data principal can make of a
 * client, and the certificate that answers the second. The register is the page; exporting
 * and erasing are tasks that open in a drawer, each with its consequences stated above
 * its control (`SubjectExport.tsx`, `Erasure.tsx`, `Register.tsx`).
 */
export default function DataRightsPage() {
  const session = useClientSession();
  // The same read `Register` makes, served from cache; read here so the one copilot
  // declaration (below) covers every state, including loading and failed.
  const requests = useDeletionRequests(session);
  const desk = useRightsDesk(session);
  // `code` when the task answers a logged request: the number itself was never kept.
  const [task, setTask] = useState<{ kind: "export" | "erase"; code?: string } | null>(null);
  const [filed, setFiled] = useState<string | null>(null);
  // The code of the logged request whose erasure was just filed for another number.
  const [other, setOther] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  // Held here, not in the form: the drawer closes on success and unmounts the form, and
  // "Logged" is said after it has gone.
  const log = useLogRightsRequest(session);
  useActionFeedback(log, {
    errorTitle: DESK_COPY.notLogged,
    errorDisplay: "inline",
    successToast: DESK_COPY.logged,
  });
  const { toast } = useToast();
  const { reset: forgetLog } = log;
  const landed = useCallback(() => {
    setLogging(false);
    forgetLog();
    toast({ kind: "success", title: DESK_COPY.logged });
  }, [forgetLog, toast]);
  const exportAccess = useSubjectExportAccess(session);
  // The same act check the erasure form makes (D-587): `org:manage` alone would arm the
  // button for a view-as operator and let the typed ERASE end in a 403.
  const eraseAccess = useActAccess(session, "org:manage", "compliance.erasure_request", "file an erasure request");
  const deskAccess = useWriteAccess(session, "org:manage", "log a customer's request");

  // Neither phone box is declared: both act on a named person, with a statutory clock and
  // no undo. The register is declared as counts only, and "could not read the register"
  // is carried into the fact rather than flattened into "nobody asked" (§52).
  useCopilotSurface({
    route: "/c/{slug}/data-rights",
    title: "Data rights",
    realm: "client",
    fields: [],
    facts: [
      {
        key: "desk",
        label: "Customer data requests (the 90-day desk)",
        value: desk.data
          ? `${desk.data.open} open, ${desk.data.due_soon} due soon, ${desk.data.overdue} overdue`
          : desk.error
            ? "the desk failed to load — this is NOT evidence that nobody has asked"
            : "still loading",
      },
      {
        key: "state",
        label: "What is on screen",
        value: requests.data
          ? "the erasure register below has loaded"
          : requests.error
            ? "the register failed to load — this is NOT evidence that nobody has asked to be erased"
            : "still loading",
      },
      ...(requests.data
        ? [
            { key: "requests_total", label: "Erasure requests on the register", value: String(requests.data.length) },
            {
              key: "requests_pending",
              label: "Of those, still running",
              value: String(requests.data.filter((request) => request.status === "pending").length),
            },
            {
              key: "requests_completed",
              label: "Of those, completed",
              value: String(requests.data.filter((request) => request.status === "completed").length),
            },
            {
              key: "requests_with_certificate",
              label: "Requests with an erasure certificate on file",
              value: String(requests.data.filter((request) => request.has_certificate).length),
            },
          ]
        : []),
    ],
    apply: noFill,
  });

  return (
    <PageStack>
      <PageTop
        summaryPending={desk.isLoading && "2 open · 1 due soon · 0 overdue"}
        summary={
          <span className="inline-flex flex-wrap items-center gap-x-1">
            {COPY.description}
            {/* Only counts the server sent: "0 overdue" over a failed read is a legal claim. */}
            {desk.data && desk.data.items.length > 0 ? (
              <b>{DESK_COPY.counts(desk.data.open, desk.data.due_soon, desk.data.overdue)}</b>
            ) : null}
          </span>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setTask({ kind: "export" })}
              disabled={!exportAccess.allowed}
              title={exportAccess.reason ?? undefined}
              className={SECONDARY_BUTTON}
            >
              {COPY.exportButton}
            </button>
            {/* Never styled like the primary beside it: this one cannot be undone. */}
            <button
              type="button"
              onClick={() => setTask({ kind: "erase" })}
              disabled={!eraseAccess.allowed}
              title={eraseAccess.reason ?? undefined}
              className={`${SECONDARY_BUTTON} enabled:text-danger`}
            >
              {COPY.eraseButton}
            </button>
            <button
              type="button"
              className={`${PRIMARY_BUTTON} max-sm:order-first max-sm:w-full`}
              onClick={() => {
                if (!log.isPending) log.reset();
                setLogging(true);
              }}
              disabled={!deskAccess.allowed}
              title={deskAccess.reason ?? undefined}
            >
              {DESK_COPY.log}
            </button>
          </>
        }
      />

      <RestrictionNote
        reason={
          !eraseAccess.unknown && exportAccess.reason && eraseAccess.reason && exportAccess.reason !== eraseAccess.reason
            ? COPY.staffOnly
            : (exportAccess.reason ?? eraseAccess.reason)
        }
      />

      <PageColumns
        mixed
        side={
          <InOrder place={2}>
            <RememberedCallers session={session} />
          </InOrder>
        }
      >
        <InOrder place={1}>
          <RightsDesk
            session={session}
            canWrite={deskAccess.allowed}
            writeReason={deskAccess.reason}
            onExport={(code) => setTask({ kind: "export", code })}
            onErase={(code) => setTask({ kind: "erase", code })}
          />
        </InOrder>
        <InOrder place={3}>
          {other !== null ? (
            <NoticeBox tone="warn" title={COPY.otherNumberTitle} className="mb-(--panel-gap)">
              <p role="alert">{otherNumber(other)}</p>
            </NoticeBox>
          ) : null}
          <Register session={session} filed={filed} />
        </InOrder>
      </PageColumns>

      <FootedDrawer open={logging} onClose={() => setLogging(false)} title={DESK_COPY.log} width="md">
        <LogForm log={log} rows={desk.data?.items} onDone={() => setLogging(false)} onLanded={landed} />
      </FootedDrawer>
      <FootedDrawer open={task?.kind === "export"} onClose={() => setTask(null)} title={COPY.exportButton} width="md" dirty={false}>
        <SubjectExport session={session} code={task?.code} />
      </FootedDrawer>
      <FootedDrawer
        open={task?.kind === "erase"}
        onClose={() => setTask(null)}
        title={COPY.eraseButton}
        width="md"
      >
        {/* Filing does not answer a desk row: the server answers it when the erasure
            completes, so the 90-day clock keeps running while the data is still held. */}
        <Erasure
          session={session}
          code={task?.code}
          onFiled={(requestId, code) => {
            setFiled(requestId);
            setTask(null);
            setOther(task?.code !== undefined && !code.startsWith(task.code) ? task.code : null);
          }}
        />
      </FootedDrawer>
    </PageStack>
  );
}
