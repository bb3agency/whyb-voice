"use client";

import { useId, useState } from "react";
import { Plus } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { lastCallWords } from "@/app/admin/lastCall";
import { BESIDE_TABS, ROW_END, ROW_LINE, ROW_LIST, ROW_WORDS, RowsFoot } from "@/app/admin/ops/OpenRow";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { StatusPill } from "@/components/admin/kit";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Drawer } from "@/components/console/drawer";
import { InfoTip } from "@/components/console/infoTip";
import { LeaveDraftDialog } from "@/components/admin/leaveDraft";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import {
  MAX_ANNOUNCEMENTS,
  FIRST_ANNOUNCEMENTS,
  useAdminAnnouncements,
  useCreateAnnouncement,
  useEndAnnouncement,
  useUpdateAnnouncement,
  type AdminAnnouncement,
} from "@/lib/api/announcements";

import { AnnouncementForm } from "./AnnouncementForm";
import {
  EMPTY_DRAFT,
  TONE_OPTIONS,
  audienceLabel,
  createInput,
  draftFrom,
  updateInput,
  validateDraft,
  type AnnouncementDraft,
} from "./announcementDraft";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { ReadFailure } from "@/components/admin/readFailure";
import { useToast } from "@/components/arc/toast";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";
import { useMadeRow } from "@/lib/useMadeRow";

const STATE: Record<AdminAnnouncement["state"], { label: string; tone: NoticeTone }> = {
  showing: { label: "Showing now", tone: "ok" },
  scheduled: { label: "Scheduled", tone: "info" },
  finished: { label: "Finished", tone: "neutral" },
  ended: { label: "Ended early", tone: "neutral" },
};

type Editing = { mode: "create" } | { mode: "edit"; row: AdminAnnouncement };

/**
 * The announcement composer (D-869): what every client console shows in the strip above
 * its top bar. Current and scheduled announcements first; past ones on the second tab.
 * The server audits every create, change and end, so nothing here keeps its own log.
 */
export function AnnouncementsScreen() {
  const write = useAdminAccess("admin:tenants", "publish announcements to clients");
  const [view, setView] = useState<"current" | "past">("current");
  const [limit, setLimit] = useState(FIRST_ANNOUNCEMENTS);
  const list = useAdminAnnouncements(view === "past", limit);

  const create = useCreateAnnouncement();
  const update = useUpdateAnnouncement();
  const end = useEndAnnouncement();
  const createFeedback = useActionFeedback(create, {
    errorDisplay: "inline",
    successToast: (row) =>
      row.state === "scheduled" ? `Announcement scheduled for ${formatIST(row.starts_at)}` : "Announcement published",
    successDescription: (row) => `Shown to: ${audienceLabel(row)}.`,
  });
  const updateFeedback = useActionFeedback(update, {
    errorDisplay: "inline",
    successToast: "Announcement updated",
  });
  const endFeedback = useActionFeedback(end, {
    errorDisplay: "inline",
    successToast: (row) => (unseen(row) ? "Announcement called off" : "Announcement ended"),
    successDescription: (row) =>
      unseen(row) ? "No client will see it." : "Clients stop seeing it on their next page load.",
  });

  const [editing, setEditing] = useState<Editing | null>(null);
  const [original, setOriginal] = useState<AnnouncementDraft>(EMPTY_DRAFT);
  const [draft, setDraft] = useState<AnnouncementDraft>(EMPTY_DRAFT);
  const [attempts, setAttempts] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [ending, setEnding] = useState<AdminAnnouncement | null>(null);
  const calledOff = ending?.state === "scheduled";
  const formId = useId();
  const { toast } = useToast();
  // Published though the answer was lost: pressed again it would show clients the same thing twice.
  const beforeSending = useMadeRow(
    create.error,
    list.data?.items,
    (row) => row.message === create.variables?.message,
    () => {
      close();
      toast({ kind: "success", title: "Announcement published" });
    },
  );

  const open = (next: Editing) => {
    const start = next.mode === "edit" ? draftFrom(next.row) : EMPTY_DRAFT;
    resetIfSettled(create);
    resetIfSettled(update);
    setOriginal(start);
    setDraft(start);
    setAttempts(0);
    setEditing(next);
  };
  const close = () => {
    setLeaving(false);
    setEditing(null);
  };

  const errors = validateDraft(draft);
  const valid = Object.keys(errors).length === 0;
  const change = editing?.mode === "edit" ? updateInput(original, draft) : null;
  const unchanged = change !== null && Object.keys(change).length === 0;
  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  const saving = editing?.mode === "edit" ? updateFeedback : createFeedback;
  const refusal = editing?.mode === "edit" ? update.error : create.error;

  const submit = () => {
    if (!valid) setAttempts((before) => before + 1);
    if (!valid || saving.status === "pending" || !editing) return;
    if (editing.mode === "create") {
      beforeSending();
      create.mutate(createInput(draft), { onSuccess: close });
    } else if (change && !unchanged) {
      update.mutate({ id: editing.row.id, change }, { onSuccess: close });
    }
  };

  const rows = list.data?.items;
  return (
    // The choice of list is pulled up onto the row of tabs over the page, and stands against this box.
    <PageStack className="relative">
      <CampaignTop list />
      <PageTop
        actions={
          <button
            type="button"
            className={PRIMARY_BUTTON}
            disabled={!write.allowed}
            aria-label="New announcement"
            onClick={() => open({ mode: "create" })}
          >
            <Plus aria-hidden className="h-4 w-4" />
            {/* Beside the page's name on a phone, where there is room for one word. */}
            <span>
              New<span className="max-sm:hidden"> announcement</span>
            </span>
          </button>
        }
      />
      <RestrictionNote reason={write.reason} />

      <SegmentedControl
        fill
        label="Which announcements"
        value={view}
        onValueChange={(value) => {
          setLimit(FIRST_ANNOUNCEMENTS);
          setView(value as "current" | "past");
        }}
        options={[
          { value: "current", label: "Current" },
          { value: "past", label: "Past" },
        ]}
        className={BESIDE_TABS}
      />

      <div>
        {list.error ? (
          <Panel>
            <ReadFailure what="Announcements did not load." error={list.error} onRetry={() => void list.refetch()} />
          </Panel>
        ) : !rows ? (
          <Panel>
            <Skeleton rows={3} label="Loading announcements…" />
          </Panel>
        ) : rows.length === 0 ? (
          <Panel>
            {view === "current" ? (
              <EmptyState
                message="Nothing is being shown to clients."
                hint="It shows at the top of every client page."
                illustration={<EmptySketch rows={[{ title: "xxxxxxxxxxxxxxxxxxxxxxxx", meta: "xxxxxxxxxxxxx", pill: "xxxxxxx", tone: "brand" }]} />}
                action={
                  write.allowed ? (
                    <button type="button" className={SECONDARY_BUTTON} onClick={() => open({ mode: "create" })}>
                      New announcement
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <EmptyState message="No past announcements yet." hint="Announcements move here once they end." />
            )}
          </Panel>
        ) : (
          <ul aria-label="Announcements" className={ROW_LIST}>
            {rows.map((row) => (
              <AnnouncementRow
                key={row.id}
                row={row}
                canWrite={write.allowed}
                onEdit={() => open({ mode: "edit", row })}
                onEnd={() => {
                  resetIfSettled(end);
                  setEnding(row);
                }}
              />
            ))}
          </ul>
        )}
        {rows && list.data && rows.length > 0 ? (
          <RowsFoot>
            <p>
              {list.data.total > rows.length
                ? `The newest ${formatCount(rows.length)} of ${formatCount(list.data.total)} are shown.`
                : "Shown across the top of client consoles."}{" "}
              <InfoTip label="announcements">
                A one-line notice at the head of every client page: news, planned work, or something urgent.
              </InfoTip>
            </p>
            {list.data.total > rows.length && limit < MAX_ANNOUNCEMENTS ? (
              <button
                type="button"
                className={SECONDARY_BUTTON_SM}
                disabled={list.isPlaceholderData}
                onClick={() => setLimit(MAX_ANNOUNCEMENTS)}
              >
                {list.isPlaceholderData ? "Loading…" : "Show older"}
              </button>
            ) : null}
          </RowsFoot>
        ) : null}
      </div>

      <Drawer
        open={editing !== null}
        onClose={close}
        title={editing?.mode === "edit" ? "Change the announcement" : "New announcement"}
        description={
          editing?.mode === "edit" && editing.row.state === "showing"
            ? "Clients see the change on their next page load."
            : editing?.mode === "edit"
              ? "No client has seen it yet."
              : "Nothing is shown until you publish."
        }
        width="lg"
        dirty={dirty && saving.status !== "success"}
        busy={saving.status === "pending"}
        footer={
          <>
            {/* In the foot, with the button it answers: the end of this form is out of sight. */}
            {refusal ? (
              <div className="basis-full">
                <ProblemNotice error={refusal} />
              </div>
            ) : null}
            {editing?.mode === "edit" && unchanged ? (
              <span className="text-meta text-ink-muted">Nothing has changed yet.</span>
            ) : null}
            <ActionButton
              variant="secondary"
              disabled={saving.status === "pending"}
              onClick={() => (dirty ? setLeaving(true) : close())}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              form={formId}
              status={saving.status}
              disabled={!write.allowed || (editing?.mode === "edit" && unchanged)}
              pendingLabel={editing?.mode === "edit" ? "Saving…" : "Publishing…"}
              successLabel={editing?.mode === "edit" ? "Saved" : "Published"}
            >
              {editing?.mode === "edit"
                ? "Save changes"
                : draft.startsAt
                  ? "Schedule"
                  : "Publish now"}
            </ActionButton>
          </>
        }
      >
        <AnnouncementForm
          id={formId}
          draft={draft}
          onChange={setDraft}
          errors={errors}
          attempts={attempts}
          started={editing?.mode === "edit" && editing.row.state === "showing"}
          disabled={!write.allowed}
          onSubmit={submit}
        />
      </Drawer>
      {leaving ? <LeaveDraftDialog onStay={() => setLeaving(false)} onLeave={close} /> : null}

      {ending ? (
        <ConfirmDialog
          title={calledOff ? "Call off this announcement?" : "End this announcement now?"}
          confirmLabel={calledOff ? "Call it off" : "End it now"}
          pendingLabel={calledOff ? "Calling it off…" : "Ending…"}
          successLabel={calledOff ? "Called off" : "Ended"}
          cancelLabel={calledOff ? "Keep it" : "Keep it showing"}
          status={endFeedback.status}
          error={end.error}
          onCancel={() => setEnding(null)}
          onConfirm={() => end.mutate(ending.id, { onSuccess: () => setEnding(null) })}
        >
          <p className="break-words">
            “{shortened(ending.message)}” {calledOff ? "will not be shown to" : "stops showing to"}{" "}
            {ending.audience === "tenant" ? audienceLabel(ending) : audienceLabel(ending).toLowerCase()}. It cannot be
            {calledOff ? " scheduled" : " shown"} again.
          </p>
        </ConfirmDialog>
      ) : null}
    </PageStack>
  );
}

function AnnouncementRow({
  row,
  canWrite,
  onEdit,
  onEnd,
}: {
  row: AdminAnnouncement;
  canWrite: boolean;
  onEdit: () => void;
  onEnd: () => void;
}) {
  // The API is released apart from this page, so a state may be newer than the table above.
  const state = lookup(STATE, row.state) ?? { label: plainWords(row.state), tone: "neutral" as const };
  const tone = TONE_OPTIONS.find((option) => option.value === row.tone);
  const live = row.state === "showing" || row.state === "scheduled";
  const until = row.state === "ended" ? row.ended_at : row.ends_at;
  const everyone = row.audience === "all";
  return (
    <li className={ROW_LINE}>
      <div className={ROW_WORDS}>
        <p className="min-w-0 break-words text-body font-semibold text-ink max-sm:basis-full sm:flex-1">{row.headline ? `${row.headline}: ` : ""}{row.message}</p>
        {/* Who sees it, unless it is everybody. */}
        {everyone ? null : <span className="min-w-0 text-body text-ink-muted [overflow-wrap:anywhere]">{audienceLabel(row)}</span>}
        <StatusPill tone={state.tone}>{state.label}</StatusPill>
        <span className={`${ROW_END} flex items-center justify-end gap-1 max-sm:ml-auto sm:w-36`}>
          {whenWords(row, until)}
          <InfoTip label="this announcement" align="end">
            <p>
              {tone?.label ?? plainWords(row.tone)} for{" "}
              {row.audience === "tenant" ? audienceLabel(row) : audienceLabel(row).toLowerCase()}.
            </p>
            <p>{`${formatIST(row.starts_at)} to ${until ? formatIST(until) : "when it is ended"}, India time.`}</p>
            {row.link_url ? (
              <p className="break-all">
                Link: {row.link_label ? `${row.link_label} → ` : ""}
                {row.link_url}
              </p>
            ) : null}
          </InfoTip>
        </span>
      </div>
      {live && canWrite ? (
        <RowMenu
          label={`the announcement “${shortened(row.message)}”`}
          items={[
            { id: "edit", label: "Change", onSelect: onEdit },
            { id: "end", label: row.state === "scheduled" ? "Call it off" : "End now", tone: "danger", onSelect: onEnd, separated: true },
          ]}
        />
      ) : (
        // Its place, so that the days stand one under another.
        <span aria-hidden className="w-6 shrink-0 max-sm:hidden" />
      )}
    </li>
  );
}

/** The one day that matters to it now: when it goes, when it comes, or when it went. */
function whenWords(row: AdminAnnouncement, until: string | null | undefined): string {
  if (row.state === "scheduled") return `From ${lastCallWords(row.starts_at)}`;
  if (row.state === "showing") return until ? `Until ${lastCallWords(until)}` : "Until ended";
  return until ? `Ended ${lastCallWords(until)}` : "Ended";
}

/** Taken down before its start, so nobody was shown it. */
function unseen(row: AdminAnnouncement): boolean {
  return Date.parse(row.starts_at) > Date.now();
}

function shortened(message: string): string {
  return message.length > 60 ? `${message.slice(0, 60).trimEnd()}…` : message;
}
