"use client";

/** The two kinds of caller who are put through: how their phones ring, and when. */

import { ArrowRight, Clock, Phone, Siren, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useId, type ReactNode } from "react";

import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ToggleSwitch } from "@/components/ui";
import type { HandoffOut } from "@/lib/api/agents";
import { ALL_DAY, clockAsInstant } from "@/lib/clock";
import { lightGround, type LightName } from "@/lib/light/palettes";

import { CardHead, CardIcon, Warning } from "./parts";
import type { TransferEdit } from "./transferDraft";

function KindCard({
  title,
  line,
  icon,
  tone,
  light,
  info,
  on,
  onSwitch,
  switchLabel,
  picture,
  when,
  note,
  warning,
}: {
  title: string;
  line: string;
  icon: LucideIcon;
  tone: "danger" | "brand";
  light: LightName;
  /** Behind the (i). */
  info: readonly string[];
  on: boolean;
  onSwitch: (on: boolean) => void;
  switchLabel: string;
  picture: ReactNode;
  when: ReactNode;
  /** One quiet line: that it is off, or who is rung now. */
  note: ReactNode;
  warning: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-[1.125rem] p-[7px]" style={lightGround(light)}>
      <div className="flex h-full flex-col gap-3.5 rounded-[0.8125rem] bg-surface p-4 @2xl:px-4.5">
        <CardHead
          id={id}
          title={
            <>
              {title}
              <InfoTip label={title.toLowerCase()} afterWords>
                <ul className="list-disc space-y-1 pl-4">
                  {info.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              </InfoTip>
            </>
          }
          line={line}
          icon={<CardIcon icon={icon} tone={tone} />}
          end={
            <ToggleSwitch
              checked={on}
              onChange={onSwitch}
              label={<span className="sr-only">{switchLabel}</span>}
              describedBy={warning ? `${id}-warning` : note ? `${id}-note` : undefined}
            />
          }
        />
        {picture}
        <div className="space-y-1.5">
          {when}
          {note ? (
            <p id={`${id}-note`} className="text-meta leading-5 text-ink-muted">
              {note}
            </p>
          ) : null}
        </div>
        {warning ? <Warning id={`${id}-warning`}>{warning}</Warning> : null}
      </div>
    </section>
  );
}

const RINGING = "shadow-[0_0_0_5px_color-mix(in_srgb,var(--surface)_60%,transparent),0_0_0_10px_color-mix(in_srgb,var(--surface)_33%,transparent)]";

function PhoneDisc({ ringing }: { ringing: boolean }) {
  return (
    <span className={`flex size-11 shrink-0 items-center justify-center rounded-full bg-surface ${ringing ? RINGING : ""}`}>
      <Phone className={`size-4.75 ${ringing ? "" : "opacity-65"}`} />
    </span>
  );
}

/** Three phones, ringing together or one after another, and that in words. */
function Ringing({ together, children }: { together: boolean; children: ReactNode }) {
  return (
    <div className={`rounded-xl px-3 pt-4 pb-3 text-center ${together ? "bg-danger-soft text-danger" : "bg-brand-soft text-brand-strong dark:text-brand-bright"}`}>
      <div aria-hidden className={`flex h-11 items-center justify-center ${together ? "gap-7" : "gap-3"}`}>
        {[0, 1, 2].map((at) => (
          <Fragment key={at}>
            {at > 0 && !together ? <ArrowRight className={`size-4.5 shrink-0 ${at === 1 ? "ml-2" : ""}`} /> : null}
            <PhoneDisc ringing={together || at === 0} />
          </Fragment>
        ))}
      </div>
      <p className="mt-3.5 text-meta leading-5 font-semibold text-balance">{children}</p>
    </div>
  );
}

const WHEN = "text-meta leading-5 font-semibold text-ink";

export function UrgentKind({
  urgent,
  people,
  hoursKnown,
  canChange,
  onChange,
}: {
  urgent: TransferEdit["urgent"];
  people: TransferEdit["people"];
  hoursKnown: boolean;
  canChange: boolean;
  onChange: (next: Partial<TransferEdit["urgent"]>) => void;
}) {
  const rung = people.filter((person) => person.urgent);
  const warning = !urgent.enabled
    ? null
    : rung.length === 0
      ? "Nobody is ticked for urgent calls."
      : !rung.some((person) => person.active)
        ? "Everyone ticked is away, so nobody is rung."
        : urgent.hours === "open" && !hoursKnown
          ? "Add your opening hours, or choose day and night."
          : null;
  return (
    <KindCard
      title="Urgent calls"
      line="Someone needs help right now"
      icon={Siren}
      tone="danger"
      light="evening"
      info={[
        "Whoever picks up first gets the caller, and the other phones stop.",
        "Save your WHYB number as a favourite, so it can ring on silent.",
        "Switch voicemail off on these phones, or it may pick up first.",
      ]}
      on={urgent.enabled}
      onSwitch={(enabled) => onChange({ enabled })}
      switchLabel="Put urgent calls through to your team"
      picture={<Ringing together>All phones ring together. First to pick up gets the call.</Ringing>}
      when={
        <>
          <p className={WHEN}>When</p>
          <SegmentedControl
            label="When urgent calls reach your team"
            value={urgent.hours}
            fill
            className="[&_[aria-checked=true]]:text-brand-strong dark:[&_[aria-checked=true]]:text-brand-bright [&_[role=radio]]:min-h-9.5 touch:[&_[role=radio]]:min-h-11 [&_[role=radiogroup]]:w-full!"
            options={[
              { value: "always", label: "Day and night", disabled: !canChange },
              { value: "open", label: "Opening hours only", disabled: !canChange },
            ]}
            onValueChange={(hours) => onChange({ hours: hours === "open" ? "open" : "always" })}
          />
        </>
      }
      note={urgent.enabled ? null : "Off. Urgent callers are not put through."}
      warning={warning}
    />
  );
}

/** "Opening hours, 9:00 am to 8:00 pm", twice over for a day open twice. */
function openingWords(today: NonNullable<HandoffOut["opening_today"]>): string {
  if (today.length === 0) return "Closed today";
  if (today.length === 1 && today[0]!.opens === ALL_DAY.opens && today[0]!.closes === ALL_DAY.closes) return "Open all day";
  return `Opening hours, ${today.map((one) => `${clockAsInstant(one.opens)} to ${clockAsInstant(one.closes)}`).join(" and ")}`;
}

export function AskKind({
  saved,
  on,
  people,
  dirty,
  hoursHref,
  onSwitch,
}: {
  saved: HandoffOut;
  on: boolean;
  people: TransferEdit["people"];
  /** Who is rung first now is the saved list's to say. */
  dirty: boolean;
  hoursHref: string;
  onSwitch: (on: boolean) => void;
}) {
  const tried = people.filter((person) => person.calls);
  const nobody = on && !tried.some((person) => person.active);
  const today = saved.opening_today;
  const first = saved.members.find((member) => member.id === saved.on_duty_member_id)?.label;
  const blocked = saved.unavailable_reason === "platform_cannot_transfer";
  const outside = on && !nobody && saved.unavailable_reason === "outside_hours";
  return (
    <KindCard
      title="Asks for a person"
      line="“Can I talk to someone?”"
      icon={Users}
      tone="brand"
      light="green"
      info={[
        "Whoever picks up gets the caller at once.",
        "If nobody picks up, the agent offers a call-back.",
        "To pass to another agent, add its number to your profile as a person.",
      ]}
      on={on}
      onSwitch={onSwitch}
      switchLabel="Let callers reach your team"
      picture={<Ringing together={false}>One phone after another, in your order.</Ringing>}
      when={
        <>
          <p className={WHEN}>When</p>
          <div className="flex min-h-11 items-center gap-2.5 rounded-[0.625rem] border border-line bg-app px-3 py-1">
            <Clock aria-hidden className="size-4.25 shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1 text-body leading-5.5 text-ink">{today ? openingWords(today) : "No opening hours for today"}</span>
            <Link href={hoursHref} aria-label={today ? "Change opening hours" : "Add opening hours"} className={`${TEXT_ACTION_SM} shrink-0`}>
              {today ? "Change" : "Add"}
            </Link>
          </div>
        </>
      }
      note={
        blocked || outside ? saved.remediation : !on ? "Off. They are offered a call-back." : !dirty && first ? `Right now ${first} is rung first.` : null
      }
      warning={
        nobody
          ? tried.length === 0
            ? "Nobody is ticked. Callers get a call-back."
            : "Everyone ticked is away. Callers get a call-back."
          : on && saved.unavailable_reason === "hours_unknown"
            ? saved.remediation
            : null
      }
    />
  );
}
