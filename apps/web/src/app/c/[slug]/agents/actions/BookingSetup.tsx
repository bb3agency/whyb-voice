"use client";

/**
 * BOOK APPOINTMENTS — the guided setup, in the shape the founder approved (REDESIGN-2):
 *
 *   Take bookings          (a clinic reads "Book appointments", verticalExamples)
 *   Your agent can check your Google Calendar and book callers in.
 *    Calendar   Google · sri@…   Change
 *    Length     1 hour
 *    Hours      9am – 6pm
 *                          [ Save ]
 *
 * A new job starts from the business profile's opening hours when it has them
 * (`jobs.bookingDefaults`); days with different hours are kept exactly until the owner sets
 * one time for every day. A closing hour at or before the opening one runs past midnight.
 *
 * Behind the button are the two calendar halves `jobs.bookingTools` derives. The caller saves
 * them: as the business's shared set-up, or as one campaign's or line's own (D-1178).
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { ActionButton, useAsyncAction } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { Disclosure, FIELD, FIELD_HINT, FIELD_LABEL, FilterChip, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import type { ActionToolInput } from "@/lib/api/actions";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import type { Session } from "@/lib/api/client";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ChoiceCards } from "@/components/console/choiceCards";
import { ServiceLogo } from "@/components/console/serviceLogo";
import { useFormValidation } from "@/components/formValidation";
import { FormFoot } from "@/components/formFoot";
import { SpreadsheetField, newSheetDraft, sheetReady } from "@/components/spreadsheetField";
import { FreeTimes, SheetColumnRows, type SheetColumns } from "./SheetTimes";
import { SAMPLE } from "./sheetTimesSample";
import { AccountRow } from "./AccountRow";
import type { StoredAction } from "./rows";
import {
  CLOSE_HOUR_CHOICES,
  HOUR_CHOICES,
  LENGTH_CHOICES,
  WEEKDAYS,
  bookingDefaults,
  bookingTools,
  hourLabel,
  hoursLabel,
  lengthLabel,
  readBooking,
  uniqueName,
  type BookingDraft,
} from "./jobs";

const SELECT = `${FIELD} mt-0 w-auto`;

export interface BookingBodies {
  check: ActionToolInput;
  book: ActionToolInput;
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

  // The form, declared so the assistant can read and fill it ("make bookings 30 minutes,
  // 10 to 5"). Nothing is saved until the owner presses the button.
  const hourOptions = HOUR_CHOICES.map((h) => ({ value: String(h), label: hourLabel(h) }));
  const closeOptions = CLOSE_HOUR_CHOICES.map((h) => ({ value: String(h), label: hourLabel(h) }));
  useCopilotSurface({
    route,
    title: editing ? "Change booking" : "Set up booking",
    realm: "client",
    fields: [
      {
        id: "booking-length",
        label: "Length of each booking",
        type: "select",
        value: String(draft.durationMin),
        options: LENGTH_CHOICES.map((m) => ({ value: String(m), label: lengthLabel(m) })),
      },
      { id: "booking-from", label: "Bookings from (India time)", type: "select", value: String(draft.from), options: hourOptions },
      { id: "booking-to", label: "Bookings until (India time)", type: "select", value: String(draft.to), options: closeOptions },
      { id: "booking-calendar-id", label: "Which calendar", type: "text", value: draft.calendarId },
    ],
    facts: [
      { key: "calendar_connected", label: "A Google Calendar is chosen", value: draft.credentialId ? "yes" : "no" },
      { key: "booking_days", label: "Days it takes bookings", value: WEEKDAYS.filter((w) => draft.days.includes(w.day)).map((w) => w.long).join(", ") || "none" },
      { key: "booking_hours", label: "Booking hours", value: hoursLabel(draft) },
    ],
    apply: (items) => {
      for (const item of items) {
        const raw = asText(item.value);
        const n = Number(raw);
        if (item.field_id === "booking-length" && LENGTH_CHOICES.includes(n)) setDraft((d) => ({ ...d, durationMin: n }));
        if (item.field_id === "booking-from" && HOUR_CHOICES.includes(n)) setDraft((d) => ({ ...d, from: n, perDay: null }));
        if (item.field_id === "booking-to" && CLOSE_HOUR_CHOICES.includes(n)) setDraft((d) => ({ ...d, to: n, perDay: null }));
        if (item.field_id === "booking-calendar-id" && raw.trim()) setDraft((d) => ({ ...d, calendarId: raw.trim() }));
      }
    },
  });

  const formId = useId();
  const [kept, setKept] = useState<"calendar" | "sheet">("calendar");
  const [sheet, setSheet] = useState(() => ({ ...newSheetDraft("", "existing"), ...SAMPLE.file() }));
  const [columns, setColumns] = useState<SheetColumns>(SAMPLE.columns);
  const valid = useFormValidation();
  const blocked = !draft.credentialId
    ? "Connect a Google Calendar first."
    : draft.days.length === 0
      ? "Pick at least one day."
      : null;
  const hoursHint =
    draft.to % 24 === draft.from
      ? "India time. Any time of the day."
      : draft.to < draft.from
        ? "India time. Runs past midnight into the next day."
        : "India time. Times outside these are never offered or booked.";
  const toggleDay = (day: number) =>
    setDraft((d) => ({
      ...d,
      perDay: null,
      days: d.days.includes(day) ? d.days.filter((x) => x !== day) : [...d.days, day].sort((a, b) => a - b),
    }));

  const submit = useAsyncAction(
    async () => {
      await onSave(
        bookingTools(draft, {
          check: check?.name ?? uniqueName("find_free_times", takenNames),
          book: book?.name ?? uniqueName("book_the_time", takenNames),
        }),
      );
      onDone();
    },
    { errorDisplay: "inline" },
  );
  useUnsavedGuard(dirty && submit.status !== "success");
  const busy = submit.status === "pending";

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
        {kept === "sheet" ? (
          <div className="mt-5 space-y-6">
            <SpreadsheetField session={session} value={sheet} onChange={setSheet} valid={valid} />
            {sheetReady(sheet) ? (
              <>
                <SheetColumnRows headings={SAMPLE.headings} value={columns} onChange={setColumns} />
                <FreeTimes days={SAMPLE.days} unread={SAMPLE.unread()} onReadAgain={() => undefined} />
              </>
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
        </SettingRows>
        )}

        {kept === "sheet" ? null : <Disclosure variant="inline" headingLevel={4} title="Advanced" className="mt-2">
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
            waitingFor={kept === "sheet" ? (sheetReady(sheet) ? null : "Choose a spreadsheet first.") : blocked}
            successLabel="Saved"
          >
            {saveLabel}
          </ActionButton>
        </FormFoot>
      </div>
    </form>
  );
}
