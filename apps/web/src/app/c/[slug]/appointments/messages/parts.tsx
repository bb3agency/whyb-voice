"use client";

import { MessageCircle, Phone, Undo2, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useId, type ReactNode } from "react";

import { Field } from "@/components/arc/field";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, NOTICE_BAR, NOTICE_BASE, SECONDARY_BUTTON_SM, ToggleSwitch } from "@/components/ui";
import { FixInMeta } from "@/components/whatsapp/CallerMessages";
import { StyledWords } from "@/components/whatsapp/MessagePreview";
import type { BookingMessage, ReachBy } from "@/lib/api/appointments";
import { setupHref } from "@/lib/api/businessProfile";
import { useClientRealm } from "@/lib/api/session";
import { whatsappConnectPath } from "@/lib/api/whatsapp";
import type { Place } from "@/lib/places";
import { say } from "@/lib/words/say";

import { CardHead } from "../../agents/[agentId]/transfer/parts";
import { CANNOT_SEND_SHORT, FIX, MESSAGE_LABEL, MESSAGE_STANDING, NOT_CONNECTED_SHORT, REACH, WORDS, type Fix } from "./messageWords";
import { whatsAppIsDown, type WhatsAppState } from "./settingsDraft";

export function Mark({ icon: Icon, place }: { icon: LucideIcon; place: Place }) {
  return (
    <span aria-hidden data-place={place} className="grid size-9.5 shrink-0 place-items-center rounded-[0.6875rem] bg-(--place-tint) text-(--place)">
      <Icon className="size-5" />
    </span>
  );
}

const CARD = "rounded-[1.125rem] border border-line bg-surface p-4 @2xl:px-5 @2xl:py-4.5";

/** One moment of a booking: its switch, what is set on the left and what the person gets on the right
 *  (under it on a phone). */
export function MomentCard({
  icon,
  place,
  title,
  line,
  on,
  locked,
  onSwitch,
  side,
  children,
}: {
  icon: LucideIcon;
  place: Place;
  title: string;
  line: string;
  on: boolean;
  locked: boolean;
  onSwitch: (on: boolean) => void;
  side: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={CARD}>
      <CardHead
        id={id}
        title={title}
        line={line}
        icon={<Mark icon={icon} place={place} />}
        end={<ToggleSwitch label={<span className="sr-only">{title}</span>} checked={on} disabled={locked} onChange={onSwitch} />}
      />
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-4 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] @2xl:gap-6">
        <div className="min-w-0 space-y-3.5">{children}</div>
        <div className="min-w-0 space-y-3">{side}</div>
      </div>
    </section>
  );
}

/** What is set once for all of them. */
export function PlainCard({ icon, place, title, line, children }: { icon: LucideIcon; place: Place; title: string; line: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={CARD}>
      <CardHead id={id} title={title} line={line} icon={<Mark icon={icon} place={place} />} />
      <div className="mt-4">{children}</div>
    </section>
  );
}

export const LABEL = "text-meta leading-5 font-semibold text-ink";

/** Two short fields side by side, which a very narrow card puts one under the other. */
export const PAIR = "grid grid-cols-1 gap-3 @[22rem]:grid-cols-2";

export function SelectField({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={<span className={LABEL}>{label}</span>} className="flex flex-col justify-end">
      {(control) => (
        <select {...control} className={FIELD} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** One of the figures the server offers. */
export function FigureField({
  label,
  value,
  values,
  words,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  values: readonly number[];
  words: (value: number) => string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <SelectField
      label={label}
      value={String(value)}
      options={values.map((each) => ({ value: String(each), label: words(each) }))}
      disabled={disabled}
      onChange={(next) => onChange(Number(next))}
    />
  );
}

const SIGNS: Record<ReachBy, readonly LucideIcon[]> = { call: [Phone], whatsapp: [MessageCircle], both: [MessageCircle, Phone] };

/** A call, a WhatsApp or both, as tiles. WhatsApp can be chosen before it is connected: the tile says
 *  that it is not. */
export function ReachChoice<By extends ReachBy>({
  label,
  value,
  values,
  whatsapp,
  disabled,
  onChange,
}: {
  label: string;
  value: By;
  values: readonly By[];
  whatsapp: WhatsAppState;
  disabled: boolean;
  onChange: (by: By) => void;
}) {
  const name = useId();
  const short = !whatsAppIsDown(whatsapp) ? null : whatsapp === "not_connected" || whatsapp === "provider_setup" ? NOT_CONNECTED_SHORT : CANNOT_SEND_SHORT;
  return (
    <fieldset className="min-w-0">
      <legend className={LABEL}>{label}</legend>
      <div className={`mt-1.5 grid gap-2 ${values.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {values.map((by) => (
          <label
            key={by}
            data-place="green"
            className="press flex min-h-18.5 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-1.5 py-2 text-center text-ink-muted select-none has-checked:border-brand-strong has-checked:bg-(--place-tint)/60 has-checked:text-brand-strong has-checked:ring-1 has-checked:ring-brand-strong has-disabled:cursor-default has-disabled:opacity-60 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand dark:has-checked:text-brand-bright"
          >
            <input type="radio" name={name} value={by} checked={by === value} disabled={disabled} onChange={() => onChange(by)} className="sr-only" />
            <span aria-hidden className="flex gap-1.5">
              {SIGNS[by].map((Sign, at) => (
                <Sign key={at} className="size-4.75" />
              ))}
            </span>
            <span className="text-meta leading-4.5 font-semibold">
              {REACH[by]}
              {by === "whatsapp" && short ? <span className="block font-normal text-warn">{short}</span> : null}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** One quiet line under the fields: what happens next. */
export function Aside({ icon: Icon, place, children }: { icon: LucideIcon; place?: Place; children: ReactNode }) {
  return (
    <p
      data-place={place}
      className={`flex gap-2.5 rounded-xl px-3.5 py-2.5 text-body ${place ? "bg-(--place-tint) text-[color-mix(in_srgb,var(--place)_50%,var(--text))]" : "bg-app text-ink"}`}
    >
      <Icon aria-hidden className="mt-0.75 size-4.25 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** The one press that puts a trouble right: our WhatsApp page, or the owner's account at Meta. */
export function FixButton({ fix }: { fix: Fix }) {
  const { session, href } = useClientRealm();
  if (fix === "meta" || fix === "pay") return <FixInMeta session={session} button={FIX[fix]} />;
  return (
    <Link href={href(whatsappConnectPath(session.orgSlug))} className={SECONDARY_BUTTON_SM}>
      {FIX[fix]}
    </Link>
  );
}

export function Trouble({ tone, fix, children }: { tone: "warn" | "neutral"; fix: Fix | null; children: ReactNode }) {
  return (
    <div role="status" className={`${NOTICE_BASE} ${NOTICE_BAR[tone]} flex flex-wrap items-center gap-x-3 gap-y-2`}>
      <span className="min-w-0 flex-1 basis-44">{children}</span>
      {fix ? <FixButton fix={fix} /> : null}
    </div>
  );
}

/**
 * A WhatsApp of a booking as it stands on their phone: the title, the words, and the buttons they
 * tap. `tapped` draws an answer under it.
 */
export function ChatPreview({ message, tapped }: { message: BookingMessage; tapped?: string }) {
  const standing = MESSAGE_STANDING[message.state];
  return (
    <>
      <figure aria-label={MESSAGE_LABEL[message.kind]} className="rounded-2xl bg-[#e9e2d8] p-3.5 text-body text-ink [overflow-wrap:anywhere] dark:bg-ink/10">
        <div className="rounded-[0.8125rem] rounded-tl-[3px] bg-surface px-3.5 py-3 shadow-[0_1px_1px_rgb(12_31_23/0.08)]">
          <p className="mb-1.5 text-heading">{message.title}</p>
          <div className="space-y-2.5">
            {message.body.split(/\n{2,}/).map((part, at) => (
              <StyledWords key={at} text={part} />
            ))}
          </div>
        </div>
        {message.buttons.length > 0 ? (
          <ul data-place="sea" className="mt-1.25 space-y-1.25">
            {message.buttons.map((button) => (
              <li
                key={button}
                className="flex min-h-10.5 items-center justify-center gap-2 rounded-[0.6875rem] bg-surface px-3 py-1.5 text-center font-semibold text-(--place) shadow-[0_1px_1px_rgb(12_31_23/0.08)]"
              >
                <Undo2 aria-hidden className="size-4 shrink-0" />
                {button}
              </li>
            ))}
          </ul>
        ) : null}
        {tapped ? (
          <p aria-hidden className="mt-3 ml-auto w-fit rounded-[0.8125rem] rounded-tr-[3px] bg-success-soft px-3.5 py-2 shadow-[0_1px_1px_rgb(12_31_23/0.08)]">
            {tapped}
          </p>
        ) : null}
      </figure>
      {standing ? (
        <Trouble tone={standing.tone} fix={standing.fix}>
          {standing.line}
        </Trouble>
      ) : null}
    </>
  );
}

/** What the agent says on the call, and the way to change it. */
export function Spoken({ words, after = false, onChange }: { words: string | null; after?: boolean; onChange: () => void }) {
  if (!words) return null;
  return (
    <figure data-place="evening" className="rounded-2xl bg-(--place-tint) px-3.5 pt-3 pb-1.5 text-body text-[color-mix(in_srgb,var(--place)_50%,var(--text))]">
      <figcaption className="flex items-center gap-2 text-meta font-semibold">
        <Phone aria-hidden className="size-4 shrink-0" />
        {after ? WORDS.thenSays : say("What the agent says:")}
      </figcaption>
      <blockquote className="mt-1.5 [overflow-wrap:anywhere]">{`“${words.replace(/^[“"]|[”"]$/g, "")}”`}</blockquote>
      <button type="button" className={`${TEXT_ACTION} mx-0 -ml-2`} onClick={onChange}>
        {say("Change the words")}
      </button>
    </figure>
  );
}

/** Where the business's address is typed. */
export function AddAddress() {
  const { session, href } = useClientRealm();
  return (
    <Link href={setupHref((path) => href(`/c/${session.orgSlug}${path}`), "branches")} className={`${TEXT_ACTION} mx-0 -my-1`}>
      {WORDS.addAddress}
    </Link>
  );
}
