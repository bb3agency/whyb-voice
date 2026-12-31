"use client";

import { useSearchParams } from "next/navigation";

import { isISODate } from "@/components/arc/ist-dates";

import { AppointmentsScreen } from "./AppointmentsScreen";

/** `/c/{slug}/appointments`: who is coming, when, and the calls that remind them (D-1332). `?day=` opens
 *  that day, as an alert about somebody booked on it does. */
export default function AppointmentsPage() {
  const day = useSearchParams().get("day") ?? "";
  return <AppointmentsScreen key={day} opens={isISODate(day) ? day : null} />;
}
