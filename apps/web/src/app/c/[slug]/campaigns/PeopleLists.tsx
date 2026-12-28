"use client";

import { ClipboardPaste, FileText, Image as Picture, Sheet, Upload, UserPlus, Users, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import type { MenuItem } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { PageMenu } from "@/components/console/listTools";
import { StatusPill } from "@/components/console/statusPill";
import { SheetChooser } from "@/components/sheetChooser";
import {
  FIELD,
  FIELD_LABEL,
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  QUIET_ICON_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
} from "@/components/ui";
import { useAddContacts } from "@/lib/api/campaigns";
import {
  useAddList,
  useContactLists,
  useRemoveList,
  type ContactList,
  type NewList,
} from "@/lib/api/contactLists";
import { useLeadsUnderLens } from "@/lib/api/leads";
import { useStageLabel } from "@/lib/api/leadStages";
import { useClientRealm } from "@/lib/api/session";
import type { Place } from "@/lib/places";
import { formatISTDayShort } from "@/lib/istTime";
import { isPhoto } from "@/lib/shrinkPhoto";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { STATUSES } from "../leads/StatusSelect";

const ACCEPT =
  ".xlsx,.csv,.tsv,.txt,.pdf,.docx,.jpg,.jpeg,.png,.webp,.heic,.heif,text/csv,application/pdf,image/*";
/** The server's own bound on one request (`list_routes.LIST_MAX_BYTES`). */
const MAX_MB = 20;
/** Pictures one list may be made of (`document_ingest.MAX_OCR_IMAGES`). */
const MAX_PHOTOS = 20;

/** Photos picked together are the pages of one register; every other file is a list of its own. */
export function asLists(files: File[]): NewList[] {
  const photos = files.filter((file) => isPhoto(file) || /\.(webp|heic|heif)$/i.test(file.name));
  const lists: NewList[] = files.filter((file) => !photos.includes(file)).map((file) => ({ from: "files", files: [file] }));
  for (let at = 0; at < photos.length; at += MAX_PHOTOS) lists.push({ from: "files", files: photos.slice(at, at + MAX_PHOTOS) });
  return lists;
}

type Way = "paste" | "sheet" | "leads" | "one";
const WAYS: readonly { way: Way; label: string; icon: LucideIcon }[] = [
  { way: "paste", label: "Paste", icon: ClipboardPaste },
  { way: "sheet", label: "Google Sheet", icon: Sheet },
  { way: "leads", label: "From my leads", icon: Users },
  { way: "one", label: "One person", icon: UserPlus },
];
const OPEN_WAY = `${SECONDARY_BUTTON_SM} border-brand-strong! bg-brand-soft! text-brand-strong!`;

/**
 * ADD LISTS OF PEOPLE to a campaign, however they were kept (founder, 28 Dec 2026): files dropped
 * several at once, a paste, a Google Sheet, the account's own leads, or one person. Each becomes a
 * list under this, kept on the server, to be checked and added.
 */
export function AddLists({ campaignId, canWrite, refusal }: { campaignId: string; canWrite: boolean; refusal: string | undefined }) {
  const { session } = useClientRealm();
  const add = useAddList(session, campaignId);
  const [way, setWay] = useState<Way | null>(null);
  const [sending, setSending] = useState<{ done: number; of: number } | null>(null);
  const [failed, setFailed] = useState<unknown[]>([]);
  const [tooBig, setTooBig] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ids = useId();
  const disabled = !canWrite || sending !== null;

  // One after another: a phone on a slow line finishes each file rather than starting them all, and
  // one refused file does not take the others with it.
  const send = async (chosen: File[]) => {
    if (chosen.length === 0 || disabled) return;
    // Said before it is sent: a phone would spend minutes on a file that cannot be taken. A photo is
    // made smaller on its way (`shrinkPhoto`).
    const files = chosen.filter((file) => isPhoto(file) || file.size <= MAX_MB * 1024 * 1024);
    setTooBig(chosen.filter((file) => !files.includes(file)).map((file) => file.name));
    const lists = asLists(files);
    const refused: unknown[] = [];
    setFailed([]);
    for (const [done, list] of lists.entries()) {
      setSending({ done, of: lists.length });
      try {
        await add.mutateAsync(list);
      } catch (error) {
        refused.push(error);
      }
    }
    setSending(null);
    setFailed(refused);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void send(Array.from(event.dataTransfer.files));
  };

  return (
    <div className="space-y-3">
      <label
        title={refusal}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
        className={`flex items-center gap-4 rounded-card border border-dashed p-4 transition-colors duration-(--duration-fast) has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 max-sm:flex-col max-sm:items-stretch sm:p-5 ${
          dragging ? "border-brand bg-brand-soft" : "border-brand/40 bg-brand/[0.04]"
        } ${disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
      >
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          disabled={disabled}
          className="sr-only"
          aria-labelledby={`${ids}-title`}
          aria-describedby={`${ids}-hint`}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void send(files);
          }}
        />
        <span className="flex min-w-0 flex-1 items-center gap-4">
          <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface text-brand-strong">
            <Upload className="size-5" />
          </span>
          <span className="min-w-0">
            <span id={`${ids}-title`} className="block text-heading text-ink">
              <span className="touch:hidden">Drop your lists here</span>
              <span className="hidden touch:inline">Add your lists</span>
            </span>
            <span id={`${ids}-hint`} className="block text-meta text-ink-muted">
              Excel, CSV, PDF, Word or photos. Add many at once.
            </span>
          </span>
        </span>
        <span aria-hidden className={`${PRIMARY_BUTTON} pointer-events-none`}>
          Choose files
        </span>
      </label>
      {sending && (
        <p role="status" className="text-meta text-ink-muted">
          Sending {sending.of > 1 ? `${sending.done + 1} of ${sending.of}…` : "your file…"}
        </p>
      )}
      {tooBig.map((name) => (
        <p key={name} role="alert" className="text-meta text-danger">
          {name} is over {MAX_MB} MB. Split it into smaller files.
        </p>
      ))}
      {failed.map((error, index) => (
        <ProblemNotice key={index} error={error} />
      ))}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Other ways to add people">
        {WAYS.map(({ way: one, label, icon: Icon }) => (
          <button
            key={one}
            type="button"
            aria-expanded={way === one}
            disabled={!canWrite}
            title={refusal}
            onClick={() => setWay(way === one ? null : one)}
            className={way === one ? OPEN_WAY : SECONDARY_BUTTON_SM}
          >
            <Icon aria-hidden className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>
      {way === "paste" && <PasteList add={add} onDone={() => setWay(null)} />}
      {way === "sheet" && <SheetList add={add} onDone={() => setWay(null)} />}
      {way === "leads" && <LeadsList add={add} onDone={() => setWay(null)} />}
      {way === "one" && <OnePerson campaignId={campaignId} />}
    </div>
  );
}

type AddsList = ReturnType<typeof useAddList>;

/** The box one of the other ways opens under its button. */
function WayBox({ children }: { children: ReactNode }) {
  return <div className="settings-enter space-y-3 rounded-card bg-app p-4">{children}</div>;
}

function useThisWay(add: AddsList, onDone: () => void) {
  const [asked, setAsked] = useState(false);
  const onePress = useOnePress();
  const run = (list: NewList) =>
    onePress((release) => {
      setAsked(true);
      add.mutate(list, { onSuccess: onDone, onSettled: release });
    });
  return { run, busy: asked && add.isPending, error: asked ? add.error : null };
}

function PasteList({ add, onDone }: { add: AddsList; onDone: () => void }) {
  const [text, setText] = useState("");
  const way = useThisWay(add, onDone);
  useUnsavedGuard(text.trim() !== "");
  return (
    <WayBox>
      <label className="block">
        <span className={FIELD_LABEL}>Names and numbers</span>
        <textarea
          rows={5}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={"Ravi 98765 43210\nPadma, 91234 56789"}
          className={FIELD}
        />
      </label>
      {way.error && <ProblemNotice error={way.error} />}
      <ActionButton
        variant="secondary"
        disabled={text.trim() === ""}
        status={way.busy ? "pending" : "idle"}
        pendingLabel="Reading"
        onClick={() => way.run({ from: "paste", text })}
      >
        Add this list
      </ActionButton>
    </WayBox>
  );
}

function SheetList({ add, onDone }: { add: AddsList; onDone: () => void }) {
  const { session } = useClientRealm();
  const way = useThisWay(add, onDone);
  return (
    <WayBox>
      <SheetChooser
        session={session}
        value={null}
        disabled={way.busy}
        onChange={(sheet) =>
          way.run({ from: "sheet", credentialId: sheet.credentialId, spreadsheetId: sheet.spreadsheetId, name: sheet.name })
        }
      />
      {way.busy && <p role="status" className="text-meta text-ink-muted">Reading your sheet…</p>}
      {way.error && <ProblemNotice error={way.error} />}
    </WayBox>
  );
}

function LeadsList({ add, onDone }: { add: AddsList; onDone: () => void }) {
  const { session } = useClientRealm();
  const way = useThisWay(add, onDone);
  const stageLabel = useStageLabel();
  const [stage, setStage] = useState("");
  const found = useLeadsUnderLens(session, stage ? { status: stage } : {}, { limit: 1, offset: 0 });
  const total = found.data?.total;
  const settled = total !== undefined && !found.isPlaceholderData;
  return (
    <WayBox>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-0 flex-1 basis-48 sm:max-w-64">
          <span className={FIELD_LABEL}>Which leads</span>
          <select className={FIELD} value={stage} onChange={(event) => setStage(event.target.value)}>
            <option value="">Everybody</option>
            {STATUSES.map((one) => (
              <option key={one} value={one}>
                {stageLabel(one)}
              </option>
            ))}
          </select>
        </label>
        <ActionButton
          variant="secondary"
          disabled={!settled || total === 0}
          status={way.busy ? "pending" : "idle"}
          pendingLabel="Adding"
          onClick={() => way.run({ from: "leads", status: stage || null, name: stage ? `${stageLabel(stage)} leads` : "My leads" })}
        >
          {settled ? (total === 1 ? "Use 1 lead" : `Use ${formatCount(total)} leads`) : "Counting"}
        </ActionButton>
      </div>
      {found.error && <ProblemNotice what="Your leads did not load." error={found.error} onRetry={() => void found.refetch()} />}
      {way.error && <ProblemNotice error={way.error} />}
    </WayBox>
  );
}

/** One person, straight onto the campaign: there is nothing to check in a list of one. */
function OnePerson({ campaignId }: { campaignId: string }) {
  const { session } = useClientRealm();
  const add = useAddContacts(session, campaignId);
  const feedback = useActionFeedback(add, { errorDisplay: "inline" });
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  useUnsavedGuard(phone.trim() !== "" || name.trim() !== "");
  const result = add.data;
  const said =
    result && phone === ""
      ? result.added
        ? "Added."
        : result.duplicate
          ? "Already on this campaign."
          : "We can't call that number. Check it has all ten digits."
      : null;
  return (
    <form
      noValidate
      className="settings-enter space-y-3 rounded-card bg-app p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (phone.trim() === "" || add.isPending) return;
        add.mutate([{ phone: phone.trim(), ...(name.trim() ? { name: name.trim() } : {}) }], {
          onSuccess: () => {
            setPhone("");
            setName("");
          },
        });
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-0 flex-1 basis-40">
          <span className={FIELD_LABEL}>Phone</span>
          <input className={FIELD} type="tel" inputMode="tel" autoComplete="off" value={phone} placeholder="98765 43210" onChange={(event) => setPhone(event.target.value)} />
        </label>
        <label className="block min-w-0 flex-1 basis-40">
          <span className={FIELD_LABEL}>Name (optional)</span>
          <input className={FIELD} autoComplete="off" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        </label>
        <ActionButton type="submit" variant="secondary" disabled={phone.trim() === ""} status={feedback.status} pendingLabel="Adding" successLabel="Added">
          Add person
        </ActionButton>
      </div>
      {said && <p role="status" className="text-meta text-ink-muted">{said}</p>}
      {add.error && <ProblemNotice error={add.error} />}
    </form>
  );
}

const LOOK: Record<ContactList["source"], { icon: LucideIcon; place: Place }> = {
  file: { icon: FileText, place: "green" },
  photos: { icon: Picture, place: "sunrise" },
  paste: { icon: ClipboardPaste, place: "sea" },
  sheet: { icon: Sheet, place: "evening" },
  leads: { icon: Users, place: "festival" },
};

/** The coloured square a list wears, here and on its own page. */
export function ListMark({ source }: { source: ContactList["source"] }) {
  const { icon: Icon, place } = LOOK[source];
  return (
    <span aria-hidden data-place={place} className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-(--place-tint) text-(--place)">
      <Icon className="size-5" />
    </span>
  );
}

const people = (count: number) => (count === 1 ? "1 person" : `${formatCount(count)} people`);

/** One line on where a list has got to. */
export function listLine(list: ContactList): string {
  if (list.state === "reading") {
    return list.pages && list.pages > 1
      ? `Reading page ${Math.min((list.pages_read ?? 0) + 1, list.pages)} of ${list.pages}`
      : "Reading";
  }
  if (list.state === "failed") return list.detail ?? "We could not read it.";
  const waiting = [
    list.ready > 0 ? `${formatCount(list.ready)} ready` : null,
    list.fix > 0 ? `${formatCount(list.fix)} to fix` : null,
  ].filter((part) => part !== null);
  if (list.added_at) return [`${people(list.added)} added on ${formatISTDayShort(list.added_at)}`, ...waiting].join(", ");
  return [`${formatCount(list.rows_read)} ${list.rows_read === 1 ? "row" : "rows"}`, ...waiting].join(", ");
}

/** The lists given to this campaign, newest first: check one, or take it off again. */
export function YourLists({
  campaignId,
  canWrite,
  refusal,
  onOpen,
  onShowPeople,
}: {
  campaignId: string;
  canWrite: boolean;
  refusal: string | undefined;
  onOpen: (listId: string) => void;
  onShowPeople: (listId: string) => void;
}) {
  const { session } = useClientRealm();
  const held = useContactLists(session, campaignId);
  const remove = useRemoveList(session, campaignId);
  const removing = useActionFeedback(remove, { errorDisplay: "inline", successToast: "List removed" });
  const [asking, setAsking] = useState<{ list: ContactList; people: boolean } | null>(null);
  useEffect(() => {
    if (removing.status === "success") setAsking(null);
  }, [removing.status]);

  if (held.isPending) return <Skeleton rows={2} label="Loading your lists" />;
  if (held.isError) return <ProblemNotice what="Your lists did not load." error={held.error} onRetry={() => void held.refetch()} />;
  if (held.data.lists.length === 0) return <p className="text-body text-ink-muted">No lists yet.</p>;

  const menu = (list: ContactList): MenuItem[] => [
    ...(list.state === "ready" ? [{ id: "open", label: "Open list", onSelect: () => onOpen(list.id) }] : []),
    ...(list.added > 0 ? [{ id: "people", label: "See its people", onSelect: () => onShowPeople(list.id) }] : []),
    {
      id: "remove",
      label: "Remove list",
      tone: "danger" as const,
      separated: true,
      disabled: !canWrite,
      hint: canWrite ? undefined : refusal,
      onSelect: () => setAsking({ list, people: false }),
    },
  ];

  return (
    <>
      <ul aria-label="Your lists" className="divide-y divide-line overflow-hidden rounded-card border border-line">
        {held.data.lists.map((list) => {
          const waits = list.state === "ready" && list.ready + list.fix > 0;
          return (
            <li key={list.id} className="flex items-center gap-x-3 gap-y-3 px-3 py-3 max-sm:flex-wrap sm:gap-x-4 sm:px-4">
              <ListMark source={list.source} />
              <div className="min-w-0 flex-1 max-sm:basis-1/2">
                <p className="text-body font-emphasis text-ink [overflow-wrap:anywhere]">{list.name}</p>
                <p className={`text-meta tabular-nums ${list.state === "failed" ? "text-danger" : "text-ink-muted"}`}>{listLine(list)}</p>
                {list.state === "reading" && <ReadingBar pages={list.pages ?? null} read={list.pages_read ?? null} name={list.name} />}
              </div>
              {waits ? (
                // Under the name on a phone, where beside it the name was three words tall.
                <button type="button" className={`${PRIMARY_BUTTON_SM} max-sm:order-last max-sm:w-full`} aria-label={`Check list ${list.name}`} onClick={() => onOpen(list.id)}>
                  Check list
                </button>
              ) : list.state === "ready" && list.added > 0 ? (
                <span className="max-sm:hidden">
                  <StatusPill tone="ok">Added</StatusPill>
                </span>
              ) : null}
              {list.state === "ready" ? (
                <PageMenu label={`More for ${list.name}`} items={menu(list)} />
              ) : (
                <button
                  type="button"
                  className={`press ${QUIET_ICON_BUTTON}`}
                  aria-label={`Remove ${list.name}`}
                  disabled={!canWrite}
                  title={refusal}
                  onClick={() => setAsking({ list, people: false })}
                >
                  <X aria-hidden className="h-4 w-4" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {asking && (
        <ConfirmDialog
          title={`Remove ${asking.list.name}?`}
          confirmLabel="Remove list"
          pendingLabel="Removing"
          status={removing.status}
          error={remove.error}
          onCancel={() => setAsking(null)}
          onConfirm={() => remove.mutate({ listId: asking.list.id, people: asking.people })}
        >
          <p>
            {asking.list.added > 0
              ? `${people(asking.list.added)} from it stay on the campaign.`
              : "Nobody from it is on the campaign."}
          </p>
          {asking.list.added > 0 && (
            <label className="mt-3 flex items-start gap-2 text-body text-ink">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-brand-strong"
                checked={asking.people}
                onChange={(event) => setAsking({ ...asking, people: event.target.checked })}
              />
              Also remove its people who have not been called
            </label>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

/** A file is read in one step nobody can measure; pictures are read one after another. */
function ReadingBar({ pages, read, name }: { pages: number | null; read: number | null; name: string }) {
  const share = pages ? (read ?? 0) / pages : null;
  return (
    <span
      role="progressbar"
      aria-label={`Reading ${name}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={share === null ? undefined : Math.round(share * 100)}
      className="mt-2 block h-1.5 max-w-60 overflow-hidden rounded-full bg-ink/10"
    >
      <span
        className={`block h-full origin-left rounded-full bg-success transition-transform duration-(--duration-slow) ease-out ${share === null ? "motion-safe:animate-pulse" : ""}`}
        style={{ transform: `scaleX(${share === null ? 0.4 : Math.max(0.06, share)})` }}
      />
    </span>
  );
}
