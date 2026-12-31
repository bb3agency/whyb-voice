"use client";

import { MessagesPage } from "./MessagesPage";

/** `/c/{slug}/appointments/messages`: how a booking reaches people. The route stays thin (D-196); the
 *  screen is `./MessagesPage.tsx`. */
export default function AppointmentMessagesPage() {
  return <MessagesPage />;
}
