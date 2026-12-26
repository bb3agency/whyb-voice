"use client";

import { useRef, useState } from "react";
import { BookOpen } from "lucide-react";

import { lookup } from "@/lib/lookup";

import { HAIRLINE_LIST } from "@/components/admin/kit";
import { useLanded } from "@/app/admin/useLanded";
import { useToast } from "@/components/arc/toast";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Panel } from "@/components/console/panel";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section, TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCountOf,
} from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { useAdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import {
  useKbDecision,
  useKbPreview,
  useTenantKbQueue,
  type KbSource,
  type TenantSummary,
} from "@/lib/api/admin";
import { wordsFor } from "@/lib/plainWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ClientRow, RowParts } from "./clientRows";
import { useKnowledgeWaits } from "./HealthSummary";
import { ROW } from "./tenantSections";

/**
 * The knowledge an operator decides on for this client, and what is on its way live.
 *
 * Approved means live (D-951): approving queues the publish, so there is no Publish
 * button. What was approved and is not live yet is shown as "Going live" — its publish is
 * queued, retrying, or picked up by the knowledge sweep — so an operator is not left
 * wondering where an approved document went.
 */

/**
 * Approved and NOT live, read once so the screen and the assistant cannot disagree about
 * its size. Publishing leaves `status` at 'approved' and flips `is_active`, so the live
 * ones stay in the same list and are filtered out here.
 */
export function unpublishedSources(sources: readonly KbSource[]): KbSource[] {
  return sources.filter((source) => !source.is_active);
}

/** `kb_sources.kind` as an operator reads it; an unknown kind is shown as itself. */
const SOURCE_KIND: Readonly<Record<string, string>> = {
  file: "File",
  url: "Link",
  text: "Typed",
  call_corpus: "From calls",
};

/** The queue as a row: the documents by name, and how many wait. */
export function KnowledgeRow({ tenant }: { tenant: TenantSummary }) {
  const queue = useTenantKbQueue(tenant.slug);
  const approved = useTenantKbQueue(tenant.slug, "approved");
  const flagged = useKnowledgeWaits(tenant);
  const waiting = queue.data;
  const goingLive = unpublishedSources(approved.data ?? []).length;
  return (
    <ClientRow
      id={ROW.knowledge}
      title="Knowledge to approve"
      tone="task"
      icon={BookOpen}
      failed={(queue.isError && !waiting) || (approved.isError && !approved.data)}
      value={
        waiting === undefined
          ? null
          : waiting.length > 0
            ? waiting.map((source) => source.name).join(", ")
            : approved.data === undefined
              ? null
              : goingLive > 0
                ? `${goingLive} going live`
                : "Nothing waits"
      }
      // The health board can know of waiting knowledge that this list does not show.
      chip={waiting?.length ? String(waiting.length) : flagged ? "Waiting on us" : undefined}
      chipTone="warn"
      hint="Their agents answer without it until somebody here approves it."
      info="This is the client's knowledge, shared by all its agents. Only knowledge an operator added, or a page an operator linked, waits here: what the client's own people add goes live on its own. Approving makes a source live for every agent."
    >
      <KnowledgeQueue tenantId={tenant.id} slug={tenant.slug} />
    </ClientRow>
  );
}

export function KnowledgeQueue({ tenantId, slug }: { tenantId: string; slug: string }) {
  const queue = useTenantKbQueue(slug);
  const approvedQueue = useTenantKbQueue(slug, "approved");
  const goingLive = unpublishedSources(approvedQueue.data ?? []);
  const [selected, setSelected] = useState<string | null>(null);
  // Two-stage reject (ux-audit F-4): the quiet Reject reveals a confirmation bound to
  // ONE source, carrying a reason the OPERATOR writes — the old one-click reject sent a
  // hardcoded "Not suitable for the agent" the operator never saw, into the permanent
  // `rejection_reason` on the client's document.
  const [rejecting, setRejecting] = useState<string | null>(null);
  // Kept for each source: folding the form, or opening another one, does not drop what was written.
  const [rejectReasons, setRejectReasons] = useState<Readonly<Record<string, string>>>({});
  const rejectReason = (rejecting !== null && lookup(rejectReasons, rejecting)) || "";
  const setRejectReason = (sourceId: string, reason: string) =>
    setRejectReasons((current) => ({ ...current, [sourceId]: reason }));
  useUnsavedGuard(rejectReason.trim() !== "");
  const preview = useKbPreview(slug, selected);
  const decide = useKbDecision(tenantId);
  // The row leaves with the decision, so what was decided is said in a toast. Its name is held
  // because the list is read again, without it, before the toast is raised.
  const decidedName = useRef("");
  const decideFeedback = useActionFeedback(decide, {
    errorDisplay: "inline",
    successToast: (_data, vars) =>
      vars.decision === "approve"
        ? `${decidedName.current} approved. It is going live for every agent.`
        : `${decidedName.current} rejected.`,
  });
  // Approving puts these words in every agent's answers, so one nobody opened is asked about.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [approving, setApproving] = useState<KbSource | null>(null);
  const kbWrite = useAdminAccess("admin:tenants", "decide on this client's knowledge");
  // One mutation serves every row, so its state belongs only on the button that sent it.
  const statusFor = (sourceId: string, decision: string) =>
    decide.variables?.sourceId === sourceId && decide.variables.decision === decision
      ? decideFeedback.status
      : "idle";
  // Every other decision waits while one is in flight, the same row's other verdict too. The
  // reason is on the greyed button and not in a line beside it, which grew every row at once.
  const held = (sourceId: string, decision: string) =>
    decide.isPending && statusFor(sourceId, decision) !== "pending";
  const heldTitle = (sourceId: string, decision: string) =>
    held(sourceId, decision) ? "Waiting for the other decision to save." : undefined;
  const approve = (source: KbSource) => {
    decidedName.current = source.name;
    decide.mutate({ sourceId: source.id, decision: "approve" }, { onSuccess: () => setApproving(null) });
  };

  const { toast } = useToast();
  const left = decide.variables !== undefined && queue.data !== undefined && !queue.data.some((source) => source.id === decide.variables.sourceId);
  useLanded(decide.error, left, () => {
    toast({ kind: "info", title: `${decidedName.current} is not waiting any more`, description: "It was decided." });
    if (decide.variables) setRejectReason(decide.variables.sourceId, "");
    decide.reset();
    setApproving(null);
    setRejecting(null);
  });

  return (
    <RowParts>
        {decide.error && !approving && rejecting !== decide.variables?.sourceId && (
          <Panel>
            <ProblemNotice error={decide.error} />
          </Panel>
        )}

        <div>
          {kbWrite.reason && (
            <div className="mb-3">
              <RestrictionNote reason={kbWrite.reason} />
            </div>
          )}
          {queue.error && !queue.data ? (
            /* Never an empty queue on a failed read: "nothing is waiting" is a claim about
               this client's work, and an expired token is not evidence for it. */
            <ProblemNotice what="The knowledge queue did not load." error={queue.error} onRetry={() => queue.refetch()} />
          ) : queue.isLoading ? (
            <Skeleton rows={3} />
          ) : !queue.data ? (
            /* A paused query (offline) is neither loading nor failed and leaves `data`
               undefined, so `queue.data?.length` would fall through to "Nothing awaiting
               approval" — a claim about this client's work made from a read that never
               arrived. Refuse instead, the way the preview branch below already does. */
            <ProblemNotice
              what="The knowledge queue did not load."
              error={new Error("No answer came back.")}
              onRetry={() => queue.refetch()}
            />
          ) : queue.data.length ? (
            <ul className={HAIRLINE_LIST}>
              {queue.data.map((source) => (
                <li key={source.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-body font-semibold text-ink">
                        {source.name} <span className="text-meta font-normal text-ink-muted">v{source.version}</span>
                      </p>
                      <p className="text-meta text-ink-muted">
                        {formatCountOf(source.chunks, "part")} · {wordsFor(SOURCE_KIND, source.kind)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      {/* Preview is a READ and stays available to anyone who reached this
                          screen — refusing to show what is queued would make an operator
                          without the decision permission unable to even brief the one who
                          has it. */}
                      <button
                        type="button"
                        className={TEXT_ACTION}
                        aria-expanded={selected === source.id}
                        aria-label={`${selected === source.id ? "Hide" : "Preview"} ${source.name}`}
                        onClick={() => {
                          setSelected(selected === source.id ? null : source.id);
                          setOpened((current) => new Set(current).add(source.id));
                        }}
                      >
                        {selected === source.id ? "Hide" : "Preview"}
                      </button>
                      {/* Reject is a two-stage act (the ops/dnc pattern): this quiet
                          button only OPENS the confirmation below — nothing is sent until
                          the operator has written why and pressed the rose submit there. */}
                      <ActionButton
                        variant="secondary-sm"
                        aria-expanded={rejecting === source.id}
                        aria-label={`Reject ${source.name}…`}
                        title={heldTitle(source.id, "reject")}
                        disabled={decide.isPending || !kbWrite.allowed}
                        onClick={() => {
                          resetIfSettled(decide);
                          setRejecting(rejecting === source.id ? null : source.id);
                        }}
                      >
                        Reject…
                      </ActionButton>
                      <ActionButton
                        variant="secondary-sm"
                        status={statusFor(source.id, "approve")}
                        successLabel="Approved"
                        aria-label={`Approve ${source.name}`}
                        title={heldTitle(source.id, "approve")}
                        disabled={!kbWrite.allowed || held(source.id, "approve")}
                        onClick={() => (opened.has(source.id) ? approve(source) : setApproving(source))}
                      >
                        Approve
                      </ActionButton>
                    </div>
                  </div>
                  {rejecting === source.id && (
                    <form
                      className="mt-3 max-w-xl space-y-3 border-l-2 border-danger pl-3"
                      noValidate
                      onSubmit={(event) => {
                        event.preventDefault();
                        decidedName.current = source.name;
                        decide.mutate(
                          { sourceId: source.id, decision: "reject", reason: rejectReason.trim() },
                          {
                            onSuccess: () => {
                              setRejecting(null);
                              setRejectReason(source.id, "");
                            },
                          },
                        );
                      }}
                    >
                      <p className="text-body font-semibold text-danger">
                        Rejecting {source.name} v{source.version}
                      </p>
                      <p className="text-body text-ink">
                        It stays out of the agents&apos; answers, and the reason below is recorded
                        on the document permanently: a repeat rejection does not rewrite it.
                      </p>
                      <label className="block">
                        <span className={FIELD_LABEL}>Why it cannot be used</span>
                        <textarea
                          rows={2}
                          maxLength={500}
                          value={rejectReason}
                          disabled={!kbWrite.allowed}
                          onChange={(event) => setRejectReason(source.id, event.target.value)}
                          className={FIELD}
                          /* The example asks for something the client can do: knowledge is sent as
                             text, and there is no file for them to upload. */
                          placeholder="These prices are last year's. Send us the new ones."
                        />
                      </label>
                      {decide.variables?.sourceId === source.id && <ProblemNotice error={decide.error} />}
                      <div className="flex flex-wrap items-center gap-2">
                        <ActionButton
                          type="submit"
                          variant="danger"
                          status={statusFor(source.id, "reject")}
                          pendingLabel="Rejecting…"
                          successLabel="Rejected"
                          title={heldTitle(source.id, "reject")}
                          disabled={
                            !kbWrite.allowed || rejectReason.trim().length < 3 || held(source.id, "reject")
                          }
                        >
                          Reject this document
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          disabled={decide.isPending}
                          onClick={() => {
                            setRejecting(null);
                            setRejectReason(source.id, "");
                          }}
                        >
                          Cancel
                        </ActionButton>
                        {rejectReason.trim().length < 3 && (
                          <span className="text-meta text-ink-muted">Write the reason in your own words first.</span>
                        )}
                      </div>
                    </form>
                  )}
                  {selected === source.id && (
                    <div className="mt-3 space-y-2">
                      {preview.error ? (
                        <ProblemNotice what="The preview did not load." error={preview.error} onRetry={() => preview.refetch()} />
                      ) : preview.isLoading ? (
                        <Skeleton rows={2} />
                      ) : !preview.data ? (
                        /* A paused query (offline) is neither loading nor failed, and
                           `?? []` below would have shown an operator an EMPTY source and
                           invited them to approve it on that evidence. */
                        <ProblemNotice
                          what="The preview did not load."
                          error={new Error("No answer came back.")}
                          onRetry={() => preview.refetch()}
                        />
                      ) : (
                        /* Part by part, because part by part is how it is retrieved and read aloud. */
                        <ol className="list-decimal space-y-2 border-l-2 border-line pl-8 text-body text-ink marker:text-ink-faint">
                          {preview.data.map((chunk) => (
                            <li key={chunk.idx} className="[overflow-wrap:anywhere]">
                              {chunk.content}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState message="Nothing awaiting approval." />
          )}
        </div>

        {approving && (
          <ConfirmDialog
            title={`Approve ${approving.name}?`}
            confirmLabel="Approve"
            pendingLabel="Approving…"
            tone="primary"
            status={statusFor(approving.id, "approve")}
            error={decide.error}
            onCancel={() => setApproving(null)}
            onConfirm={() => approve(approving)}
          >
            You have not opened its preview. Every agent of this client will use these words in its
            answers.
          </ConfirmDialog>
        )}

        {/* What was approved and is not live yet. No button: approving queued the publish
            and the knowledge sweep retries one that did not take (D-951).
            §52: while the approved list is in flight, failed, or paused offline,
            `goingLive` is `[]` — the `?? []` above cannot tell "not answered yet" from "the
            server says none" — so each of those states is drawn rather than left as an
            empty panel. Once the server has said there are none, there is nothing to show. */}
        {approvedQueue.isLoading ? (
          <Section panel headingLevel={3} title="Going live">
            <Skeleton rows={2} />
          </Section>
        ) : approvedQueue.error || !approvedQueue.data ? (
          <Section panel headingLevel={3} title="Going live">
            <ProblemNotice
              what="The approved knowledge did not load."
              error={approvedQueue.error ?? new Error("No answer came back.")}
              onRetry={() => approvedQueue.refetch()}
            />
          </Section>
        ) : goingLive.length > 0 ? (
          <Section panel headingLevel={3} title="Going live">
            <p className="text-meta text-ink-muted">
              Approved. These reach every agent of this client on their own. Nothing to
              press.
            </p>
            <ul className={`mt-3 ${HAIRLINE_LIST}`}>
              {goingLive.map((source) => (
                <li key={source.id} className="flex flex-wrap items-center gap-2 py-2.5 text-body">
                  <span className="font-emphasis text-ink">{source.name}</span>
                  <span className="text-meta text-ink-muted">
                    v{source.version} · {formatCountOf(source.chunks, "part")}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
    </RowParts>
  );
}
