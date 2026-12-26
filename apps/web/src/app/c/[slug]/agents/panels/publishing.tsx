"use client";

/**
 * WHAT CALLERS HEAR RIGHT NOW — the staged-versus-live state, the voice in force, and the
 * cost guard, as three pieces the workspace's sections place where each is read.
 *
 * Every number and label here is the server's or is absent: the call cap, the worst-case
 * cost, the staged changes and the voice all come from `GET /v1/agents/{id}/pending`, which
 * the caller reads once and hands down. Loading and failure are the caller's branches.
 */

import { AudioLines } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { InfoTip } from "@/components/console/infoTip";

import { formatIST, NOTICE_BAR, NOTICE_BASE, SECONDARY_BUTTON_SM } from "@/components/ui";
import { TEXT_ACTION } from "@/components/console/section";

import { formatINRExact } from "@/lib/numberDisplay";
import { voiceTierRate, type PendingChange, type PendingState } from "@/lib/api/publishing";

/** The field name the server gives a staged script in `PendingOut.pending`. */
export const SCRIPT_FIELD = "script";

/** The staged script, if one is waiting — the only staged change the owner applies. */
export function stagedScript(state: PendingState): PendingChange | undefined {
  return state.pending.find((change) => change.field === SCRIPT_FIELD);
}

/**
 * The unsaved-changes banner (§2b). `headline` and `why` are rendered as sent: the server
 * composes them from version NUMBERS (a prompt body carries the client's prices and staff
 * names — hard rule 6), and restating them here would be a second source for one sentence.
 *
 * Renders nothing when nothing is waiting; the "Live" line in the header says the rest.
 */
export function PendingBanner({ state, onPutLive }: { state: PendingState; onPutLive: () => void }) {
  if (!state.has_pending) return null;
  return (
    <div role="status" data-notice="warn" className={`${NOTICE_BASE} ${NOTICE_BAR.warn}`}>
      <p className="font-semibold">Changes waiting to go live</p>
      <ul className="mt-1 divide-y divide-line">
        {state.pending.map((change) => (
          <PendingRow key={change.field} change={change} />
        ))}
      </ul>
      <p className="mt-2 text-meta text-ink-muted">Callers hear the old version until then.</p>
      {/* Opens the header's own Put it live, which says what it does before it does it. */}
      {stagedScript(state) && (
        <button type="button" onClick={onPutLive} className={`${SECONDARY_BUTTON_SM} mt-3 max-sm:w-full`}>
          See what is waiting
        </button>
      )}
    </div>
  );
}

/**
 * One staged change: the server's headline and reason, and since when it has waited. No
 * version numbers (founder, 10 Oct 2026): the banner's own title already says callers hear
 * the live script until the change is put live, which is the misreading this row guards.
 */
function PendingRow({ change }: { change: PendingChange }) {
  return (
    <li className="py-2">
      <p className="text-body font-semibold">{change.headline}</p>
      <p className="text-meta">{change.why}</p>
      {change.staged_at ? (
        <p className="text-meta text-ink-muted">Waiting since {formatIST(change.staged_at)}</p>
      ) : null}
    </li>
  );
}

/**
 * WHAT CALLERS HEAR, the top of the Voice row: the voice in one line, its quality and this account's
 * rate for it, and, only when the server says they differ, the voice chosen and not yet on calls.
 *
 * The quality is named and the vendor never is: "Clear" and "Studio" are the API's words.
 * The rate is the account's next minute (oldest open credit lot, D-547) and is simply not
 * printed when absent — quoting a rate a client is not on is the money defect hard rule 7
 * exists for. The tier priced is the LIVE voice's, because that is the one being billed.
 */
export function VoiceNow({
  state,
  published,
  creditHref,
  warning = null,
  actions,
}: {
  state: PendingState;
  published: boolean;
  /** Where "Add credit" goes when no credit sets a rate; no link when absent. */
  creditHref?: string;
  /** What is wrong with the voice itself, said while the list of voices is shut too. */
  warning?: string | null;
  actions?: ReactNode;
}) {
  const voice = state.voice;
  // Absent on an older API build; a missing fact is honest, an invented one is not.
  if (!voice) return null;
  // No voice configured at all is its own answer, and the server's headline says it ("No
  // voice has been set on this agent."): an agent published with none speaks in the
  // calling system's default, which is not a voice we can name — but it is not "unknown".
  const noneSet = voice.live === null && voice.configured === null;
  // A voice the calling platform supplies itself carries no provider and no entry in our
  // catalogue; the server's headline names it ("Callers hear Anika."), shown instead of its id.
  const shown = voice.live ?? voice.configured;
  const engineVoice = shown != null && shown.provider === null && shown.catalog === null;
  const [title, detail] = engineVoice
    ? published
      ? [voice.headline.replace(/\.$/, ""), null]
      : ["Chosen, used once switched on", voice.headline]
    : voice.live
      ? [`Callers hear ${clientVoiceName(voice.live)}`, null]
      : noneSet
        ? ["No voice yet", voice.headline]
        : published
          ? ["We cannot say which voice callers hear", "Choose one to be sure."]
          : ["No caller hears it yet", "It is not on calls yet."];
  const tier = voiceTierRate(state.voice_tier_rates, voice.live?.voice_tier);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <span aria-hidden data-place="evening" className="flex size-12 shrink-0 items-center justify-center rounded-[0.9375rem] bg-(--place-tint) text-(--place)">
        <AudioLines className="size-6" />
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="text-[1.1875rem] leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{title}</h3>
        {detail ? <p className="text-body text-ink-muted">{detail}</p> : null}
        {tier ? (
          <p className="text-body text-ink-muted">
            {tier.label} voice
            {tier.inr_per_min === null ? ". No credit left, so no rate yet." : `, ${formatINRExact(tier.inr_per_min)} a minute`}
            {tier.inr_per_min === null && creditHref ? (
              <>
                {" "}
                <Link href={creditHref} className={TEXT_ACTION}>
                  Add credit
                </Link>
              </>
            ) : null}
            <InfoTip label="this rate" afterWords>
              <p>
                {tier.inr_per_min === null
                  ? "Your next credit pack sets the rate."
                  : tier.further_open_lots === 0
                    ? "One minute on this voice, at your credit's rate."
                    : `One minute, at your oldest credit's rate. ${tier.further_open_lots} later ${tier.further_open_lots === 1 ? "pack keeps its" : "packs keep their"} own rate.`}
              </p>
            </InfoTip>
          </p>
        ) : null}
        {voice.unnamed_note ? (
          /* The server's sentence for a voice shown as a stored code rather than a name (D-617). */
          <p className="text-meta text-ink-muted">{voice.unnamed_note}</p>
        ) : null}
        {voice.republish_required && voice.configured ? (
          <p className="text-meta text-ink-muted">
            New voice waiting: <span className="font-semibold text-ink">{clientVoiceName(voice.configured)}</span>. Not on calls yet.
          </p>
        ) : null}
        {warning ? (
          <p role="status" className="text-meta text-warn">
            {warning}
          </p>
        ) : null}
      </div>
      {actions}
    </div>
  );
}

/** The cost-runaway guard, as the question it answers: what is the worst one call can do. */
export function WorstCaseCost({ state }: { state: PendingState }) {
  /* Null is "we cannot say", NOT zero. The figure stays a string: `formatINRExact` formats the digits
     and never parses them (hard rule 7). It is struck from the dearest minute the account can be
     charged, the plan's overage rate or the rate on a prepaid account's own credit
     (`publishing.py::worst_case_rate`), so the (i) names no plan. */
  const cost = state.worst_case_call_cost_inr;
  return (
    <span className="text-ink-muted">
      {cost === null ? "with no rate on your account yet" : <>at most {formatINRExact(cost)}</>}
      <InfoTip label="Most one call can cost you" afterWords>
        <p>{cost === null ? "Your next credit pack sets the rate." : "A call that runs the full limit, at your highest rate."}</p>
        {cost === null ? null : <p>Most calls cost far less.</p>}
      </InfoTip>
    </span>
  );
}

/** A voice in words a client recognises; an id the catalogue no longer lists is shown as
 *  itself, because an owner can quote an id and "unknown" reads as a fault. */
export function clientVoiceName(voice: NonNullable<PendingState["voice"]["configured"]>): string {
  return voice.catalog?.label ?? voice.voice_id;
}

/**
 * The voice tier the agent is on, in one line: "Clear voice, ₹2.50 a minute". The tier is the
 * live voice's (the one being billed), else the chosen one; the label and the rate are the
 * server's (`voice_tier_rates`), so a client only ever reads "Clear" or "Studio". Null when
 * no voice is set or the tier has no row.
 */
export function voiceTierLine(state: PendingState | undefined): string | null {
  const voice = state?.voice;
  const tier = voiceTierRate(state?.voice_tier_rates, (voice?.live ?? voice?.configured)?.voice_tier);
  if (!tier) return null;
  return tier.inr_per_min === null
    ? `${tier.label} voice`
    : `${tier.label} voice, ${formatINRExact(tier.inr_per_min)} a minute`;
}
