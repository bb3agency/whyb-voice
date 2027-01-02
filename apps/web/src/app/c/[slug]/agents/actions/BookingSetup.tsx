"use client";

/**
 * BOOK APPOINTMENTS — the guided setup, in the shape the founder approved (REDESIGN-2):
 *
 *   Take bookings          (a clinic reads "Book appointments", verticalExamples)
 *   Your agent offers your free times and books callers in.
 *    Where do you keep your free times?   Google Calendar | Google Sheet
 *    Calendar   Google · sri@…   Change
 *    Length     1 hour
 *    Hours      9am – 6pm
 *                          [ Save ]
 *
 * A new job starts from the business profile's opening hours when it has them
 * (`jobs.bookingDefaults`); days with different hours are kept exactly until the owner sets
 * one time for every day. A closing hour at or before the opening one runs past midnight.
 *
 * Times kept in a sheet (D-1427) ask for the file, the tab and the four columns instead, and show
 * what an agent could offer from it now. A new sheet asks for the hours a calendar asks for, is made
 * on Save with a row for each time they give, and has the days to come added to it.
 *
 * Behind the button are the two halves `jobs.bookingTools` or `jobs.sheetBookingTools` derives. The
 * caller saves them: as the business's shared set-up, or as one campaign's or line's own (D-1178).
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { ActionButton, useActionFeedback, useAsyncAction } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { Disclosure, FIELD, FIELD_HINT, FIELD_LABEL, FilterChip, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { useMakeTimesSheet, useSheetTimes, type ActionToolInput } from "@/lib/api/actions";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import type { Session } from "@/lib/api/client";
import { useActAccess } from "@/lib/api/hooks";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ChoiceCards } from "@/components/console/choiceCards";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { useFormValidation } from "@/components/formValidation";
import { FormFoot } from "@/components/formFoot";
import { SpreadsheetField, newSheetDraft, sheetReady, type SheetDraft } from "@/components/spreadsheetField";
import { AccountRow } from "./AccountRow";
import type { StoredAction } from "./rows";
import { SHEET_PART_LABELS, SheetTimes } from "./SheetTimes";
import {
  CLOSE_HOUR_CHOICES,
  HOUR_CHOICES,
  LENGTH_CHOICES,
  NO_COLUMNS,
  SHEET_PARTS,
  WEEKDAYS,
  bookingDefaults,
  bookingTools,
  columnsProblem,
  hourLabel,
  hoursLabel,
  lengthLabel,
  readBooking,
  readSheetBooking,
  sheetBookingTools,
  uniqueName,
  wireHours,
  type BookingDraft,
  type SheetColumns,
} from "./jobs";

const SELECT = `${FIELD} mt-0 w-auto`;
/** What a sheet we make is called until the owner names it. */
const NEW_SHEET_NAME = "Free times";

export interface BookingBodies {
  check: ActionToolInput;
  book: ActionToolInput;
}

/** Were the days and hours of this sheet kept with it: one we made? */
function keepsHours(half: StoredAction | undefined): boolean {
  return half?.config.hours !== null && typeof half?.config.hours === "object";
}

export function BookingSetup({
  session,
  route,
  takenNames = [],
  check,
  book,
  onSave,
  onDone,
  saveLabel,
  onlyHere = false,
}: {
  session: Session;
  /** The page it is open on, for the assistant that reads and fills it. */
  route: string;
  /** Names already used, so derived names never collide. */
  takenNames?: readonly string[];
  /** The halves stored now; absent when setting it up. */
  check?: StoredAction;
  book?: StoredAction;
  /** Write both halves. A refusal stays under the form. */
  onSave: (bodies: BookingBodies) => Promise<unknown>;
  /** After a save, and on Cancel. */
  onDone: () => void;
  saveLabel: string;
  /** One campaign's or line's version: the calendar is named only where there is a choice. */
  onlyHere?: boolean;
}) {
  const editing = check !== undefined || book !== undefined;
  // Only a new job starts from the profile; a saved one keeps its own hours.
  const profileHours = useBusinessProfile(session, { enabled: !editing }).data?.hours;
  const [draft, setDraftState] = useState<BookingDraft>(() =>
    editing ? readBooking(check, book) : { credentialId: "", ...bookingDefaults(profileHours) },
  );
  // A new job follows the profile's hours until the owner changes a setting; the profile can
  // arrive after the form opens.
  const touched = useRef(editing);
  const [dirty, setDirty] = useState(false);
  const setDraft: typeof setDraftState = useCallback((next) => {
    touched.current = true;
    setDirty(true);
    setDraftState(next);
  }, []);
  useEffect(() => {
    if (!touched.current && profileHours) {
      setDraftState((d) => ({ ...d, ...bookingDefaults(profileHours) }));
    }
  }, [profileHours]);
  const setCredential = useCallback(
    (credentialId: string) => setDraftState((d) => ({ ...d, credentialId })),
    [],
  );

  const storedSheet = readSheetBooking(book ?? check);
  const [kept, setKeptState] = useState<"calendar" | "sheet">(storedSheet ? "sheet" : "calendar");
  const [sheet, setSheetState] = useState<SheetDraft>(() => ({
    ...newSheetDraft(NEW_SHEET_NAME, "existing"),
    ...(storedSheet
      ? {
          credentialId: storedSheet.credentialId,
          spreadsheetId: storedSheet.spreadsheetId,
          name: storedSheet.spreadsheetName,
          worksheet: storedSheet.worksheet,
        }
      : {}),
  }));
  /** The columns the owner chose; the others are matched from the headings. */
  const [chosen, setChosen] = useState<SheetColumns>(storedSheet?.columns ?? NO_COLUMNS);
  const valid = useFormValidation();
  const setKept = (next: "calendar" | "sheet") => {
    setDirty(true);
    setKeptState(next);
  };
  const setSheet = (next: SheetDraft) => {
    const another = next.spreadsheetId !== sheet.spreadsheetId || next.worksheet !== sheet.worksheet;
    if (another) setChosen(NO_COLUMNS);
    // The account and the first tab are filled in by themselves, which changes nothing of theirs.
    const named = next.mode !== sheet.mode || next.title !== sheet.title;
    if (named || next.spreadsheetId !== sheet.spreadsheetId || (sheet.worksheet && another)) setDirty(true);
    setSheetState(next);
  };
  const setColumns = (next: SheetColumns) => {
    setDirty(true);
    setChosen(next);
  };
  // A file is made with the client's own Google sign-in, which an operator viewing has no use of.
  const files = useActAccess(session, "org:manage", "integrations.connect", "make a file in their Google Drive");
  const make = useMakeTimesSheet(session);
  useActionFeedback(make, { errorDisplay: "inline" });
  const inSheet = kept === "sheet";
  /** One we are to make on Save: it has no times to read yet. */
  const toMake = inSheet && sheet.mode === "new" && sheet.spreadsheetId === "";
  const times = useSheetTimes(session, inSheet && !toMake && sheetReady(sheet) ? sheet : { ...sheet, worksheet: "" }, chosen);
  /** Ours to add days to, so its hours and the length of a booking are asked for. */
  const filled = inSheet && (toMake || times.data?.made === true || (times.data === undefined && storedSheet !== null && keepsHours(book ?? check)));
  const columns: SheetColumns = times.data
    ? { day: times.data.columns.day ?? "", time: times.data.columns.time ?? "", name: times.data.columns.name ?? "", phone: times.data.columns.phone ?? "" }
    : chosen;

  // The form, declared so the assistant can read and fill it ("make bookings 30 minutes,
  // 10 to 5"). Nothing is saved until the owner presses the button.
  const hourOptions = HOUR_CHOICES.map((h) => ({ value: String(h), label: hourLabel(h) }));
  const closeOptions = CLOSE_HOUR_CHOICES.map((h) => ({ value: String(h), label: hourLabel(h) }));
  const keptField = {
    id: "booking-kept-in",
    label: "Where the free times are kept",
    type: "select" as const,
    value: kept,
    options: [
      { value: "calendar", label: "Google Calendar" },
      { value: "sheet", label: "Google Sheet" },
    ],
  };
  const hoursFields = [
    {
      id: "booking-length",
      label: "Length of each booking",
      type: "select" as const,
      value: String(draft.durationMin),
      options: LENGTH_CHOICES.map((m) => ({ value: String(m), label: lengthLabel(m) })),
    },
    { id: "booking-from", label: "Bookings from (India time)", type: "select" as const, value: String(draft.from), options: hourOptions },
    { id: "booking-to", label: "Bookings until (India time)", type: "select" as const, value: String(draft.to), options: closeOptions },
  ];
  const calendarField = { id: "booking-calendar-id", label: "Which calendar", type: "text" as const, value: draft.calendarId };
  const headings = times.data?.headings ?? [];
  const sheetFields = SHEET_PARTS.map((part) => ({
    id: `booking-column-${part}`,
    label: `Column of the sheet: ${SHEET_PART_LABELS[part]}`,
    type: "select" as const,
    value: columns[part],
    options: headings.map((heading) => ({ value: heading, label: heading })),
  }));
  useCopilotSurface({
    route,
    title: editing ? "Change booking" : "Set up booking",
    realm: "client",
    fields: [
      keptField,
      ...(inSheet && !toMake ? sheetFields : []),
      ...(!inSheet || filled ? hoursFields : []),
      ...(inSheet ? [] : [calendarField]),
    ],
    facts: inSheet
      ? [
          { key: "booking_sheet", label: "The spreadsheet chosen", value: toMake ? "a new one, made on Save" : sheet.name || "none" },
          { key: "booking_sheet_tab", label: "Its tab", value: sheet.worksheet || "none" },
          { key: "booking_sheet_free", label: "Times free in it now", value: times.data ? String(times.data.free) : "not read yet" },
          { key: "booking_sheet_unread", label: "Rows that could not be read", value: times.data ? String(times.data.unread_rows) : "not read yet" },
        ]
      : [
          { key: "calendar_connected", label: "A Google Calendar is chosen", value: draft.credentialId ? "yes" : "no" },
          { key: "booking_days", label: "Days it takes bookings", value: WEEKDAYS.filter((w) => draft.days.includes(w.day)).map((w) => w.long).join(", ") || "none" },
          { key: "booking_hours", label: "Booking hours", value: hoursLabel(draft) },
        ],
    apply: (items) => {
      const picked: Partial<SheetColumns> = {};
      for (const item of items) {
        const raw = asText(item.value);
        const n = Number(raw);
        if (item.field_id === "booking-kept-in" && (raw === "calendar" || raw === "sheet")) setKept(raw);
        if (item.field_id === "booking-length" && LENGTH_CHOICES.includes(n)) setDraft((d) => ({ ...d, durationMin: n }));
        if (item.field_id === "booking-from" && HOUR_CHOICES.includes(n)) setDraft((d) => ({ ...d, from: n, perDay: null }));
        if (item.field_id === "booking-to" && CLOSE_HOUR_CHOICES.includes(n)) setDraft((d) => ({ ...d, to: n, perDay: null }));
        if (item.field_id === "booking-calendar-id" && raw.trim()) setDraft((d) => ({ ...d, calendarId: raw.trim() }));
        const part = SHEET_PARTS.find((one) => item.field_id === `booking-column-${one}`);
        if (part && headings.includes(raw)) picked[part] = raw;
      }
      if (Object.keys(picked).length > 0) setColumns({ ...columns, ...picked });
    },
  });

  const formId = useId();
  const noDays = draft.days.length === 0 ? "Pick at least one day." : null;
  const calendarBlocked = !draft.credentialId ? "Connect a Google Calendar first." : noDays;
  const sheetBlocked = !sheet.credentialId
    ? "Connect Google Sheets first."
    : !sheetReady(sheet)
      ? toMake
        ? "Give the spreadsheet a name first."
        : "Choose a spreadsheet first."
      : toMake
        ? (files.reason ?? noDays)
        : times.isPending
          ? "Reading your sheet…"
          : (columnsProblem(columns) ?? (filled ? noDays : null));
  const blocked = inSheet ? sheetBlocked : calendarBlocked;
  const hoursHint =
    draft.to % 24 === draft.from
      ? "India time. Any time of the day."
      : draft.to < draft.from
        ? "India time. Runs past midnight into the next day."
        : inSheet
          ? "India time."
          : "India time. Times outside these are never offered or booked.";
  const toggleDay = (day: number) =>
    setDraft((d) => ({
      ...d,
      perDay: null,
      days: d.days.includes(day) ? d.days.filter((x) => x !== day) : [...d.days, day].sort((a, b) => a - b),
    }));

  const submit = useAsyncAction(
    async () => {
      const names = {
        check: check?.name ?? uniqueName("find_free_times", takenNames),
        book: book?.name ?? uniqueName("book_the_time", takenNames),
      };
      if (!inSheet) {
        await onSave(bookingTools(draft, names));
      } else {
        let file = sheet;
        let heads = columns;
        if (toMake) {
          const title = sheet.title.trim();
          const made = await make.mutateAsync({
            credentialId: sheet.credentialId,
            title,
            hours: wireHours(draft),
            duration_min: draft.durationMin,
          });
          const { day, time, name, phone } = made.columns;
          heads = { day: day ?? "", time: time ?? "", name: name ?? "", phone: phone ?? "" };
          file = { ...sheet, spreadsheetId: made.spreadsheet_id, name: title, worksheet: made.worksheet };
          // Kept before the save: one that fails is pressed again over the file already made.
          setSheetState(file);
          setChosen(heads);
        }
        const { credentialId, spreadsheetId, name: spreadsheetName, worksheet } = file;
        await onSave(
          sheetBookingTools({ credentialId, spreadsheetId, spreadsheetName, worksheet, columns: heads }, names, filled ? draft : null),
        );
      }
      onDone();
    },
    { errorDisplay: "inline" },
  );
  useUnsavedGuard(dirty && submit.status !== "success");
  const busy = submit.status === "pending";

  const hoursRows = (
    <>
      <SettingRow
        label="Length"
        control={
          <select
            aria-label="Length of each booking"
            className={SELECT}
            value={draft.durationMin}
            onChange={(e) => setDraft({ ...draft, durationMin: Number(e.target.value) })}
          >
            {LENGTH_CHOICES.map((m) => (
              <option key={m} value={m}>
                {lengthLabel(m)}
              </option>
            ))}
          </select>
        }
      />
      {draft.perDay ? (
        <SettingRow
          label="Hours"
          hint="Your business hours, India time. Each day keeps its own."
          value={hoursLabel(draft)}
          action={
            <button type="button" className={TEXT_ACTION} onClick={() => setDraft({ ...draft, perDay: null })}>
              Use one time every day
            </button>
          }
        />
      ) : (
        <>
          <SettingRow
            label="Hours"
            hint={hoursHint}
            control={
              <span className="flex items-center gap-2">
                <select
                  aria-label="Bookings from"
                  className={SELECT}
                  value={draft.from}
                  onChange={(e) => setDraft({ ...draft, from: Number(e.target.value), perDay: null })}
                >
                  {HOUR_CHOICES.map((h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </select>
                <span aria-hidden className="text-ink-muted">
                  –
                </span>
                <select
                  aria-label="Bookings until"
                  className={SELECT}
                  value={draft.to}
                  onChange={(e) => setDraft({ ...draft, to: Number(e.target.value), perDay: null })}
                >
                  {CLOSE_HOUR_CHOICES.map((h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </select>
              </span>
            }
          />
          <SettingRow
            label="Days"
            control={
              <span role="group" aria-label="Days it takes bookings" className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((w) => (
                  <FilterChip
                    key={w.day}
                    label={w.short}
                    active={draft.days.includes(w.day)}
                    onClick={() => toggleDay(w.day)}
                  />
                ))}
              </span>
            }
          />
        </>
      )}
    </>
  );

  return (
    <form
      id={formId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked && !busy) submit.run();
      }}
    >
      <div>
        <ChoiceCards
          legend="Where do you keep your free times?"
          name={`${formId}-kept`}
          value={kept}
          onChange={setKept}
          columns="sm:grid-cols-2"
          options={[
            { value: "calendar", label: "Google Calendar", hint: "Books into your calendar.", icon: <ServiceLogo service="google_calendar" className="h-6 w-6" /> },
            { value: "sheet", label: "Google Sheet", hint: "One row for each time.", icon: <ServiceLogo service="google_sheets" className="h-6 w-6" /> },
          ]}
        />
        {inSheet ? (
          <div className="mt-5 space-y-6">
            <SpreadsheetField
              session={session}
              value={sheet}
              onChange={setSheet}
              // Once a file is chosen the question is answered.
              allowNew={sheet.spreadsheetId === "" && files.allowed}
              onlyWhenChoice={onlyHere}
              valid={valid}
            />
            {filled ? (
              <div>
                <SettingRows className="border-b border-line">{hoursRows}</SettingRows>
                <p className={`${FIELD_HINT} mt-2`}>
                  New days are added daily. Your changes and deletions stay.
                </p>
              </div>
            ) : null}
            {!toMake && sheetReady(sheet) ? (
              <SheetTimes
                times={times.data}
                error={times.error}
                reading={times.isFetching}
                columns={columns}
                onColumns={setColumns}
                onReadAgain={() => void times.refetch()}
              />
            ) : null}
          </div>
        ) : (
        <SettingRows className="mt-3 border-b border-line">
          <AccountRow
            label="Calendar"
            kind="google_calendar"
            value={draft.credentialId}
            onChange={setCredential}
            session={session}
            onlyWhenChoice={onlyHere}
          />
          {hoursRows}
        </SettingRows>
        )}

        {inSheet ? null : <Disclosure variant="inline" headingLevel={4} title="Advanced" className="mt-2">
          <label className="block max-w-sm">
            <span className={FIELD_LABEL}>Which calendar</span>
            <input
              className={FIELD}
              value={draft.calendarId}
              onChange={(e) => setDraft({ ...draft, calendarId: e.target.value })}
            />
          </label>
          <span className={FIELD_HINT}>
            Leave &ldquo;primary&rdquo; for the main calendar of the account above.
          </span>
        </Disclosure>}

        <FormFoot problem={submit.error ? <ProblemNotice error={submit.error} /> : null}>
          <button type="button" className={SECONDARY_BUTTON} onClick={onDone}>
            Cancel
          </button>
          <ActionButton
            type="submit"
            form={formId}
            status={submit.status}
            waitingFor={blocked}
            successLabel="Saved"
          >
            {saveLabel}
          </ActionButton>
        </FormFoot>
      </div>
    </form>
  );
}
