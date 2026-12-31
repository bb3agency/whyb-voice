"use client";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { PageStack } from "@/components/console/panel";
import { useSaveAppointmentSettings } from "@/lib/api/appointments";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { say } from "@/lib/words/say";

/**
 * The page of a business that takes none, opened by its address. `offered`: it may be turned on here;
 * while WHYB Voice has it off for everybody there is nothing to press.
 */
export function BookingsTurnedOff({ bookings, offered }: { bookings: string; offered: boolean }) {
  const { session } = useClientRealm();
  const write = useWriteAccess(session, "org:manage", say("turn this page on"));
  const save = useSaveAppointmentSettings(session);
  const saving = useActionFeedback(save, { errorTitle: say("That was not saved") });
  if (!offered) {
    return (
      <PageStack>
        <EmptyState illustration={<EmptySketch kind="callbacks" />} message={say("This page is off")} />
      </PageStack>
    );
  }
  return (
    <PageStack>
      <EmptyState
        variant={write.allowed || write.reason === null ? "first-use" : "restricted"}
        illustration={<EmptySketch kind="callbacks" />}
        message={say("This page is off")}
        hint={write.reason ?? say("Turn it on to keep your {bookings} here and have people reminded by a call.", { bookings })}
        action={
          write.allowed ? (
            <ActionButton status={saving.status} retryable={saving.retryable} pendingLabel={say("Turning it on…")} onClick={() => saving.run({ shown: true })}>
              {say("Turn it on")}
            </ActionButton>
          ) : null
        }
      />
    </PageStack>
  );
}
