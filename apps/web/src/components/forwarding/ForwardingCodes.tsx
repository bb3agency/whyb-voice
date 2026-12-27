"use client";

import { useEffect, useState } from "react";

import { InfoTip } from "@/components/console/infoTip";
import { CopyButton } from "@/components/interior/copy-button";
import { Disclosure, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatPhone } from "@/components/ui";
import {
  renderCode,
  useForwardingCodes,
  type CarrierGuide,
  type Carrier,
  type ForwardingCode,
  type ForwardingMode,
  type LineKind,
} from "@/lib/api/forwarding";
import type { Session } from "@/lib/api/client";
import { lookup } from "@/lib/lookup";

import { CARRIER_LABEL, CONDITION_LABEL } from "./copy";

const EVIDENCE_LABEL: Record<ForwardingCode["evidence"], string> = {
  carrier_own: "your provider's own page",
  standards_body: "the phone-network standard",
  web_secondary: "call forwarding guides, not your provider",
};

/** Which codes switch the chosen mode on: the three conditional forwards, or all calls. */
function activating(codes: ForwardingCode[], mode: ForwardingMode): ForwardingCode[] {
  const wanted = mode === "all_calls" ? ["all_calls"] : ["no_answer", "busy", "unreachable"];
  return wanted
    .map((condition) => codes.find((code) => code.condition === condition))
    .filter((code): code is ForwardingCode => code !== undefined && code.activate != null);
}

/** Whether a link can put the code on this phone's dial pad: an Android phone does it. */
function useDialsCodes(): boolean {
  const [dials, setDials] = useState(false);
  // After mount: the server cannot see which phone asks.
  useEffect(() => setDials(/Android/i.test(navigator.userAgent)), []);
  return dials;
}

function CodeRow({ label, code }: { label: string; code: string }) {
  const dials = useDialsCodes();
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="text-meta text-ink-muted">{label}</p>
        <p className="font-mono text-body tabular-nums text-ink [overflow-wrap:anywhere]">{code}</p>
      </div>
      <span className="flex shrink-0 items-center gap-2">
        {dials ? (
          <a href={`tel:${encodeURIComponent(code)}`} aria-label={`Dial the code: ${label}`} className={SECONDARY_BUTTON_SM}>
            Dial
          </a>
        ) : null}
        {/* The icon, not its press area, ends on the edge the rules end on. */}
        <CopyButton value={code} label={`Copy the code: ${label}`} className="-mr-[7px] touch:-mr-[15px]" />
      </span>
    </li>
  );
}

function CodeList({
  codes,
  numberE164,
  seconds,
  deactivate = false,
}: {
  codes: ForwardingCode[];
  numberE164: string;
  seconds: number;
  deactivate?: boolean;
}) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {codes.map((code, index) => {
        const text = deactivate ? code.deactivate : renderCode(code.activate, numberE164, seconds);
        if (!text) return null;
        return (
          <CodeRow key={`${code.condition}-${index}`} label={lookup(CONDITION_LABEL, code.condition) ?? code.condition} code={text} />
        );
      })}
    </ul>
  );
}

/** The codes that switch off what the chosen mode switched on. */
function switchingOff(codes: ForwardingCode[], mode: ForwardingMode): ForwardingCode[] {
  return codes.filter(
    (code) =>
      code.deactivate != null &&
      (mode === "all_calls" ? code.condition === "all_calls" || code.condition === "everything" : code.condition !== "all_calls"),
  );
}

/**
 * How to switch forwarding off on one line, for the moment before its number leaves the page:
 * after that nothing here can say it, and the phone goes on sending its calls.
 */
export function SwitchOffForwarding({
  session,
  carrier,
  lineKind,
  mode,
}: {
  session: Session;
  carrier: Carrier;
  lineKind: LineKind;
  mode: ForwardingMode;
}) {
  const catalogue = useForwardingCodes(session);
  if (lineKind !== "mobile") return <p className="text-body text-ink">Ask your phone provider to switch it off.</p>;
  if (catalogue.isLoading) return <Skeleton rows={2} label="Loading the codes" />;
  if (!catalogue.data) {
    return <ProblemNotice what="The codes did not load." error={catalogue.error ?? new Error("The forwarding codes did not load.")} onRetry={() => void catalogue.refetch()} />;
  }
  const guide = catalogue.data.carriers.find((g) => g.carrier === carrier) ?? catalogue.data.provider;
  if (guide.method !== "codes") {
    return <p className="text-body text-ink">Switch it off in {CARRIER_LABEL[carrier]}&apos;s app or your phone settings.</p>;
  }
  return (
    <div>
      <p className="text-body font-semibold text-ink">Dial these on that phone</p>
      <div className="mt-2">
        <CodeList codes={switchingOff(guide.codes, mode)} numberE164="" seconds={0} deactivate />
      </div>
      {guide.note && <p className="mt-2 text-meta text-ink-muted">{guide.note}</p>}
    </div>
  );
}

/**
 * THE CODES FOR ONE PHONE: what to dial once to switch the chosen forward on, and what
 * switches it off, with the WHYB Voice number and ring time filled in. Each has a
 * copy button, and Dial on an Android phone only: an iPhone does not dial a `tel:` link that
 * holds `*` or `#` (Apple URL Scheme Reference, Phone Links). Where a provider publishes
 * no codes (Jio) or the line is set by its provider (a landline, an office system), the
 * screen says so instead of guessing.
 */
export function ForwardingCodes({
  session,
  carrier,
  lineKind,
  mode,
  seconds,
  whybNumber,
  headingLevel = 3,
}: {
  session: Session;
  carrier: Carrier;
  lineKind: LineKind;
  mode: ForwardingMode;
  seconds: number;
  whybNumber: string;
  headingLevel?: 2 | 3 | 4;
}) {
  const catalogue = useForwardingCodes(session);
  if (catalogue.isLoading) return <Skeleton rows={3} label="Loading the codes" />;
  if (!catalogue.data) {
    return <ProblemNotice what="The codes did not load." error={catalogue.error ?? new Error("The forwarding codes did not load.")} onRetry={() => void catalogue.refetch()} />;
  }
  const guide: CarrierGuide =
    lineKind === "mobile"
      ? (catalogue.data.carriers.find((g) => g.carrier === carrier) ?? catalogue.data.provider)
      : catalogue.data.provider;
  const number = formatPhone(whybNumber);
  const when = mode === "all_calls" ? "every call" : `unanswered after ${seconds}s, busy, or phone off`;

  if (guide.method === "ask_provider") {
    return (
      <div className="space-y-2">
        <p className="text-body text-ink">
          Ask your provider to divert calls to <span className="font-mono tabular-nums">{number}</span>.
        </p>
        <p className="text-meta text-ink-muted">Which calls: {when}.</p>
        <p className="text-meta text-ink-muted">Office phone systems set this in the system itself.</p>
      </div>
    );
  }

  const sourcesOf = (codes: ForwardingCode[]) =>
    [...new Set(codes.map((code) => EVIDENCE_LABEL[code.evidence]))].join(", and from ");
  const onSources = sourcesOf(activating(guide.codes, mode));
  // The one code from the standard covers what the others do, so its source is not worth a word.
  const offSources = sourcesOf(switchingOff(guide.codes, mode).filter((code) => code.condition !== "all_conditional"));
  // Only what the chosen mode needs: a set with nothing for it is not shown.
  const unconfirmed = guide.unconfirmed
    .map((set) => ({
      ...set,
      codes:
        set.label === "Standard codes"
          ? activating(set.codes, mode)
          : set.codes.filter((c) => c.activate && (c.condition === "all_calls") === (mode === "all_calls")),
    }))
    .filter((set) => set.codes.length > 0);
  return (
    <div className="space-y-4">
      {guide.method === "app" ? (
        <div className="space-y-1">
          <p className="text-body text-ink">{CARRIER_LABEL[carrier]} sets this in its app or phone settings.</p>
          <p className="text-body text-ink">
            Forward to <span className="font-mono tabular-nums">{number}</span>
            {/* Typed into another app, so it is copied here as the codes are. */}
            <CopyButton value={whybNumber} label="Copy the number to forward to" />
          </p>
          <p className="text-meta text-ink-muted">Which calls: {when}.</p>
          {guide.app_path && <p className="text-meta text-ink-muted">{guide.app_path}</p>}
          {guide.note && <p className="text-meta text-ink-muted">{guide.note}</p>}
        </div>
      ) : (
        <div>
          <div className="flex items-center gap-1">
            <p className="text-body font-semibold text-ink">
              {mode === "all_calls" ? "Dial this once" : "Dial these once, one after the other"}
            </p>
            <InfoTip label="Where these codes come from">
              They come from {onSources}
              {offSources === onSources ? "" : `, and the ones that switch it off from ${offSources}`}. They stay on
              until you switch them off.
            </InfoTip>
          </div>
          <p className="text-meta text-ink-muted">
            Type {mode === "all_calls" ? "the" : "each"} code like a phone number, then press call.
          </p>
          <div className="mt-2">
            <CodeList codes={activating(guide.codes, mode)} numberE164={whybNumber} seconds={seconds} />
          </div>
          {/* Beside the codes, not behind the ⓘ: it is read when one has just failed. */}
          {guide.note && <p className="mt-2 text-meta text-ink-muted">{guide.note}</p>}
        </div>
      )}

      {unconfirmed.length > 0 && (
        <Disclosure
          title="Codes other sites give"
          subtitle="Not from the provider. Check in its app first."
          variant="inline"
          headingLevel={headingLevel === 2 ? 3 : 4}
        >
          <div className="space-y-3">
            {unconfirmed.map((set) => (
              <div key={set.label}>
                <p className="text-meta font-semibold text-ink">{set.label}</p>
                <CodeList
                  codes={set.codes}
                  numberE164={whybNumber}
                  seconds={seconds}
                />
              </div>
            ))}
          </div>
        </Disclosure>
      )}

      {guide.method === "codes" && (
        <Disclosure title="To switch it off" variant="inline" headingLevel={headingLevel === 2 ? 3 : 4}>
          <CodeList
            codes={switchingOff(guide.codes, mode)}
            numberE164={whybNumber}
            seconds={seconds}
            deactivate
          />
        </Disclosure>
      )}
    </div>
  );
}
