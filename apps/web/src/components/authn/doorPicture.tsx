/* eslint-disable @next/next/no-img-element -- argued in `components/brand.tsx`: no `sharp` in this lockfile. */
import { CalendarCheck, PhoneForwarded, PhoneIncoming, PhoneOutgoing, type LucideIcon } from "lucide-react";

import { VoiceWave } from "@/components/illustration/voiceWave";

/**
 * The picture beside every public door: our own light, with the voice field moving over it. On a
 * phone it is a band above the form, left out when the phone is held sideways; from `lg` it is the left half. The client doors stand a card
 * on it that says what an agent does, and nothing in it is a claim the site does not make: each
 * line is a job from `/solutions`, and the marks are tools it works with, never customers.
 */
const JOBS: readonly { icon: LucideIcon; name: string; words: string }[] = [
  { icon: PhoneIncoming, name: "Answers your phone", words: "Day and night, in three languages." },
  { icon: PhoneOutgoing, name: "Calls new leads", words: "Asks your questions, marks who is hot." },
  { icon: CalendarCheck, name: "Books a time", words: "In your Google Calendar, during the call." },
  { icon: PhoneForwarded, name: "Passes calls to you", words: "When a caller asks for a person." },
];

const TOOLS: readonly { name: string; mark: string }[] = [
  { name: "WhatsApp", mark: "whatsapp.svg" },
  { name: "Google Sheets", mark: "google-sheets.svg" },
  { name: "Google Calendar", mark: "google-calendar.svg" },
  { name: "HubSpot", mark: "hubspot.png" },
  { name: "Zoho CRM", mark: "zoho.ico" },
];

const LIGHT = "/brand/home/voice.webp";

export function DoorPicture({ about }: { about: boolean }) {
  return (
    <aside
      aria-label={about ? "What WHYB Voice does" : undefined}
      aria-hidden={about ? undefined : true}
      className="order-first p-2 max-lg:[@media(max-height:30rem)]:hidden lg:sticky lg:top-0 lg:h-dvh lg:p-3"
    >
      <div className="relative isolate flex h-20 items-center justify-center overflow-hidden rounded-3xl bg-brand-soft sm:h-32 lg:h-full lg:p-8">
        <picture>
          <source media="(max-width: 1023px)" srcSet="/brand/home/voice-small.webp" width={400} height={400} />
          <img src={LIGHT} alt="" width={720} height={720} className="absolute inset-0 z-below size-full object-cover" />
        </picture>
        <VoiceWave className="text-white" />
        {about ? (
          <div className="relative hidden w-full max-w-md rounded-3xl bg-surface p-8 lg:block xl:p-10">
            <p className="text-2xl leading-8 tracking-[-0.015em] text-ink">One agent for your phone</p>
            <ul className="mt-7 flex flex-col gap-6">
              {JOBS.map(({ icon: Icon, name, words }) => (
                <li key={name} className="flex items-center gap-4">
                  {/* The bubble of our logo. */}
                  <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-[34%] rounded-br-none bg-brand">
                    <Icon className="size-5 text-white" strokeWidth={2} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-base leading-6 font-emphasis text-ink">{name}</span>
                    <span className="block text-base leading-6 text-pretty text-ink-muted">{words}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line pt-6">
              <p className="text-base text-ink-muted">Works with</p>
              <ul className="flex items-center gap-4">
                {TOOLS.map(({ name, mark }) => (
                  <li key={name}>
                    <img src={`/brand/services/${mark}`} alt={name} title={name} width={26} height={26} className="size-[26px] object-contain" />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
