"use client";

import { Bell, CalendarCheck } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { LinkRow } from "@/components/console/linkRows";
import { RowValue } from "@/components/console/rowValue";
import { ProblemNotice, RestrictionNote, ToggleSwitch } from "@/components/ui";
import { useAppointmentSettings, useSaveAppointmentSettings } from "@/lib/api/appointments";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { say } from "@/lib/words/say";

import { pageName } from "../appointments/messages/messageWords";
import { FoldSection } from "../campaigns/FoldSection";

/**
 * Whether the page of bookings is in this account's menu, as one row of Settings that opens in place.
 * It starts as the business's details say, and any business may have it or be without it.
 */
export function BookingsPageRow() {
  const session = useClientSession();
  const words = useOwnWords();
  const settings = useAppointmentSettings(session).data;
  const save = useSaveAppointmentSettings(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", say("turn this page on or off"));
  // Off for everybody, there is nothing here to turn on.
  if (!settings?.offered.page) return null;
  const { shown } = settings;
  return (
    <FoldSection
      id="bookings-page"
      title={say("{bookings} page", { bookings: words.Bookings })}
      tone="settings"
      icon={CalendarCheck}
      value={<RowValue>{shown ? say("On") : say("Off")}</RowValue>}
    >
      <div className="space-y-3">
        <ToggleSwitch
          label={say("Show it in the menu")}
          hint={say("Who is coming each day, with calls that remind them.")}
          checked={shown}
          disabled={!write.allowed}
          status={feedback.status}
          onChange={(next) => feedback.run({ shown: next })}
        />
        <RestrictionNote reason={write.reason} />
        {save.error != null && <ProblemNotice error={save.error} />}
      </div>
    </FoldSection>
  );
}

/** The way to how a booking reaches people, for a business that has the page of them. */
export function BookingMessagesRow() {
  const { session, href } = useClientRealm();
  const words = useOwnWords();
  if (!useAppointmentSettings(session).data?.shown) return null;
  return (
    <ul data-fold-row className="overflow-hidden border-line bg-surface">
      <LinkRow href={href(`/c/${session.orgSlug}/appointments/messages`)} icon={Bell} place="sea" title={pageName(words.Booking)} />
    </ul>
  );
}
