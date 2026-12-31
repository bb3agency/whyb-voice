import type {
  Appointment,
  AppointmentDay,
  AppointmentDetail,
  AppointmentSettings,
  AppointmentStep,
} from "@/lib/api/appointments";

/** `GET /v1/appointments/settings` of a business that takes bookings, following the platform's values. */
export const BOOKINGS_SETTINGS: AppointmentSettings = {
  offered: { page: true, booked: true, reminder: true, late: true, after: true },
  shown: true,
  agent_id: "agent-1",
  agent_name: "Asha",
  reminder_on: true,
  reminder_minutes: 120,
  evening_at: "19:00:00",
  tries: 1,
  retry_minutes: 20,
  late_on: false,
  late_minutes: 10,
  duration_minutes: 30,
  booked_message_on: false,
  booked_message_address: true,
  address: "2nd floor, Main Road, Madhapur",
  reminder_by: "call",
  reply_wait_minutes: 30,
  late_by: "call",
  after_on: false,
  after_by: "whatsapp",
  after_days: 1,
  after_at: "11:00:00",
  after_talk_minutes: 180,
  least_notice_percent: 50,
  whatsapp: { state: "ready", number: "+91 90000 00020" },
  messages: [
    {
      kind: "booked",
      title: "Booking confirmed",
      body: "Your booking with *Sri Homes* is confirmed.\n\n*When*\nWednesday 30 December, 4:30 pm\n\n*Where*\n2nd floor, Main Road, Madhapur\n\nCall +91 90000 00020 if you need to change it.",
      buttons: [],
      state: "ready",
    },
    {
      kind: "reminder",
      title: "Booking reminder",
      body: "You have a booking with *Sri Homes*.\n\n*When*\nToday, 4:30 pm\n\nAre you coming?",
      buttons: ["I'm coming", "Another time", "Cancel it"],
      state: "ready",
    },
    {
      kind: "late",
      title: "We missed you",
      body: "We were expecting you at *Sri Homes*.\n\n*Booked for*\nToday, 4:30 pm\n\nWould you like another time?",
      buttons: ["Yes, another time", "No, thank you"],
      state: "ready",
    },
    {
      kind: "after",
      title: "Thank you for visiting",
      body: "It was good to see you at *Sri Homes*.\n\nDo you have any questions for us?",
      buttons: ["Call me", "No, all good"],
      state: "ready",
    },
  ],
  own: [],
  choices: {
    reminder_minutes: [60, 90, 120],
    evening_at: ["18:00:00", "19:00:00"],
    tries: [0, 1, 2, 3],
    retry_minutes: [10, 20],
    late_minutes: [5, 10],
    duration_minutes: [15, 30],
    reply_wait_minutes: [15, 30],
    after_days: [0, 1, 2],
    after_at: ["11:00:00", "16:00:00"],
  },
  agents: [
    { id: "agent-1", name: "Asha" },
    { id: "agent-2", name: "Priya" },
  ],
  calendars: [{ credential_id: "cred-1", calendar_id: "primary", label: "Front desk" }],
  calendar: { credential_id: "cred-1", calendar_id: "primary", state: "in_step", problem: null, last_checked_at: null, take_new_events: false },
  says: { reminder: "Is this Ravi? You are booked at 4:30 today. Are you coming?", late: "We expected you at 4:30. Are you on your way?" },
};

/** The same for a business that takes none: not in the menu. */
export const NO_BOOKINGS_PAGE: AppointmentSettings = { ...BOOKINGS_SETTINGS, shown: false };

/** The day every booking here stands on; a test that shows it sets the clock to it. */
export const DAY = "2026-12-29";
export const at = (time: string, day = DAY): string => new Date(`${day}T${time}:00+05:30`).toISOString();

export function booking(over: Partial<Appointment> = {}): Appointment {
  const starts = over.starts_at ?? at("16:30");
  return {
    id: "ap-1",
    starts_at: starts,
    ends_at: new Date(Date.parse(starts) + 30 * 60_000).toISOString(),
    name: "Ravi Kumar",
    phone_e164: "+919800000101",
    lead_id: "lead-1",
    with_whom: null,
    state: "booked",
    needs_you: false,
    late: false,
    wanted_at: null,
    wanted_words: null,
    next_call: null,
    no_call_reason: null,
    last_call: null,
    last_message: null,
    calls_made: 0,
    answered_at: null,
    arrived_at: null,
    source: "typed",
    calendar: "in_step",
    updated_at: "2026-12-29T04:00:00Z",
    ...over,
  };
}

export function dayOf(items: Appointment[], over: Partial<AppointmentDay> = {}): AppointmentDay {
  const standing = items.filter((item) => item.state !== "cancelled");
  const count = (test: (item: Appointment) => boolean) => standing.filter(test).length;
  return {
    day: DAY,
    today: DAY,
    counts: {
      total: standing.length,
      arrived: count((item) => item.state === "arrived"),
      coming: count((item) => item.state === "coming"),
      needs_you: count((item) => item.needs_you),
      not_asked: count((item) => item.state === "booked"),
      cancelled: items.length - standing.length,
    },
    next: null,
    items,
    ...over,
  };
}

export function step(over: Partial<AppointmentStep> = {}): AppointmentStep {
  return { kind: "booked", at: at("12:00", "2026-12-26"), by: "agent", by_name: "Asha", call_id: null, from_at: null, to_at: null, ...over };
}

export const detail = (item: Appointment, steps: AppointmentStep[] = [step()]): AppointmentDetail => ({ ...item, steps });
