"use client";

import { ArrowLeft, Download, Pencil } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SearchField } from "@/components/arc/search-field";
import { EmptyState } from "@/components/console/emptyState";
import { TEXT_ACTION } from "@/components/console/section";
import { Pagination } from "@/components/interior/pagination";
import {
  FIELD_INLINE,
  FIELD_LABEL,
  FilterChip,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  QUIET_ICON_BUTTON,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  ScrollRegion,
  Skeleton,
  formatCount,
  formatPhone,
} from "@/components/ui";
import {
  useAddPeopleFromList,
  useChangeList,
  useDownloadCleanList,
  useFixRow,
  useListPage,
  type LeftOutReason,
  type ListPage,
  type ListPerson,
  type ListPlace,
  type RowFix,
} from "@/lib/api/contactLists";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { asciiDigits } from "@/lib/phoneNumber";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import type { ColumnRole } from "./contactList";
import { ListMark } from "./PeopleLists";

const PAGE = 50;
const ROLES: readonly ColumnRole[] = ["phone", "name", "detail", "skip"];
/** What a column holds. "Skip", not "Leave out": here people are left out. */
const ROLE_WORDS: Readonly<Record<ColumnRole, string>> = { phone: "Phone", name: "Name", detail: "Tell the agent", skip: "Skip" };
const PLACES: readonly { place: ListPlace; label: string }[] = [
  { place: "ready", label: "Ready" },
  { place: "fix", label: "To fix" },
  { place: "left_out", label: "Left out" },
];
const REASON: Record<LeftOutReason, string> = {
  twice: "Twice in this list",
  on_campaign: "Already on this campaign",
  do_not_call: "Asked not to be called",
  no_number: "No phone number",
  outside_india: "Outside India",
  you: "Left out by you",
};
const PROBLEM: Record<NonNullable<ListPerson["problem"]>, string> = {
  two: "Two mobile numbers",
  landline: "Landline",
  foreign: "Outside India",
  letter: "A letter in the number",
  cut: "Excel cut this number short",
  short: "A digit is missing",
  long: "Too many digits",
  none: "No phone number",
  name_long: "The name is too long",
  detail_long: "A detail is too long",
};

/** The number as people here say it: ten digits, the country code only where it is not ours. */
const spoken = (e164: string) => formatPhone(e164).replace(/^\+91 /, "");

/** What the file had, where it was not already the number shown. */
function wasWritten(person: ListPerson): string | null {
  const written = person.written.trim();
  if (written === "" || person.phone_e164 === null) return null;
  return written.replace(/\s/g, "") === person.phone_e164.replace("+91", "") ? null : written;
}

/**
 * ONE LIST, CHECKED (founder, 28 Dec 2026): who is ready, whose number needs putting right, and who
 * is left out and why. What each column holds is chosen over the rows themselves. Nobody is on the
 * campaign until Add is pressed; the ones still to fix stay here.
 */
export function ListCheck({
  campaignId,
  listId,
  canWrite,
  refusal,
  onBack,
}: {
  campaignId: string;
  listId: string;
  canWrite: boolean;
  refusal: string | undefined;
  onBack: () => void;
}) {
  const { session } = useClientRealm();
  const [place, setPlace] = useState<ListPlace>("ready");
  const [reason, setReason] = useState<LeftOutReason | undefined>();
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const found = useListPage(session, campaignId, listId, { place, reason, search, page, pageSize: PAGE });
  const add = useAddPeopleFromList(session, campaignId, listId);
  const adding = useActionFeedback(add, {
    errorDisplay: "inline",
    successToast: (out) => (out.added === 1 ? "1 person added" : `${formatCount(out.added)} people added`),
  });
  const file = useDownloadCleanList(session, campaignId, listId);
  const filing = useActionFeedback(file, { successToast: "Your clean list is downloaded" });
  const mayTake = useWriteAccess(session, "calls:read_raw", "download people");
  const data = found.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  useEffect(() => {
    if (!found.isPlaceholderData && data && page > pages) setPage(pages);
  }, [data, found.isPlaceholderData, page, pages]);

  const go = (next: ListPlace, why?: LeftOutReason) => {
    setPlace(next);
    setReason(why);
    setPage(1);
  };
  const back = (
    <button type="button" onClick={onBack} className={`${TEXT_ACTION} -ml-2`}>
      <ArrowLeft aria-hidden className="h-4 w-4" />
      Your lists
    </button>
  );
  if (found.isPending) {
    return (
      <div className="space-y-3">
        {back}
        <Skeleton rows={5} label="Loading this list" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-3">
        {back}
        <ProblemNotice what="This list did not load." error={found.error} onRetry={() => void found.refetch()} />
      </div>
    );
  }
  const { about } = data;
  const counts: Record<ListPlace, number> = { ready: about.ready, fix: about.fix, left_out: about.left_out };
  const showReasons = place === "left_out" && reason === undefined && search === "";
  return (
    <div className="space-y-4">
      {back}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <ListMark source={about.source} />
          <div className="min-w-0">
            <h4 className="text-heading text-ink [overflow-wrap:anywhere]">{about.name}</h4>
            <p className="text-meta text-ink-muted">{readFrom(about)}</p>
          </div>
        </div>
        {about.ready > 0 && (
          <ActionButton
            variant="secondary"
            status={filing.status}
            pendingLabel="Downloading"
            successLabel="Downloaded"
            disabled={!mayTake.allowed}
            title={mayTake.reason ?? undefined}
            onClick={() => file.mutate()}
          >
            <Download aria-hidden className="h-4 w-4" />
            Download clean list
          </ActionButton>
        )}
      </div>
      {about.detail && <p className="text-meta text-ink-muted">{about.detail}</p>}
      {about.source === "photos" && (
        <p className="text-meta text-ink-muted">Read from a photo. Check the numbers before you add them.</p>
      )}
      <Shares counts={counts} />
      <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
        {PLACES.map((one) => (
          <FilterChip key={one.place} label={one.label} count={counts[one.place]} active={place === one.place} onClick={() => go(one.place)} />
        ))}
      </div>
      {reason && (
        <button type="button" onClick={() => go("left_out")} className={`${TEXT_ACTION} -ml-2`}>
          <ArrowLeft aria-hidden className="h-4 w-4" />
          {REASON[reason]}
        </button>
      )}
      {(counts[place] > PAGE || search !== "") && !showReasons && (
        <SearchField
          label="Search this list"
          hideLabel
          placeholder="Name or digits"
          value={typed}
          onValueChange={setTyped}
          onSearch={(query) => {
            setSearch(query);
            setPage(1);
          }}
          className="w-full sm:w-56"
        />
      )}
      {showReasons ? (
        <Reasons data={data} onOpen={(why) => go("left_out", why)} />
      ) : data.items.length === 0 ? (
        search ? (
          <EmptyState
            variant="filtered"
            message="Nobody matches."
            onClear={() => {
              setTyped("");
              setSearch("");
            }}
            clearLabel="Show everyone"
          />
        ) : (
          <>
            <p className="text-body text-ink-muted">{place === "fix" ? "Nothing to fix." : place === "ready" ? "Nobody is ready yet." : "Nobody is left out."}</p>
            {/* The wrong phone column leaves nobody ready, and is put right here. */}
            {place === "ready" && about.fix + about.left_out > 0 && (
              <Rows campaignId={campaignId} listId={listId} data={data} canWrite={canWrite} refusal={refusal} place={place} />
            )}
          </>
        )
      ) : place === "fix" ? (
        <ToFix campaignId={campaignId} listId={listId} data={data} canWrite={canWrite} refusal={refusal} />
      ) : (
        <Rows campaignId={campaignId} listId={listId} data={data} canWrite={canWrite} refusal={refusal} place={place} />
      )}
      {!showReasons && pages > 1 && <Pagination count={pages} page={page} onPageChange={setPage} label="List pages" />}
      {!canWrite && refusal ? <RestrictionNote reason={refusal} /> : null}
      {(about.ready > 0 || adding.status !== "idle") && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ActionButton
            variant="primary"
            className="max-sm:w-full"
            status={adding.status}
            pendingLabel="Adding"
            successLabel="Added"
            disabled={!canWrite || about.ready === 0}
            title={refusal}
            onClick={() => add.mutate(undefined, { onSuccess: (out) => (out.about.fix > 0 ? go("fix") : onBack()) })}
          >
            {about.ready === 1 ? "Add 1 person" : `Add ${formatCount(about.ready)} people`}
          </ActionButton>
          {about.fix > 0 && (
            <p className="text-meta text-ink-muted">
              {about.fix === 1 ? "The one to fix waits here." : `The ${formatCount(about.fix)} to fix wait here.`}
            </p>
          )}
        </div>
      )}
      {add.error && <ProblemNotice error={add.error} />}
    </div>
  );
}

function readFrom(about: ListPage["about"]): string {
  const rows = `${formatCount(about.rows_read)} ${about.rows_read === 1 ? "row" : "rows"} read`;
  if (about.source === "photos") return `${rows} from ${about.files === 1 ? "1 photo" : `${formatCount(about.files)} photos`}`;
  if (about.source === "file" && /\.xlsx$/i.test(about.name) && about.parts > 1) return `${rows} from ${formatCount(about.parts)} sheets`;
  if (about.source === "sheet" && about.parts > 1) return `${rows} from ${formatCount(about.parts)} tabs`;
  if (about.source === "file" && /\.pdf$/i.test(about.name) && about.parts > 1) return `${rows} from ${formatCount(about.parts)} pages`;
  return rows;
}

/** The three parts of the list as one bar. The chips under it say the numbers. */
function Shares({ counts }: { counts: Record<ListPlace, number> }) {
  const parts = [
    { key: "ready", count: counts.ready, colour: "bg-success" },
    { key: "fix", count: counts.fix, colour: "bg-chart-warn" },
    { key: "left_out", count: counts.left_out, colour: "bg-ink/20" },
  ].filter((part) => part.count > 0);
  if (parts.length === 0) return null;
  return (
    <div aria-hidden className="flex h-2.5 gap-0.5">
      {parts.map((part) => (
        <span key={part.key} className={`min-w-1.5 rounded-sm ${part.colour}`} style={{ flexGrow: part.count, flexBasis: 0 }} />
      ))}
    </div>
  );
}

function Reasons({ data, onOpen }: { data: ListPage; onOpen: (reason: LeftOutReason) => void }) {
  const why = (Object.keys(REASON) as LeftOutReason[]).filter((reason) => (data.reasons[reason] ?? 0) > 0);
  if (why.length === 0) return <p className="text-body text-ink-muted">Nobody is left out.</p>;
  return (
    <ul aria-label="Why people are left out" className="divide-y divide-line overflow-hidden rounded-card border border-line">
      {why.map((reason) => (
        <li key={reason}>
          <button
            type="button"
            onClick={() => onOpen(reason)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:min-h-12"
          >
            <span className="text-body font-emphasis text-ink">{REASON[reason]}</span>
            <span className="text-body tabular-nums text-ink-muted">{formatCount(data.reasons[reason])}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface RowsProps {
  campaignId: string;
  listId: string;
  data: ListPage;
  canWrite: boolean;
  refusal: string | undefined;
}

function useFix(campaignId: string, listId: string) {
  const { session } = useClientRealm();
  const fix = useFixRow(session, campaignId, listId);
  useActionFeedback(fix, { errorTitle: "That was not saved" });
  return {
    run: (rowId: string, change: Partial<RowFix>, onSuccess?: () => void) => fix.mutate({ rowId, fix: change }, { onSuccess }),
    busy: fix.isPending ? (fix.variables?.rowId ?? null) : null,
  };
}

/**
 * The people with their numbers cleaned, and over each column what it holds. On a phone each
 * person is a few lines, and the columns are chosen in a box above them.
 */
function Rows({ campaignId, listId, data, canWrite, refusal, place }: RowsProps & { place: ListPlace }) {
  const { session } = useClientRealm();
  const change = useChangeList(session, campaignId, listId);
  useActionFeedback(change, { errorTitle: "Your columns were not changed" });
  const fix = useFix(campaignId, listId);
  const [editing, setEditing] = useState<string | null>(null);
  const roles = data.columns.map((column) => column.role);
  const setRole = (index: number, role: ColumnRole) => {
    // One phone and one name: the column that had it before becomes a detail.
    const next = roles.map((held, at) =>
      at === index ? role : (role === "phone" || role === "name") && held === role ? "detail" : held,
    );
    change.mutate({ roles: next });
  };
  const chooser = (index: number, className: string) => (
    <select
      aria-label={`What ${data.columns[index].name} holds`}
      className={`${FIELD_INLINE} ${className}`}
      value={roles[index]}
      disabled={!canWrite || change.isPending}
      title={refusal}
      onChange={(event) => setRole(index, event.target.value as ColumnRole)}
    >
      {ROLES.map((role) => (
        <option key={role} value={role}>
          {ROLE_WORDS[role]}
        </option>
      ))}
    </select>
  );
  // Skipped columns come last, so that what the agent uses is what is seen first.
  const order = [...ROLES].flatMap((role) => data.columns.flatMap((column, index) => (column.role === role ? [index] : [])));
  const told = order.filter((index) => roles[index] === "detail");
  const act = (person: ListPerson) =>
    place === "ready" ? (
      <button type="button" className={`press ${QUIET_ICON_BUTTON}`} disabled={!canWrite} title={refusal} aria-label={`Edit ${person.name ?? "this person"}`} onClick={() => setEditing(person.id)}>
        <Pencil aria-hidden className="h-4 w-4" />
      </button>
    ) : person.reason === "you" ? (
      <ActionButton variant="secondary-sm" disabled={!canWrite} title={refusal} status={fix.busy === person.id ? "pending" : "idle"} pendingLabel="Putting back" onClick={() => fix.run(person.id, { leave_out: false })}>
        Put back
      </ActionButton>
    ) : null;
  const edit = (person: ListPerson) => (
    <EditPerson
      person={person}
      details={told.map((index) => data.columns[index].name)}
      busy={fix.busy === person.id}
      onSave={(next) => fix.run(person.id, next, () => setEditing(null))}
      onLeaveOut={() => fix.run(person.id, { leave_out: true }, () => setEditing(null))}
      onCancel={() => setEditing(null)}
    />
  );
  const none = data.items.length === 0;
  return (
    <>
      {/* A phone has no room for a table: the columns, then the people. */}
      <div className={none ? undefined : "space-y-3 md:hidden"}>
        {place === "ready" && (
          <details open={none} className="rounded-card border border-line bg-app">
            <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-body font-emphasis text-ink touch:min-h-12">
              <span>Columns</span>
              <span className="truncate text-meta font-normal text-ink-muted">
                {order.filter((index) => roles[index] !== "skip").map((index) => data.columns[index].name).join(", ")}
              </span>
            </summary>
            <ul className="space-y-3 border-t border-line px-4 py-3">
              {data.columns.map((column, index) => (
                <li key={column.name} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 text-body text-ink [overflow-wrap:anywhere]">{column.name}</span>
                  {chooser(index, "w-40 shrink-0")}
                </li>
              ))}
            </ul>
          </details>
        )}
        <ul hidden={none} aria-label="People on this list" className="divide-y divide-line overflow-hidden rounded-card border border-line">
          {data.items.map((person) => (
            <li key={person.id} className="px-4 py-3">
              {editing === person.id ? (
                edit(person)
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-body font-emphasis text-ink [overflow-wrap:anywhere]">{person.name ?? "No name"}</p>
                    <Number person={person} />
                    {Object.keys(person.details).length > 0 && (
                      <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{Object.values(person.details).join(", ")}</p>
                    )}
                  </div>
                  {act(person)}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
      {!none && (
        <ScrollRegion label="People on this list" className="hidden rounded-card border border-line md:block">
          <table className="w-full text-left text-body">
            <caption className="sr-only">People on this list</caption>
            <thead>
              <tr className="border-b border-line bg-surface-muted align-top">
                {order.map((index) => (
                  <th key={data.columns[index].name} scope="col" className="px-2.5 py-2.5 text-meta font-normal text-ink-muted">
                    <span className="block max-w-48 truncate" title={data.columns[index].name}>
                      {data.columns[index].name}
                    </span>
                    {place === "ready" && chooser(index, "mt-1 w-full min-w-28 px-2! pointer-fine:text-meta! font-emphasis")}
                  </th>
                ))}
                <th scope="col" className="w-12 px-2">
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.items.map((person) =>
                editing === person.id ? (
                  <tr key={person.id}>
                    <td colSpan={order.length + 1} className="px-3 py-3">
                      {edit(person)}
                    </td>
                  </tr>
                ) : (
                  <tr key={person.id} className="align-top">
                    {order.map((index) => (
                      <td key={index} className="max-w-64 px-2.5 py-2.5 text-ink [overflow-wrap:anywhere]">
                        {roles[index] === "phone" ? (
                          <Number person={person} />
                        ) : roles[index] === "name" ? (
                          <span className="font-emphasis">{person.name ?? ""}</span>
                        ) : roles[index] === "detail" ? (
                          (person.details[data.columns[index].name] ?? "")
                        ) : (
                          <span className="text-ink-faint">{person.skipped[data.columns[index].name] ?? ""}</span>
                        )}
                      </td>
                    ))}
                    <td className="px-2 py-1 text-right">{act(person)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </>
  );
}

function Number({ person }: { person: ListPerson }) {
  const was = wasWritten(person);
  return (
    <>
      <span className="block whitespace-nowrap tabular-nums text-ink">{person.phone_e164 ? spoken(person.phone_e164) : person.written || "No number"}</span>
      {was && <span className="block text-meta text-ink-muted [overflow-wrap:anywhere]">was {was}</span>}
    </>
  );
}

function EditPerson({
  person,
  details,
  busy,
  onSave,
  onLeaveOut,
  onCancel,
}: {
  person: ListPerson;
  details: string[];
  busy: boolean;
  onSave: (change: Partial<RowFix>) => void;
  onLeaveOut?: () => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const was = { phone: person.phone_e164 ? spoken(person.phone_e164) : person.written, name: person.name ?? "" };
  const [phone, setPhone] = useState(was.phone);
  const [name, setName] = useState(was.name);
  const [told, setTold] = useState<Record<string, string>>(person.details);
  const changed = details.filter((key) => (told[key] ?? "") !== (person.details[key] ?? ""));
  const dirty = phone !== was.phone || name !== was.name || changed.length > 0;
  useUnsavedGuard(dirty);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || phone.trim() === "" || busy) return;
    onSave({
      ...(phone !== was.phone ? { phone: phone.trim() } : {}),
      ...(name !== was.name ? { name: name.trim() } : {}),
      ...(changed.length ? { details: Object.fromEntries(changed.map((key) => [key, (told[key] ?? "").trim()])) } : {}),
    });
  };
  const field = (key: string, label: string, value: string, onChange: (value: string) => void, props: { inputMode?: "tel"; maxLength: number; autoFocus?: boolean }) => (
    <label key={key} htmlFor={`${ids}-${key}`} className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
      <span className={`${FIELD_LABEL} truncate`}>{label}</span>
      <input
        id={`${ids}-${key}`}
        className={`${FIELD_INLINE} w-full`}
        value={value}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          onCancel();
        }}
        {...props}
      />
    </label>
  );
  return (
    <form noValidate onSubmit={save} className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {field("phone", "Phone", phone, setPhone, { inputMode: "tel", maxLength: 60, autoFocus: true })}
        {field("name", "Name", name, setName, { maxLength: 120 })}
        {details.map((key) => field(key, key, told[key] ?? "", (value) => setTold((now) => ({ ...now, [key]: value })), { maxLength: 200 }))}
      </div>
      <div className="flex flex-wrap gap-2">
        <ActionButton type="submit" variant="primary-sm" disabled={!dirty || phone.trim() === ""} status={busy ? "pending" : "idle"} pendingLabel="Saving">
          Save
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onCancel}>
          Cancel
        </button>
        {onLeaveOut && (
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={onLeaveOut}>
            Leave out
          </button>
        )}
      </div>
    </form>
  );
}

/** Each row that needs its owner, with the answer beside the question. */
function ToFix({ campaignId, listId, data, canWrite, refusal }: RowsProps) {
  const fix = useFix(campaignId, listId);
  const [editing, setEditing] = useState<string | null>(null);
  const told = data.columns.filter((column) => column.role === "detail").map((column) => column.name);
  return (
    <ul aria-label="People to put right" className="divide-y divide-line overflow-hidden rounded-card border border-line">
      {data.items.map((person) => (
        <li key={person.id} className="px-4 py-3">
          {editing === person.id ? (
            <EditPerson
              person={person}
              details={told}
              busy={fix.busy === person.id}
              onSave={(change) => fix.run(person.id, change, () => setEditing(null))}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-body font-emphasis text-ink [overflow-wrap:anywhere]">{person.name ?? "No name"}</p>
                <p className="text-meta text-warn">{person.problem ? PROBLEM[person.problem] : ""}</p>
                {person.written && <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">In your list: {person.written}</p>}
              </div>
              <Answers
                person={person}
                busy={fix.busy === person.id}
                disabled={!canWrite}
                refusal={refusal}
                onFix={(change) => fix.run(person.id, change)}
                onEdit={() => setEditing(person.id)}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Answers({
  person,
  busy,
  disabled,
  refusal,
  onFix,
  onEdit,
}: {
  person: ListPerson;
  busy: boolean;
  disabled: boolean;
  refusal: string | undefined;
  onFix: (change: Partial<RowFix>) => void;
  onEdit: () => void;
}) {
  const [pressed, setPressed] = useState<string | null>(null);
  const button = (label: string, change: Partial<RowFix>, variant: "secondary-sm" | "primary-sm" = "secondary-sm") => (
    <ActionButton
      key={label}
      variant={variant}
      disabled={disabled || (busy && pressed !== label)}
      title={refusal}
      status={busy && pressed === label ? "pending" : "idle"}
      pendingLabel="Saving"
      onClick={() => {
        setPressed(label);
        onFix(change);
      }}
    >
      {label}
    </ActionButton>
  );
  const leaveOut = button("Leave out", { leave_out: true });
  if (person.problem === "two") {
    return (
      <div className="flex flex-wrap gap-2">
        {person.may_be.map((number) => button(spoken(number), { phone: number }))}
        {button(person.may_be.length > 2 ? "All" : "Both", { both: true })}
      </div>
    );
  }
  if (person.problem === "landline") {
    return (
      <div className="flex flex-wrap gap-2">
        {button("Call it", { call_landline: true })}
        {leaveOut}
      </div>
    );
  }
  if (person.problem === "name_long" || person.problem === "detail_long") {
    return (
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARY_BUTTON_SM} disabled={disabled} title={refusal} onClick={onEdit}>
          Shorten it
        </button>
        {leaveOut}
      </div>
    );
  }
  return <NumberAnswer person={person} busy={busy} disabled={disabled} refusal={refusal} onFix={onFix} leaveOut={leaveOut} />;
}

/** The number typed right where it was wrong; the one we think was meant is already there. */
function NumberAnswer({
  person,
  busy,
  disabled,
  refusal,
  onFix,
  leaveOut,
}: {
  person: ListPerson;
  busy: boolean;
  disabled: boolean;
  refusal: string | undefined;
  onFix: (change: Partial<RowFix>) => void;
  leaveOut: ReactNode;
}) {
  const meant = person.may_be[0] ? spoken(person.may_be[0]) : person.written;
  const [phone, setPhone] = useState(meant);
  const [saving, setSaving] = useState(false);
  const whole = asciiDigits(phone).length >= 10;
  return (
    <form
      noValidate
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!whole || disabled || busy) return;
        setSaving(true);
        onFix({ phone: phone.trim() });
      }}
    >
      <input
        aria-label={`Phone of ${person.name ?? "this person"}`}
        className={`${FIELD_INLINE} w-40 tabular-nums`}
        inputMode="tel"
        autoComplete="off"
        maxLength={60}
        value={phone}
        disabled={disabled}
        onChange={(event) => setPhone(event.target.value)}
      />
      <ActionButton type="submit" variant="primary-sm" disabled={disabled || !whole} title={refusal} status={busy && saving ? "pending" : "idle"} pendingLabel="Saving">
        {person.may_be.length > 0 && phone === meant ? "Correct" : "Save"}
      </ActionButton>
      {leaveOut}
    </form>
  );
}
