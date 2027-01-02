"use client";

/**
 * The people a business expects, by day, and the calls and WhatsApps of their bookings (D-1332,
 * D-1333, D-1400; docs/APPOINTMENTS.md §5 and §8). In code it is always `appointment`; what a person reads is the
 * business's own word (`lib/api/ownWords`).
 */

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import { apiRequest, apiUpload, type Session } from "./client";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type Appointment = Schemas["AppointmentOut"];
export type AppointmentCallKind = NonNullable<Appointment["next_call"]>["kind"];
/** `appointments/rules.NoCall`, worded by the page. */
export type NoCall = NonNullable<Appointment["no_call_reason"]>;
export type AppointmentDetail = Schemas["AppointmentDetailOut"];
export type AppointmentStep = AppointmentDetail["steps"][number];
export type AppointmentDay = Schemas["DayOut"];
export type AppointmentDays = Schemas["DaysOut"];
export type NextCall = Schemas["NextCallPreviewOut"];
/** Some days in a row for a calendar: when the business is open, and who is booked. */
export type AppointmentSpan = Schemas["SpanOut"];
export type SpanDay = AppointmentSpan["days"][number];
/** `just_booked` is for one person added by hand; a list says nothing of it. */
export type AppointmentIn = Omit<Schemas["AppointmentIn"], "just_booked"> & Partial<Pick<Schemas["AppointmentIn"], "just_booked">>;
export type AppointmentPatch = Schemas["AppointmentEditIn"];
export type ListRead = Schemas["ListReadOut"];
export type ListAdded = Schemas["BookingListAddedOut"];
/** Which of `headers` each part was read from, by its place; null where the list has none. */
export type ListColumns = Schemas["ListColumnsOut"];
export type ListColumn = keyof ListColumns;
export type AppointmentSettings = Schemas["AppointmentSettingsOut"];
/** What a client may set. Null in a save follows the platform's value again. */
export type AppointmentChoices = Pick<
  AppointmentSettings,
  | "shown"
  | "agent_id"
  | "reminder_on"
  | "reminder_minutes"
  | "evening_at"
  | "tries"
  | "retry_minutes"
  | "late_on"
  | "late_minutes"
  | "duration_minutes"
  | "booked_message_on"
  | "booked_message_address"
  | "reminder_by"
  | "reply_wait_minutes"
  | "late_by"
  | "after_on"
  | "after_by"
  | "after_days"
  | "after_at"
>;
/** One WhatsApp of a booking, as its reader sees it. */
export type BookingMessage = AppointmentSettings["messages"][number];
export type BookingMessageKind = BookingMessage["kind"];
/** How a booking reaches somebody: a call, a WhatsApp, or a WhatsApp and then a call. */
export type ReachBy = AppointmentSettings["reminder_by"];
type CalendarRef = NonNullable<Schemas["AppointmentSettingsIn"]["calendar"]>;

const ROOT = "/v1/appointments";
const one = (id: string) => `${ROOT}/${id}`;

export const appointmentKeys = {
  /** Every read of the account's bookings: a write moves the day, the strip and the person at once. */
  all: (org: string) => ["appointments", org] as const,
  day: (org: string, day: string) => ["appointments", org, "day", day] as const,
  days: (org: string, from: string, days: number) => ["appointments", org, "days", from, days] as const,
  span: (org: string, from: string, days: number, withWhom: string | null) => ["appointments", org, "span", from, days, withWhom] as const,
  one: (org: string, id: string) => ["appointments", org, "one", id] as const,
  nextCall: (org: string, startsAt: string, justBooked: boolean) => ["appointments", org, "next-call", startsAt, justBooked] as const,
  people: (org: string) => ["appointments", org, "people"] as const,
  settings: (org: string) => ["appointment-settings", org] as const,
};

const MINUTE_MS = 60_000;

/** One day's list. Read again each minute on the day itself: who is late changes with the clock
 *  alone, which nothing announces. */
export function useAppointments(session: Session, day: string, isToday: boolean, enabled = true): UseQueryResult<AppointmentDay> {
  return useQuery({
    enabled,
    queryKey: appointmentKeys.day(session.orgSlug, day),
    queryFn: () => apiRequest<AppointmentDay>(session, `${ROOT}?day=${day}`),
    refetchInterval: untilRefused(() => (isToday ? MINUTE_MS : false)),
  });
}

export function useAppointmentDays(session: Session, from: string, days: number): UseQueryResult<AppointmentDays> {
  return useQuery({
    queryKey: appointmentKeys.days(session.orgSlug, from, days),
    queryFn: () => apiRequest<AppointmentDays>(session, `${ROOT}/days?from=${from}&days=${days}`),
  });
}

/** What a calendar shows. The days stepped away from stay drawn until the next ones are read. */
export function useAppointmentSpan(
  session: Session,
  from: string,
  days: number,
  { withWhom, live }: { withWhom: string | null; live: boolean },
): UseQueryResult<AppointmentSpan> {
  return useQuery({
    queryKey: appointmentKeys.span(session.orgSlug, from, days, withWhom),
    queryFn: () =>
      apiRequest<AppointmentSpan>(session, `${ROOT}/span?from=${from}&days=${days}${withWhom ? `&with=${encodeURIComponent(withWhom)}` : ""}`),
    placeholderData: keepPreviousData,
    // Who is late changes with the clock alone, as on the day's list.
    refetchInterval: untilRefused(() => (live ? MINUTE_MS : false)),
  });
}

export function useAppointment(session: Session, id: string): UseQueryResult<AppointmentDetail> {
  return useQuery({
    queryKey: appointmentKeys.one(session.orgSlug, id),
    queryFn: () => apiRequest<AppointmentDetail>(session, one(id)),
  });
}

/** When one at this time would be called or messaged, said before it is saved. */
export function useNextCall(session: Session, startsAt: string | null, justBooked = false): UseQueryResult<NextCall> {
  return useQuery({
    queryKey: appointmentKeys.nextCall(session.orgSlug, startsAt ?? "", justBooked),
    queryFn: () =>
      apiRequest<NextCall>(session, `${ROOT}/next-call?starts_at=${encodeURIComponent(startsAt ?? "")}${justBooked ? "&just_booked=true" : ""}`),
    enabled: startsAt !== null,
  });
}

/** The names already used for who a booking is with. */
export function useAppointmentPeople(session: Session): UseQueryResult<{ with_whom: string[] }> {
  return useQuery({
    queryKey: appointmentKeys.people(session.orgSlug),
    queryFn: () => apiRequest<{ with_whom: string[] }>(session, `${ROOT}/people`),
  });
}

export function useAppointmentSettings(session: Session, enabled = true): UseQueryResult<AppointmentSettings> {
  return useQuery({
    enabled,
    queryKey: appointmentKeys.settings(session.orgSlug),
    queryFn: () => apiRequest<AppointmentSettings>(session, `${ROOT}/settings`),
    // Every screen's menu asks it, and a change is announced (`lib/live/topics`).
    staleTime: 10 * MINUTE_MS,
  });
}

const SHOWN_KEPT = "whyb.bookings-shown.";
const still = () => () => {};

function shownKept(slug: string): boolean {
  try {
    return window.localStorage.getItem(SHOWN_KEPT + slug) === "1";
  } catch {
    return false;
  }
}

/** Whether the page is in this account's menu. Until the server answers it is what this browser last
 *  heard, so the menu and the phone's bar do not change under a finger at every opening. */
export function useAppointmentsShown(session: Session): boolean {
  const slug = session.orgSlug;
  const shown = useAppointmentSettings(session).data?.shown;
  useEffect(() => {
    if (shown === undefined) return;
    try {
      if (shown) window.localStorage.setItem(SHOWN_KEPT + slug, "1");
      else window.localStorage.removeItem(SHOWN_KEPT + slug);
    } catch {
      // Storage is closed: the menu fills in once the answer comes.
    }
  }, [shown, slug]);
  // The server draws the page without this browser's storage, so the first paint does too.
  const kept = useSyncExternalStore(still, () => shownKept(slug), () => false);
  return shown ?? kept;
}

/** After a write: the booking as the server now has it goes straight into every day on screen, then
 *  the family is read again, because a move takes it to another day and changes the counts. */
function settle(client: QueryClient, org: string, saved: Appointment | undefined): Promise<unknown> {
  if (saved) {
    client.setQueriesData<AppointmentDay>({ queryKey: [...appointmentKeys.all(org), "day"] }, (day) =>
      day && { ...day, items: day.items.map((item) => (item.id === saved.id ? { ...item, ...saved } : item)) },
    );
    client.setQueriesData<AppointmentSpan>({ queryKey: [...appointmentKeys.all(org), "span"] }, (span) =>
      span && { ...span, items: span.items.map((item) => (item.id === saved.id ? { ...item, ...saved } : item)) },
    );
    client.setQueryData<AppointmentDetail>(appointmentKeys.one(org, saved.id), (now) => now && { ...now, ...saved });
  }
  return Promise.all(
    // A booking moves its person's stage, and the list of people shows it.
    [appointmentKeys.all(org), ["leads", org], ["lead", org]].map((queryKey) => client.invalidateQueries({ queryKey })),
  );
}

export function useAddAppointment(session: Session): UseMutationResult<Appointment, Error, AppointmentIn> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiRequest<Appointment>(session, ROOT, { method: "POST", body }),
    onSettled: (saved) => settle(client, session.orgSlug, saved),
  });
}

export function useChangeAppointment(
  session: Session,
): UseMutationResult<Appointment, Error, { id: string; change: AppointmentPatch }> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, change }) => apiRequest<Appointment>(session, one(id), { method: "PATCH", body: change }),
    // After a refusal too: it usually means somebody else changed it first.
    onSettled: (saved) => settle(client, session.orgSlug, saved),
  });
}

export function useMarkArrived(session: Session): UseMutationResult<Appointment, Error, { id: string; arrived: boolean }> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, arrived }) =>
      apiRequest<Appointment>(session, `${one(id)}/arrived`, { method: "POST", body: { arrived } }),
    onSettled: (saved) => settle(client, session.orgSlug, saved),
  });
}

export function useCancelAppointment(session: Session): UseMutationResult<Appointment, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiRequest<Appointment>(session, `${one(id)}/cancel`, { method: "POST" }),
    onSettled: (saved) => settle(client, session.orgSlug, saved),
  });
}

/** Move it to the time they asked for on the call. */
export function useTakeWantedTime(session: Session): UseMutationResult<Appointment, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiRequest<Appointment>(session, `${one(id)}/take-wanted-time`, { method: "POST" }),
    onSettled: (saved) => settle(client, session.orgSlug, saved),
  });
}

/** They are to come although the business is closed that day, and are reminded as ever. */
export function useKeepAppointment(session: Session): UseMutationResult<Appointment, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiRequest<Appointment>(session, `${one(id)}/keep`, { method: "POST" }),
    onSettled: (saved) => settle(client, session.orgSlug, saved),
  });
}

export function useCallNow(session: Session): UseMutationResult<Appointment, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiRequest<Appointment>(session, `${one(id)}/call-now`, { method: "POST" }),
    onSettled: (saved) => settle(client, session.orgSlug, saved),
  });
}

/** A list as it was given: a file, or what was pasted, and the day it is for where its rows name none.
 *  Sent again whole when a column is corrected, because nothing of it is kept until it is added. */
export type ListSource = ({ file: File } | { text: string }) & { day: string };

export function useReadList(
  session: Session,
): UseMutationResult<ListRead, Error, { source: ListSource; columns?: ListColumns }> {
  return useMutation({
    mutationFn: ({ source, columns }) => {
      const form = new FormData();
      if ("file" in source) form.append("file", source.file);
      else form.append("pasted", source.text);
      form.append("day", source.day);
      if (columns) form.append("columns", JSON.stringify(columns));
      return apiUpload<ListRead>(session, `${ROOT}/list/read`, form);
    },
  });
}

export function useAddList(session: Session): UseMutationResult<ListAdded, Error, AppointmentIn[]> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (rows) => apiRequest<ListAdded>(session, `${ROOT}/list`, { method: "POST", body: { rows } }),
    onSettled: () => settle(client, session.orgSlug, undefined),
  });
}

/** Only what changed is sent; a null goes back to the platform's value. */
export type SettingsChange = { [K in keyof AppointmentChoices]?: AppointmentChoices[K] | null } & { calendar?: CalendarRef | null };

export function useSaveAppointmentSettings(
  session: Session,
): UseMutationResult<AppointmentSettings, Error, SettingsChange> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change) =>
      apiRequest<AppointmentSettings>(session, `${ROOT}/settings`, { method: "PUT", body: change }),
    onSuccess: (saved) => {
      client.setQueryData(appointmentKeys.settings(session.orgSlug), saved);
      // Every booking's next call is worked out from these.
      return client.invalidateQueries({ queryKey: appointmentKeys.all(session.orgSlug) });
    },
  });
}
