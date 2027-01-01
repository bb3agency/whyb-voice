"use client";

import Link from "next/link";
import { CalendarCheck, ChevronRight } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { TintCard } from "@/components/console/lightCards";
import { ProblemNotice, RestrictionNote, ToggleSwitch } from "@/components/ui";
import { useAppointmentSettings, useSaveAppointmentSettings } from "@/lib/api/appointments";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { say } from "@/lib/words/say";

import { pageName } from "../appointments/messages/messageWords";
import { CardFoot, SWITCH_AT_THE_END } from "./cards";

/**
 * Whether the page of bookings is in this account's menu, and the way to how a booking reaches people
 * while it is. It starts as the business's details say, and any business may have it or be without it.
 */
export function BookingsPageCard({ className = "" }: { className?: string }) {
  const { session, href } = useClientRealm();
  const words = useOwnWords();
  const settings = useAppointmentSettings(session).data;
  const save = useSaveAppointmentSettings(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", say("turn this page on or off"));
  // Off for everybody, there is nothing here to turn on.
  if (!settings?.offered.page) return null;
  const { shown } = settings;
  return (
    <div id="bookings-page" className={`grid scroll-mt-24 ${className}`}>
      <TintCard icon={CalendarCheck} place="garden" title={say("{bookings} page", { bookings: words.Bookings })}>
        <div className="mt-3.5 space-y-3">
          <ToggleSwitch
            className={SWITCH_AT_THE_END}
            label={say("Show it in the menu")}
            hint={shown ? undefined : say("Who is coming each day, with calls that remind them.")}
            checked={shown}
            disabled={!write.allowed}
            status={feedback.status}
            onChange={(next) => feedback.run({ shown: next })}
          />
          <RestrictionNote reason={write.reason} />
          {save.error != null && <ProblemNotice error={save.error} />}
        </div>
        {shown ? (
          <CardFoot>
            <Link
              href={href(`/c/${session.orgSlug}/appointments/messages`)}
              className="flex items-center gap-1 border-t border-(--place)/20 pt-3 text-body font-semibold text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:text-brand-bright"
            >
              {pageName(words.Booking)}
              <ChevronRight aria-hidden className="size-4 shrink-0" />
            </Link>
          </CardFoot>
        ) : null}
      </TintCard>
    </div>
  );
}
