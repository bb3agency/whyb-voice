"use client";

import { Check, FileSpreadsheet, ClipboardPaste } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import type { ISODate } from "@/components/arc/ist-dates";
import { PickChip } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { FileDrop } from "@/components/fileDrop";
import { FormFoot } from "@/components/formFoot";
import { FIELD, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatPhone } from "@/components/ui";
import { useAddList, useReadList, type ListColumn, type ListRead, type ListSource } from "@/lib/api/appointments";
import type { OwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { say, sayCount } from "@/lib/words/say";

import { dayFirst, dayOf, timeOf, whyWords } from "./appointmentWords";

/** What `POST …/list/read` reads. */
const ACCEPT =
  ".xlsx,.csv,.tsv,.txt,.docx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const COLUMNS: readonly { column: ListColumn; label: () => string }[] = [
  { column: "name", label: () => say("Name") },
  { column: "phone", label: () => say("Phone number") },
  { column: "day", label: () => say("Day") },
  { column: "time", label: () => say("Time") },
  { column: "with_whom", label: () => say("With") },
];

/** A whole list: given, shown back as it was read, put right where a column was taken wrong, added. */
export function ListForm({
  day,
  today,
  words,
  source,
  onSource,
  onDone,
}: {
  /** The day it is for, where its rows name none. */
  day: ISODate;
  today: ISODate;
  words: OwnWords;
  /** Held by the drawer, so a look at the other tab does not lose the file. */
  source: ListSource | null;
  onSource: (source: ListSource | null) => void;
  /** The days they stand on. */
  onDone: (days: ISODate[]) => void;
}) {
  const { session } = useClientRealm();
  const read = useReadList(session);
  // Only asks what the list says, so its failure stands here and nowhere else.
  useActionFeedback(read, { errorDisplay: "inline-only" });
  const add = useAddList(session);
  const adding = useActionFeedback(add, {
    errorDisplay: "inline",
    successToast: (done) =>
      say("{n} {bookings} added", { n: formatCount(done.added), bookings: done.added === 1 ? words.booking : words.bookings }),
    successDescription: (done) =>
      [
        done.already_there > 0 ? sayCount(done.already_there, "1 was already there.", "{n} were already there.", { n: formatCount(done.already_there) }) : null,
        // Its time came while the list was being read, or its number has that time for somebody else.
        done.left_out > 0 ? sayCount(done.left_out, "1 is left out.", "{n} are left out.", { n: formatCount(done.left_out) }) : null,
      ]
        .filter(Boolean)
        .join(" ") || undefined,
  });

  const { mutate: readAgain } = read;
  const startedWith = useRef<ListSource | null>(null);
  useEffect(() => {
    if (source === null || startedWith.current === source) return;
    startedWith.current = source;
    readAgain({ source });
  }, [source, readAgain]);

  if (source === null) return <Give onGive={(given) => onSource({ ...given, day })} />;
  // While a corrected column is being read, the list as it was stays under the finger.
  const list = read.data ?? null;
  const rows = list?.rows ?? [];
  const pending = adding.status === "pending";
  return (
    <div className="space-y-4">
      <Given source={source} list={list} disabled={pending} onChange={() => onSource(null)} />
      {read.error ? <ProblemNotice error={read.error} onRetry={() => read.mutate({ source })} /> : null}
      {!list ? (
        read.error ? null : <Skeleton rows={4} label={say("Reading your list")} />
      ) : (
        <>
          <ReadLikeThis
            list={list}
            today={today}
            busy={read.isPending || pending}
            onColumn={(column, at) => read.mutate({ source, columns: { ...list.columns, [column]: at } })}
          />
          <LeftOut list={list} />
          <FormFoot problem={add.error ? <ProblemNotice error={add.error} /> : null} busy={pending}>
            <ActionButton
              className="max-sm:basis-full"
              status={adding.status}
              retryable={retryCanCure(add.error)}
              pendingLabel={say("Adding…")}
              successLabel={say("Added")}
              disabled={rows.length === 0 || read.isPending}
              onClick={() =>
                add.mutate(
                  rows.map(({ name, phone, starts_at, with_whom }) => ({ name, phone, starts_at, with_whom })),
                  { onSuccess: () => onDone([...new Set(rows.map((row) => dayOf(row.starts_at)))]) },
                )
              }
            >
              {rows.length === 0
                ? say("Nobody to add yet")
                : say("Add {n} {bookings}", { n: formatCount(rows.length), bookings: rows.length === 1 ? words.booking : words.bookings })}
            </ActionButton>
          </FormFoot>
        </>
      )}
    </div>
  );
}

/** A file, or what was copied from anywhere. */
function Give({ onGive }: { onGive: (given: { file: File } | { text: string }) => void }) {
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const formId = useId();
  // The press that opens the box takes its own button away, and the keyboard goes on in the box.
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (pasting) box.current?.focus();
  }, [pasting]);
  return (
    <div className="space-y-3">
      <FileDrop
        label={say("Drop your list here")}
        touchLabel={say("Choose your list")}
        lead
        hint={say("Excel, CSV, Word or PDF, with a phone number and a time on each row.")}
        accept={ACCEPT}
        onFiles={([file]) => file && onGive({ file })}
      />
      {pasting ? (
        <form
          id={formId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim()) onGive({ text });
          }}
        >
          <Field label={say("Paste the list, one person on each line")}>
            {(control) => (
              <textarea
                {...control}
                rows={6}
                ref={box}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={say("Name, phone number, day, time")}
                className={FIELD}
              />
            )}
          </Field>
          <FormFoot>
            <ActionButton type="submit" form={formId} className="max-sm:basis-full" disabled={!text.trim()}>
              {say("Read this list")}
            </ActionButton>
          </FormFoot>
        </form>
      ) : (
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setPasting(true)}>
          <ClipboardPaste aria-hidden className="size-4" />
          {say("Paste it instead")}
        </button>
      )}
    </div>
  );
}

function Given({ source, list, disabled, onChange }: { source: ListSource; list: ListRead | null; disabled: boolean; onChange: () => void }) {
  const found = list ? list.rows.length + list.left_out.length : null;
  return (
    <div className="flex items-center gap-3 rounded-card border border-line px-3 py-2.5">
      <span aria-hidden data-place="green" className="grid size-9.5 shrink-0 place-items-center rounded-[0.6875rem] bg-(--place-tint) text-(--place)">
        <FileSpreadsheet className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{"file" in source ? source.file.name : say("What you pasted")}</p>
        <p role="status" className="text-meta text-ink-muted">
          {found === null ? say("Reading it…") : sayCount(found, "1 person found", "{n} people found", { n: formatCount(found) })}
        </p>
      </div>
      <button type="button" className={`${TEXT_ACTION} mx-0 shrink-0`} disabled={disabled} onClick={onChange}>
        {say("Change")}
      </button>
    </div>
  );
}

/** The first person as each column was read, which shows a wrong one at a glance. A column is put right
 *  by pressing what was read from it. */
function ReadLikeThis({
  list,
  today,
  busy,
  onColumn,
}: {
  list: ListRead;
  today: ISODate;
  busy: boolean;
  onColumn: (column: ListColumn, at: number | null) => void;
}) {
  const first = list.rows[0];
  const read: Record<ListColumn, string | null> = {
    name: first?.name ?? null,
    phone: first ? formatPhone(first.phone) : null,
    day: first ? dayFirst(dayOf(first.starts_at), today) : null,
    time: first ? timeOf(first.starts_at) : null,
    with_whom: first?.with_whom ?? null,
  };
  return (
    <section aria-label={say("We read it like this")}>
      <h3 className="text-body font-semibold text-ink">{say("We read it like this")}</h3>
      <dl className={`mt-1 divide-y divide-line border-b border-line ${busy ? "opacity-60" : ""}`}>
        {/* A list with nobody in that column needs no line for it. */}
        {COLUMNS.filter(({ column }) => column !== "with_whom" || list.columns.with_whom !== null).map(({ column, label }) => {
          const from = list.columns[column];
          return (
            <div key={column} className="flex min-h-11 items-center gap-3 py-1.5">
              <dt className="w-24 shrink-0 text-body text-ink-muted sm:w-28">{label()}</dt>
              <dd className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 text-body font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">
                  {read[column] ?? <span className="font-normal text-ink-muted">{from === null ? say("Not found") : say("Empty")}</span>}
                </span>
                <span className="flex items-center gap-2">
                  {list.headers.length > 0 ? (
                    <PickChip
                      label={say("{part} is in which column", { part: label() })}
                      value={from === null ? "" : String(from)}
                      disabled={busy}
                      options={[{ value: "", label: say("Choose a column") }, ...list.headers.map((header, at) => ({ value: String(at), label: header || say("Column {n}", { n: at + 1 }) }))]}
                      onChange={(at) => onColumn(column, at === "" ? null : Number(at))}
                    />
                  ) : null}
                  {read[column] ? <Check aria-hidden className="size-4 shrink-0 text-brand" strokeWidth={2.5} /> : null}
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function LeftOut({ list }: { list: ListRead }) {
  const [open, setOpen] = useState(false);
  const rowsId = useId();
  const { left_out: rows } = list;
  if (rows.length === 0) return null;
  const only = rows.every((row) => row.why === rows[0]!.why) ? whyWords(rows[0]!.why) : null;
  return (
    <div data-place="festival" className="rounded-card bg-(--place-tint) px-3.5 py-2.5 text-body text-warn">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1">
          <span className="font-semibold">{sayCount(rows.length, "1 is left out.", "{n} are left out.", { n: formatCount(rows.length) })}</span> {only}
        </p>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={rowsId}
          onClick={() => setOpen(!open)}
          className="press relative shrink-0 rounded-md px-1.5 py-1 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warn touch:after:absolute touch:after:-inset-2"
        >
          {open ? say("Hide") : say("See")}
        </button>
      </div>
      <ul id={rowsId} hidden={!open} className="mt-1.5 space-y-1 border-t border-warn/20 pt-2 text-meta">
        {rows.map((row) => (
          <li key={row.row} className="[overflow-wrap:anywhere]">
            <span className="font-semibold">{row.said || say("Row {n}", { n: formatCount(row.row) })}</span> {whyWords(row.why)}
          </li>
        ))}
      </ul>
    </div>
  );
}
