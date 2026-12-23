"use client";

import { useEffect, useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { Section } from "@/components/console/section";
import { StepFlow } from "@/components/console/stepFlow";
import { FieldMessage } from "@/components/formValidation";
import { FIELD, FIELD_HINT, FIELD_LABEL, FIELD_NOTE, ProblemNotice, SECONDARY_BUTTON, formatPhone } from "@/components/ui";
import { Why } from "@/components/why";
import { leavesDoubt } from "@/lib/api/afterWrite";
import { ApiProblem, type Session } from "@/lib/api/client";
import {
  DEFAULT_RING_SECONDS,
  useAddLine,
  type Carrier,
  type ForwardedLine,
  type Forwarding,
  type ForwardingMode,
  type LineKind,
} from "@/lib/api/forwarding";

import { CARRIER_LABEL, LINE_KIND_CHOICE, LINE_KIND_LABEL, modeSummary } from "./copy";
import { ForwardingCodes } from "./ForwardingCodes";
import { ForwardsToField } from "./ForwardsToField";
import { ModeChoice } from "./ModeChoice";
import { TestPanel } from "./TestPanel";
import { asciiDigits } from "@/lib/phoneNumber";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** Typed digits, the shape the server accepts: 10 digits, or 0/91 in front. */
export function looksLikeIndianNumber(raw: string): boolean {
  const digits = asciiDigits(raw);
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("0")) || (digits.length === 12 && digits.startsWith("91"));
}

const WRONG_NUMBER = "Enter 10 digits, or 0 and the area code for a landline.";

/** What was typed, in the form every other number on the screen is written in. */
function typedNumber(raw: string): string {
  return formatPhone(typedE164(raw));
}

function typedE164(raw: string): string {
  return `+91${asciiDigits(raw).slice(-10)}`;
}

/**
 * "USE YOUR EXISTING NUMBER": the guided flow (D-746). One question at a time: which number
 * callers know, how calls should reach the agent, then a check with the confirmation that
 * the number is the business's own. After saving, the codes for the client's own phone and
 * the test call. Skippable: `onSkip` leaves without saving.
 */
export function ExistingNumberGuide({
  session,
  whybNumbers,
  lines,
  allowed,
  testingAvailable,
  onSkip,
  onDone,
}: {
  session: Session;
  /** The numbers it can forward to, at least one. */
  whybNumbers: Forwarding["whyb_numbers"];
  /** The numbers set up so far, read again after a save whose answer was lost. */
  lines: ForwardedLine[];
  allowed: boolean;
  testingAvailable: boolean;
  onSkip?: () => void;
  onDone?: () => void;
}) {
  const add = useAddLine(session);
  // The refusal is drawn under the review step and success moves the guide on to the codes,
  // so nothing is toasted.
  const addFeedback = useActionFeedback(add, { errorDisplay: "inline" });
  const [number, setNumber] = useState("");
  const [kind, setKind] = useState<LineKind>("mobile");
  const [carrier, setCarrier] = useState<Carrier | null>(null);
  const [mode, setMode] = useState<ForwardingMode | null>(null);
  const [seconds, setSeconds] = useState<number>(DEFAULT_RING_SECONDS);
  const [attest, setAttest] = useState(false);
  const [saved, setSaved] = useState<ForwardedLine | null>(null);
  const [targetId, setTargetId] = useState(whybNumbers[0]?.id ?? "");
  // The number is judged once the owner has left the box or pressed Next, not while typing it.
  const [numberJudged, setNumberJudged] = useState(false);
  const [attestMissing, setAttestMissing] = useState(false);
  const numberInvalid = numberJudged && number.trim() !== "" && !looksLikeIndianNumber(number);
  const whybNumber = whybNumbers.find((option) => option.id === targetId)?.e164 ?? "";
  // The codes take the form's place, and the pressed button goes with it.
  const { ref: codesHeading, arrive } = useArrivalFocus<HTMLSpanElement>();
  useUnsavedGuard(saved === null && number.trim() !== "");
  // Saved, and only the answer was lost: on to its codes, since a second Save would be refused as
  // a number that is there already. A 409 is that refusal, of a number set up before.
  const lost = leavesDoubt(add.error) && !(add.error instanceof ApiProblem && add.error.status === 409);
  const landed = lost ? lines.find((line) => line.e164 === typedE164(number)) : undefined;
  useEffect(() => {
    if (landed) setSaved(landed);
  }, [landed]);

  if (saved) {
    const target = saved.whyb_number_e164 ?? whybNumber;
    return (
      <div className="flex flex-col gap-(--panel-gap,1.25rem)">
        <Section
          panel
          title={
            <span ref={codesHeading} tabIndex={-1} className="focus:outline-none">
              Set it on your phone
            </span>
          }
          description={`Forwarding ${formatPhone(saved.e164)} to ${formatPhone(target)}. ${modeSummary(saved.mode, saved.ring_seconds)}.`}
        >
          <ForwardingCodes
            session={session}
            carrier={saved.carrier}
            lineKind={saved.line_kind}
            mode={saved.mode}
            seconds={saved.ring_seconds}
            whybNumber={target}
          />
        </Section>
        <Section panel title="Test it">
          <TestPanel session={session} line={saved} allowed={allowed} available={testingAvailable} primary />
        </Section>
        {onDone && (
          <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={onDone}>
            Done
          </button>
        )}
      </div>
    );
  }

  return (
    <StepFlow
      label="Use your existing number"
      onCancel={onSkip}
      cancelLabel="Skip for now"
      submitLabel="Save and show my codes"
      status={addFeedback.status}
      error={add.error ? <ProblemNotice error={add.error} /> : null}
      onSubmit={() => {
        if (!attest) setAttestMissing(true);
        if (!mode || !attest) return;
        add.mutate(
          {
            number,
            line_kind: kind,
            // Only a mobile's codes depend on the network, and only a mobile is asked for it.
            carrier: kind === "mobile" && carrier ? carrier : "other",
            mode,
            ring_seconds: mode === "all_calls" ? 0 : seconds,
            whyb_number_id: targetId,
            attest,
          },
          {
            onSuccess: (line) => {
              setSaved(line);
              arrive();
            },
          },
        );
      }}
      steps={[
        {
          id: "number",
          title: "Which number do your callers know?",
          hint: "Callers keep dialling it. Calls forward to your agent.",
          validate: () => {
            setNumberJudged(true);
            // A wrong number says so under its own box; an empty one is told here.
            if (!looksLikeIndianNumber(number)) return number.trim() ? false : WRONG_NUMBER;
            return kind === "mobile" && !carrier ? "Choose your mobile network." : null;
          },
          content: (
            <div className="space-y-4">
              <div>
                <label htmlFor="existing-number" className={FIELD_LABEL}>
                  Your business number
                </label>
                <input
                  id="existing-number"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  className={`${FIELD} sm:max-w-96`}
                  value={number}
                  placeholder="98765 43210"
                  aria-invalid={numberInvalid}
                  aria-describedby="existing-number-hint"
                  onChange={(event) => setNumber(event.target.value)}
                  onBlur={() => setNumberJudged(true)}
                />
                {numberInvalid ? (
                  <FieldMessage id="existing-number-hint">{WRONG_NUMBER}</FieldMessage>
                ) : (
                  <span id="existing-number-hint" className={FIELD_HINT}>
                    The number on your board, card or website.
                  </span>
                )}
              </div>
              <div>
                <p className={FIELD_LABEL} aria-hidden>
                  What kind of line is it?
                </p>
                <SegmentedControl
                  label="What kind of line is it?"
                  // As wide as the boxes over and under it.
                  className="mt-1.5 sm:max-w-96 sm:[&>*]:w-full!"
                  fill
                  value={kind}
                  options={(Object.keys(LINE_KIND_CHOICE) as LineKind[]).map((option) => ({
                    value: option,
                    label: LINE_KIND_CHOICE[option].label,
                  }))}
                  onValueChange={(next) => setKind(next as LineKind)}
                />
                <p className={FIELD_HINT}>{LINE_KIND_CHOICE[kind].hint}</p>
              </div>
              {kind === "mobile" && (
                <div>
                  <label htmlFor="existing-carrier" className={FIELD_LABEL}>
                    Mobile network
                  </label>
                  <select
                    id="existing-carrier"
                    className={`${FIELD} sm:max-w-96`}
                    value={carrier ?? ""}
                    onChange={(event) => setCarrier(event.target.value as Carrier)}
                  >
                    <option value="" disabled>
                      Choose your network
                    </option>
                    {(Object.keys(CARRIER_LABEL) as Carrier[]).map((option) => (
                      <option key={option} value={option}>
                        {CARRIER_LABEL[option]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <Why label="How it works">Your phone forwards its calls to your agent.</Why>
            </div>
          ),
        },
        {
          id: "mode",
          title: "How should calls reach your agent?",
          hint: "You set it once on your phone. You can change it any time.",
          validate: () => (mode ? null : "Choose one of the two."),
          content: (
            <div className="space-y-4">
              {whybNumbers.length > 1 && (
                <ForwardsToField id="existing-target" numbers={whybNumbers} value={targetId} onChange={setTargetId} />
              )}
              <ModeChoice
                mode={mode}
                seconds={seconds}
                onChange={(nextMode, nextSeconds) => {
                  setMode(nextMode);
                  if (nextSeconds > 0) setSeconds(nextSeconds);
                }}
              />
            </div>
          ),
        },
      ]}
      review={{
        title: "Check and confirm",
        content: (
          <div className="space-y-3">
            <dl className="divide-y divide-line border-y border-line text-body">
              <div className="flex flex-wrap justify-between gap-2 py-2.5">
                <dt className="text-ink-muted">Your number</dt>
                <dd className="tabular-nums text-ink">{typedNumber(number)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2 py-2.5">
                <dt className="text-ink-muted">Line</dt>
                <dd className="text-ink">
                  {kind === "mobile" && carrier
                    ? `${LINE_KIND_LABEL.mobile} · ${CARRIER_LABEL[carrier]}`
                    : LINE_KIND_LABEL[kind]}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2 py-2.5">
                <dt className="text-ink-muted">Forwards to</dt>
                <dd className="tabular-nums text-ink">{formatPhone(whybNumber)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2 py-2.5">
                <dt className="text-ink-muted">Calls</dt>
                <dd className="text-ink">{mode ? modeSummary(mode, seconds) : "Not chosen"}</dd>
              </div>
            </dl>
            <label className="flex items-start gap-3 text-body text-ink touch:min-h-11">
              <input
                type="checkbox"
                className="mt-1 touch:mt-0.5"
                checked={attest}
                disabled={!allowed}
                aria-invalid={attestMissing}
                aria-describedby={attestMissing ? "existing-attest-error" : undefined}
                onChange={(event) => {
                  setAttest(event.target.checked);
                  setAttestMissing(false);
                }}
              />
              <span>This number belongs to my business. WHYB Voice may ring it to test call forwarding.</span>
            </label>
            {attestMissing && (
              <p id="existing-attest-error" role="alert" className={`${FIELD_NOTE} text-danger`}>
                Tick this box to save.
              </p>
            )}
          </div>
        ),
      }}
    />
  );
}
