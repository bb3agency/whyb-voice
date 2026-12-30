"use client";

/** The message the people rung are sent, as it will look, and the business's word that they agreed to
 *  it: nobody is messaged before the box is ticked and saved (`compliance/hand_over_optin`). */

import { MessageCircle } from "lucide-react";
import { useId } from "react";

import { Panel } from "@/components/console/panel";
import { ToggleSwitch } from "@/components/ui";
import type { HandoffOut } from "@/lib/api/agents";

import { CardHead, CardIcon, TickMark } from "./parts";

const PEOPLE = new Intl.ListFormat("en-IN", { type: "conjunction" });

export function WhatsAppCard({
  saved,
  on,
  anybody,
  unsaid,
  agreed,
  operator,
  onSwitch,
  onAgree,
}: {
  saved: HandoffOut;
  on: boolean;
  /** Somebody is on the list. */
  anybody: boolean;
  /** Names of those listed whom nobody has said agreed. */
  unsaid: readonly string[];
  /** The box as pressed here, or null as it was found. */
  agreed: boolean | null;
  /** One of us inside the account, who cannot speak for its staff. */
  operator: boolean;
  onSwitch: (on: boolean) => void;
  onAgree: (agreed: boolean) => void;
}) {
  const id = useId();
  const ticked = agreed ?? unsaid.length === 0;
  const [first, ...rest] = saved.whatsapp_preview.split("\n");
  const waiting = ticked ? null : agreed === false || unsaid.length === 0 ? "Nobody is messaged until you tick this." : `Not sent to ${PEOPLE.format(unsaid)} until you tick this.`;
  return (
    <Panel>
      <section aria-labelledby={id} className="@container">
        <CardHead
          id={id}
          title="WhatsApp to your team"
          line={on ? "Sent while their phone rings" : "Off. No message is sent."}
          icon={<CardIcon icon={MessageCircle} tone="brand" />}
          end={<ToggleSwitch checked={on} onChange={onSwitch} label={<span className="sr-only">Send the caller&apos;s details on WhatsApp</span>} />}
        />
        {on ? (
          <div className="mt-3.5 grid gap-3.5 @2xl:grid-cols-[1.25fr_1fr] @2xl:items-center @2xl:gap-5">
            <figure aria-label="The message, for a made-up caller" className="rounded-[0.875rem] rounded-tl-[0.25rem] bg-brand-soft/70 px-3.5 py-2.5 text-body text-ink [overflow-wrap:anywhere]">
              <p className="font-semibold">{first}</p>
              {rest.map((line, index) => (
                <p key={index}>{line}</p>
              ))}
            </figure>
            {anybody ? (
              <label className="flex min-h-11 cursor-pointer items-start gap-3 text-body text-ink has-disabled:cursor-default">
                <input
                  type="checkbox"
                  className="peer sr-only"
                  checked={ticked}
                  disabled={operator}
                  aria-describedby={waiting || operator ? `${id}-waiting` : undefined}
                  onChange={(event) => onAgree(event.target.checked)}
                />
                <TickMark className="mt-px size-6.5" />
                <span className="min-w-0">
                  {saved.whatsapp_notice.text}
                  {waiting || operator ? (
                    <span id={`${id}-waiting`} className={`mt-0.5 block text-meta leading-5 ${waiting ? "text-warn" : "text-ink-muted"}`}>
                      {[waiting, operator ? "Only the account can say this." : null].filter(Boolean).join(" ")}
                    </span>
                  ) : null}
                </span>
              </label>
            ) : null}
          </div>
        ) : null}
      </section>
    </Panel>
  );
}
