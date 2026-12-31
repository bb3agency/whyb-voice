import type { AppointmentChoices, AppointmentSettings, BookingMessage, SettingsChange } from "@/lib/api/appointments";

/** The values in force with what this person has changed on top, until it is saved. */
export type Draft = { now: AppointmentSettings; set: (change: SettingsChange) => void; locked: boolean };

/** What was changed, without what was put back to the value in force: that is no change. */
export function changesOf(read: AppointmentSettings, change: SettingsChange): SettingsChange {
  const same = (key: string) =>
    key === "calendar"
      ? (change.calendar?.credential_id ?? null) === read.calendar.credential_id && (change.calendar?.calendar_id ?? null) === read.calendar.calendar_id
      : change[key as keyof AppointmentChoices] === read[key as keyof AppointmentChoices];
  return Object.fromEntries(Object.entries(change).filter(([key]) => !same(key))) as SettingsChange;
}

/** The settings as they will stand once `change` is saved. */
export function withChange(read: AppointmentSettings, { calendar, ...values }: SettingsChange): AppointmentSettings {
  const now = { ...read, ...(values as Partial<AppointmentChoices>) };
  // How the calendar picked stands is not known until Google has been asked.
  if (calendar !== undefined) now.calendar = { ...read.calendar, credential_id: null, calendar_id: null, ...calendar, state: null, problem: null };
  return now;
}

/** How long a reply may be waited for with time left for the call after it. */
export const longestWait = ({ reminder_minutes: minutes, least_notice_percent: left }: AppointmentSettings): number =>
  Math.floor((minutes * (100 - left)) / 100);

/** The waits offered with a reminder this long before. */
export const waitsThatFit = (now: AppointmentSettings): number[] => now.choices.reply_wait_minutes.filter((wait) => wait <= longestWait(now));

/** A reminder change with, where both are used, the wait brought to one that still leaves time. */
export function withWait(now: AppointmentSettings, change: SettingsChange): SettingsChange {
  const next = withChange(now, change);
  const fits = waitsThatFit(next);
  const longest = fits.at(-1);
  if (next.reminder_by !== "both" || longest === undefined || fits.includes(next.reply_wait_minutes)) return change;
  return { ...change, reply_wait_minutes: longest };
}

export type WhatsAppState = AppointmentSettings["whatsapp"]["state"];

/** The WhatsApp of the business carries nothing at all; any other state is one message's own. After
 *  a refused payment the next message is still tried. */
const NOTHING_GOES: ReadonlySet<WhatsAppState> = new Set(["not_connected", "provider_setup", "reconnect", "account_problem"]);

export const whatsAppIsDown = (state: WhatsAppState): boolean => NOTHING_GOES.has(state);

export const messageOf = (now: AppointmentSettings, kind: BookingMessage["kind"]): BookingMessage | undefined =>
  now.messages.find((message) => message.kind === kind);
