"use client";

import { Check, MessageCircle } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import type { AppointmentSettings } from "@/lib/api/appointments";

import { FixButton, Mark } from "./parts";
import { STANDING, WORDS, connectedWords } from "./messageWords";

/** The business's own WhatsApp over the cards: that it can send, or what is wrong and the one press
 *  that puts it right. */
export function WhatsAppStrip({ whatsapp }: { whatsapp: AppointmentSettings["whatsapp"] }) {
  const { state, number } = whatsapp;
  const standing = state === "ready" ? null : STANDING[state];
  const title = standing?.title ?? connectedWords();
  return (
    <section aria-label={title} className="flex flex-wrap items-center gap-x-3 gap-y-3 rounded-[1.125rem] border border-line bg-surface px-4 py-3.5 @2xl:px-5">
      <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
        <Mark icon={MessageCircle} place="green" />
        <div className="min-w-0">
          <h2 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {title}
            <InfoTip label={WORDS.aboutWhatsApp} afterWords>
              <p>{WORDS.whoGetsOne}</p>
              {standing ? <p>{WORDS.charge}</p> : null}
            </InfoTip>
          </h2>
          <p className={`text-meta leading-5 ${standing?.tone === "warn" ? "text-warn" : "text-ink-muted"}`}>
            {standing ? standing.line : [number ? `${number}.` : null, WORDS.charge].filter(Boolean).join(" ")}
          </p>
        </div>
      </div>
      {standing ? standing.fix ? <FixButton fix={standing.fix} /> : null : <Check aria-hidden className="size-5 shrink-0 text-brand-strong dark:text-brand-bright" strokeWidth={2.4} />}
    </section>
  );
}
