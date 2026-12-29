"use client";

/**
 * The people a business expects, by day, and the calls their bookings place (D-1332, D-1333;
 * docs/APPOINTMENTS.md §5). In code it is always `appointment`; what a person reads is the
 * business's own word (`lib/api/ownWords`).
 */

import {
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

/* ---- BY HAND until the generated schema holds these routes: then each becomes
 *      `components["schemas"][…]`, field for field as docs/APPOINTMENTS.md §5 has them. ---- */

export type AppointmentState = "booked" | "coming" | "wants_time" | "no_answer" | "arrived" | "cancelled";
export type AppointmentCallKind = "reminder" | "late";

/** `appointments/rules.NoCall`, worded by the page. */
export type NoCall = "off" | "too_late" | "no_number" | "answered" | "over" | "no_agent" | "refused" | "account";

export interface Appointment {
  id: string;
  starts_at: string;
  ends_at: string;
  name: string | null;
  /** Null for a calendar event that carries no number: shown, never called. */
  phone_e164: string | null;
  lead_id: string | null;
  with_whom: string | null;
  state: AppointmentState;
  needs_you: boolean;
  late: boolean;
  wanted_at: string | null;
  wanted_words: string | null;
  next_call: { kind: AppointmentCallKind; at: string } | null;
  /** Why no call is planned, when none is. */
  no_call_reason: NoCall | null;
  last_call: { kind: AppointmentCallKind; at: string; reached: boolean } | null;
  calls_made: number;
  /** When they last told the agent something about it. */
  answered_at: string | null;
  arrived_at: string | null;
  source: "call" | "typed" | "list" | "calendar";
  calendar: "in_step" | "waiting" | "problem" | null;
  updated_at: string;
}

export interface AppointmentStep {
  kind: string;
  at: string;
  by: "person" | "agent" | "caller" | "calendar" | "system";
  by_name: string | null;
  call_id: string | null;
  from_at: string | null;
  to_at: string | null;
}

export type AppointmentDetail = Appointment & { steps: AppointmentStep[] };

export interface AppointmentDay {
  day: string;
  today: string;
  counts: {
    total: number;
    arrived: number;
    coming: number;
    needs_you: number;
    not_asked: number;
    cancelled: number;
  };
  next: { id: string; name: string | null; phone_e164: string | null; starts_at: string } | null;
  items: Appointment[];
}

export interface AppointmentDays {
  days: { day: string; total: number; needs_you: number }[];
}

export interface NextCall {
  at: string | null;
  kind: AppointmentCallKind | null;
  agent_name: string | null;
  reason: NoCall | null;
}

export interface AppointmentIn {
  name?: string | null;
  phone: string;
  starts_at: string;
  duration_minutes?: number;
  with_whom?: string | null;
}

export interface AppointmentPatch {
  expected_updated_at: string;
  /** Empty takes the name away; left out, it stays. */
  name?: string;
  phone?: string;
  starts_at?: string;
  duration_minutes?: number;
  /** As `name`. */
  with_whom?: string;
}

export type ListColumn = "name" | "phone" | "day" | "time" | "with_whom";
/** Which of `headers` each part was read from, by its place; null where the list has none. */
export type ListColumns = Record<ListColumn, number | null>;

export interface ListRead {
  rows: { row: number; name: string | null; phone: string; starts_at: string; with_whom: string | null }[];
  /** `said`: the row's own words, for its owner to find it in the file. */
  left_out: { row: number; why: "no_phone" | "no_time" | "no_day" | "past" | "twice"; said: string }[];
  columns: ListColumns;
  headers: string[];
}

export interface ListAdded {
  added: number;
  already_there: number;
  left_out: number;
}

/** What a client may set. Null in a save follows the platform's value again. */
export interface AppointmentChoices {
  shown: boolean;
  agent_id: string | null;
  reminder_on: boolean;
  reminder_minutes: number;
  /** "HH:MM", India time. */
  evening_at: string;
  tries: number;
  retry_minutes: number;
  late_on: boolean;
  late_minutes: number;
  duration_minutes: number;
}

interface CalendarRef {
  credential_id: string;
  calendar_id: string;
}

export interface AppointmentSettings extends AppointmentChoices {
  agent_name: string | null;
  /** The names of the values the client chose; the rest follow the platform. */
  own: string[];
  choices: {
    reminder_minutes: number[];
    evening_at: string[];
    tries: number[];
    retry_minutes: number[];
    late_minutes: number[];
    duration_minutes: number[];
  };
  agents: { id: string; name: string }[];
  calendars: (CalendarRef & { label: string })[];
  says: { reminder: string | null; late: string | null };
  /** The one they are kept in; `state` is null while none is chosen. `problem` is a code
   *  (`calendar_sync._Gone`), worded by the page. */
  calendar: {
    credential_id: string | null;
    calendar_id: string | null;
    state: "in_step" | "checking" | "problem" | null;
    problem: string | null;
    last_checked_at: string | null;
    take_new_events: boolean;
  };
}

/* ---- end of the types written by hand ---- */

const ROOT = "/v1/appointments";
const one = (id: string) => `${ROOT}/${id}`;

export const appointmentKeys = {
  /** Every read of the account's bookings: a write moves the day, the strip and the person at once. */
  all: (org: string) => ["appointments", org] as const,
  day: (org: string, day: string) => ["appointments", org, "day", day] as const,
  days: (org: string, from: string, days: number) => ["appointments", org, "days", from, days] as const,
  one: (org: string, id: string) => ["appointments", org, "one", id] as const,
  nextCall: (org: string, startsAt: string) => ["appointments", org, "next-call", startsAt] as const,
  people: (org: string) => ["appointments", org, "people"] as const,
  settings: (org: string) => ["appointment-settings", org] as const,
};

const MINUTE_MS = 60_000;

/** One day's list. Read again each minute on the day itself: who is late changes with the clock
 *  alone, which nothing announces. */
export function useAppointments(session: Session, day: string, isToday: boolean): UseQueryResult<AppointmentDay> {
  return useQuery({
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

export function useAppointment(session: Session, id: string): UseQueryResult<AppointmentDetail> {
  return useQuery({
    queryKey: appointmentKeys.one(session.orgSlug, id),
    queryFn: () => apiRequest<AppointmentDetail>(session, one(id)),
  });
}

/** When one at this time would be called, said before it is saved. */
export function useNextCall(session: Session, startsAt: string | null): UseQueryResult<NextCall> {
  return useQuery({
    queryKey: appointmentKeys.nextCall(session.orgSlug, startsAt ?? ""),
    queryFn: () => apiRequest<NextCall>(session, `${ROOT}/next-call?starts_at=${encodeURIComponent(startsAt ?? "")}`),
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

export function useAppointmentSettings(session: Session): UseQueryResult<AppointmentSettings> {
  return useQuery({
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
