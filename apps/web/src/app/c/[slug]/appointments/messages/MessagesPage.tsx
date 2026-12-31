"use client";

/**
 * HOW A BOOKING REACHES PEOPLE (D-1400): a WhatsApp or a call when they book, before their time, if
 * they do not come and after the visit. Opened from the page of bookings and from Settings.
 *
 * The previews are the server's words for this business (`messages`), and what stops each is the
 * server's answer (`state`). Everything saves at once, and only what was changed is sent.
 */

import { Bell } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { PlaceTile } from "@/components/console/placeMark";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useAppointmentSettings, useSaveAppointmentSettings, type AppointmentSettings, type SettingsChange } from "@/lib/api/appointments";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords, type OwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { say } from "@/lib/words/say";

import { BookingsTurnedOff } from "../BookingsTurnedOff";
import { AfterTheVisit, BeforeTheTime, CallsAndCalendar, IfTheyDoNotCome, WhenTheyBook, askPip } from "./MessageCards";
import { WORDS, pageName } from "./messageWords";
import { changesOf, withChange, type Draft } from "./settingsDraft";
import { WhatsAppStrip } from "./WhatsAppStrip";

export function MessagesPage() {
  const { session, href } = useClientRealm();
  const words = useOwnWords();
  const read = useAppointmentSettings(session);
  const title = pageName(words.Booking);
  useCopilotSurface({
    route: "/c/{slug}/appointments",
    title,
    realm: "client",
    fields: [],
    facts: [{ key: "what_is_here", label: "What this page holds", value: WORDS.whatIsHere }],
    apply: noFill,
  });
  if (read.data?.shown === false) return <BookingsTurnedOff bookings={words.bookings} offered={read.data.offered.page} />;
  return (
    <>
      <PageTop title={title} mark={<PlaceTile place="sea" icon={Bell} />} back={{ href: href(`/c/${session.orgSlug}/appointments`), label: words.Bookings }} />
      <PageStack rows className="@container">
        {read.data ? (
          <Messages read={read.data} words={words} again={<ReadAgainFailed what={say("These settings did not load again.")} read={read} />} />
        ) : (
          <Panel>
            {read.error ? (
              <ProblemNotice what={say("These settings did not load.")} error={read.error} onRetry={() => void read.refetch()} />
            ) : (
              <Skeleton rows={6} label={say("Loading the call settings")} />
            )}
          </Panel>
        )}
      </PageStack>
    </>
  );
}

function Messages({ read, words, again }: { read: AppointmentSettings; words: OwnWords; again: ReactNode }) {
  const { session } = useClientRealm();
  const { booked, reminder, late, after } = read.offered;
  const formId = useId();
  const write = useWriteAccess(session, "org:manage", say("change these"));
  const save = useSaveAppointmentSettings(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: WORDS.saved });
  const [asked, setAsked] = useState<SettingsChange>({});
  // Measured against what is in force now: a value the server has taken meanwhile is no change.
  const change = changesOf(read, asked);
  const dirty = Object.keys(change).length > 0;
  useUnsavedGuard(dirty);
  const draft: Draft = {
    now: withChange(read, change),
    locked: !write.allowed || save.isPending,
    set: (next) => setAsked((was) => changesOf(read, { ...was, ...next })),
  };
  return (
    <form
      id={formId}
      noValidate
      className="flex min-w-0 flex-col gap-(--panel-gap)"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !draft.locked) save.mutate(change, { onSuccess: () => setAsked({}) });
      }}
    >
      {again}
      <RestrictionNote reason={write.reason} />
      {/* A moment WHYB Voice has off for everybody is not here at all: nothing this business set would be used. */}
      {booked || reminder || late || after ? <WhatsAppStrip whatsapp={read.whatsapp} /> : null}
      {booked ? <WhenTheyBook draft={draft} addressSaved={read.booked_message_address} /> : null}
      {reminder ? <BeforeTheTime draft={draft} onChangeWords={() => askPip.reminder(words.booking)} /> : null}
      {late ? <IfTheyDoNotCome draft={draft} onChangeWords={askPip.late} /> : null}
      {after ? <AfterTheVisit draft={draft} /> : null}
      <CallsAndCalendar draft={draft} />
      {dirty || save.isPending ? (
        <div className="settings-enter sticky -bottom-4 z-sticky -mx-4 -mb-16 space-y-3 border-t border-line bg-surface px-4 py-3 sm:mx-0 sm:rounded-t-card sm:border-x lg:-bottom-8 lg:-mb-20">
          {save.error ? <ProblemNotice error={save.error} /> : null}
          <div className="flex gap-2.5 sm:justify-end">
            <ActionButton
              variant="secondary"
              className="flex-1 sm:flex-none"
              disabled={save.isPending}
              onClick={() => {
                save.reset();
                setAsked({});
              }}
            >
              {say("Cancel")}
            </ActionButton>
            <ActionButton
              type="submit"
              form={formId}
              className="flex-1 sm:flex-none"
              status={feedback.status}
              retryable={retryCanCure(save.error)}
              pendingLabel={say("Saving…")}
              successLabel={say("Saved")}
            >
              {WORDS.save}
            </ActionButton>
          </div>
        </div>
      ) : null}
    </form>
  );
}
