"use client";

/**
 * URGENT CALLERS (D-1380): when they are put through, what is urgent for this business, whose phones
 * ring at once, and the number a caller in danger is told first. What is urgent is written by the AI
 * from what the business does and is the owner's to change, so no example of it stands in this file.
 */

import { BellRing, LifeBuoy, ListChecks, Plus, Siren } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { OpenUnder, PickChip, RowInfo, SentenceCard, SentenceRow, ValueChip } from "@/components/callSentence";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { FIELD, FIELD_LABEL, NOTICE_BAR, NOTICE_BASE, ToggleSwitch } from "@/components/ui";
import type { HandoffOut } from "@/lib/api/agents";

import type { HandoverEdit, SignDraft } from "./handoverDraft";
import { FLUSH, PeopleChips, PeopleNotes, type HandoverTools } from "./handoverPeople";

/** The save's own limits (`agents/handoff.MAX_URGENT_SIGNS`, `MAX_URGENT_SIGN_CHARS`). */
const MAX_SIGNS = 12;
const MAX_SIGN = 120;

const HOURS = [
  { value: "always", label: "day and night" },
  { value: "open", label: "in opening hours" },
] as const;

const SMALL = "block text-meta leading-normal text-ink-muted";

export function UrgentCard({
  saved,
  urgent,
  onChange,
  knowsHours,
  tools,
}: {
  saved: HandoffOut["urgent"];
  urgent: HandoverEdit["urgent"];
  onChange: (next: Partial<HandoverEdit["urgent"]>) => void;
  /** Whether the business has written its opening hours down. */
  knowsHours: boolean;
  tools: HandoverTools;
}) {
  const { open, setOpen, canChange } = tools;
  const chosen = tools.rows.filter((row) => row.urgent);
  const warning = !urgent.enabled
    ? null
    : chosen.length === 0
      ? "Nobody is chosen. Add who we ring."
      : !chosen.some((row) => row.active)
        ? "Everyone chosen is away, so nobody is rung."
        : urgent.hours === "open" && !knowsHours
          ? "Add your opening hours, or choose day and night."
          : null;
  const why = useId();
  const help = urgent.help || saved.default_help_number;
  return (
    <SentenceCard title="Urgent calls">
      <SentenceRow
        icon={Siren}
        place="danger"
        end={
          <ToggleSwitch
            checked={urgent.enabled}
            onChange={(enabled) => onChange({ enabled })}
            describedBy={warning ? why : undefined}
            label={<span className="sr-only">Put urgent calls through to your team</span>}
          />
        }
      >
        <span className={FLUSH}>
          Urgent calls reach your team{" "}
          <PickChip
            label="When urgent calls reach your team"
            value={urgent.hours}
            options={HOURS}
            disabled={!canChange}
            onChange={(hours) => onChange({ hours: hours === "open" ? "open" : "always" })}
          />
        </span>
        <RowInfo about="urgent calls">
          <ul className="list-disc space-y-1 pl-5">
            <li>Every phone rings at once. Whoever picks up first gets the caller, and the other phones stop.</li>
            <li>Save your WHYB number as a favourite, so it can ring on silent.</li>
            <li>Switch voicemail off on these phones, or it may pick up first.</li>
            <li>The agent never judges how serious it is. When unsure, it connects the caller.</li>
          </ul>
        </RowInfo>
        <OpenUnder open={warning !== null}>
          <p id={why} role="status" className={`${NOTICE_BASE} ${NOTICE_BAR.warn}`}>
            {warning}
          </p>
        </OpenUnder>
      </SentenceRow>

      <Signs
        signs={urgent.signs}
        writing={saved.writing}
        onChange={(signs) => onChange({ signs })}
        open={open}
        setOpen={setOpen}
        canChange={canChange}
      />

      {tools.contacts.length > 0 ? (
        <SentenceRow icon={BellRing} place="danger">
          <span className={FLUSH}>
            {chosen.length > 1 ? "Rings all at once" : "Rings"}{" "}
            {chosen.length === 0 && !canChange ? "nobody yet" : <PeopleChips list="urgent" about="for urgent calls" tools={tools} />}
          </span>
          <PeopleNotes list="urgent" tools={tools} />
        </SentenceRow>
      ) : null}

      <SentenceRow icon={LifeBuoy} place="danger">
        <span className={FLUSH}>
          In danger? First told to call{" "}
          <ValueChip
          name="the number told first"
          mark="edit"
          open={open === "help"}
          onPress={canChange ? () => setOpen(open === "help" ? null : "help") : undefined}
        >
            <span className="tabular-nums">{help}</span>
          </ValueChip>
        </span>
        <OpenUnder open={open === "help"}>
          <label className="block">
            <span className={FIELD_LABEL}>Number a caller in danger is told first</span>
            <input
              className={`${FIELD} max-w-48 tabular-nums`}
              inputMode="numeric"
              autoComplete="off"
              maxLength={12}
              value={urgent.help}
              placeholder={saved.default_help_number}
              onChange={(event) => onChange({ help: event.target.value.replace(/\D/g, "") })}
            />
            <span className={`mt-1 ${SMALL}`}>
              {urgent.help.length > 0 && urgent.help.length < 3
                ? "Use at least 3 digits."
                : `Leave it empty for ${saved.default_help_number}.`}
            </span>
          </label>
        </OpenUnder>
      </SentenceRow>
    </SentenceCard>
  );
}

function Signs({
  signs,
  writing,
  onChange,
  open,
  setOpen,
  canChange,
}: {
  signs: SignDraft[];
  writing: boolean;
  onChange: (signs: SignDraft[]) => void;
  open: string | null;
  setOpen: (id: string | null) => void;
  canChange: boolean;
}) {
  const adding = useRef<HTMLButtonElement>(null);
  const made = useRef(0);
  const written = signs.filter((sign) => sign.text.trim() !== "");
  return (
    <SentenceRow icon={ListChecks} place="danger">
      <span className={FLUSH}>
      Urgent means{" "}
      {signs.map((sign, index) => {
        const id = `sign:${sign.key}`;
        return (
          <span key={sign.key} className="contents">
            <ValueChip
              name="an urgent sign"
              mark="edit"
              open={open === id}
              onPress={canChange ? () => setOpen(open === id ? null : id) : undefined}
            >
              {sign.text.trim() || "New"}
            </ValueChip>{" "}
            <OpenUnder open={open === id}>
              <SignEditor
                sign={sign}
                open={open === id}
                twice={signs.some((one, at) => at !== index && same(one.text, sign.text))}
                onChange={(text) => onChange(signs.map((one) => (one.key === sign.key ? { ...one, text, by: "owner" } : one)))}
                onRemove={() => {
                  onChange(signs.filter((one) => one.key !== sign.key));
                  setOpen(null);
                  adding.current?.focus();
                }}
              />
            </OpenUnder>
          </span>
        );
      })}
      {canChange && signs.length < MAX_SIGNS ? (
        <button
          ref={adding}
          type="button"
          data-chip=""
          aria-label="Add what is urgent"
          className="press mx-0.5 inline-flex items-center gap-1 rounded-[0.5625rem] bg-brand-soft px-2.5 py-1 align-middle text-body leading-snug font-semibold text-brand-strong hover:bg-brand-soft/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:min-h-11"
          onClick={() => {
            const key = `new-${(made.current += 1)}`;
            onChange([...signs.filter((sign) => sign.text.trim() !== ""), { key, text: "", by: "owner" }]);
            setOpen(`sign:${key}`);
          }}
        >
          <Plus aria-hidden className="size-3.5" />
          Add
        </button>
      ) : null}
      </span>
      <span role="status" className={SMALL}>
        {writing && written.length === 0 ? (
          "Being written from your business. It shows here soon."
        ) : written.length === 0 ? (
          <>
            <span className="block">Nothing listed.</span>
            <span className="block">Anybody clearly in danger is still connected.</span>
          </>
        ) : written.some((sign) => sign.by === "ai") ? (
          "Written by AI from your business. Change anything."
        ) : null}
      </span>
    </SentenceRow>
  );
}

const same = (one: string, other: string) => one.trim() !== "" && one.trim().toLowerCase() === other.trim().toLowerCase();

function SignEditor({
  sign,
  open,
  twice,
  onChange,
  onRemove,
}: {
  sign: SignDraft;
  open: boolean;
  twice: boolean;
  onChange: (text: string) => void;
  onRemove: () => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  return (
    <div className="space-y-3">
      <label className="block">
        <span className={FIELD_LABEL}>What is urgent, in a few words</span>
        <input ref={box} className={FIELD} value={sign.text} maxLength={MAX_SIGN} onChange={(event) => onChange(event.target.value)} />
      </label>
      {twice ? (
        <p role="status" className="text-meta text-ink-muted">
          Already on the list. It is kept once.
        </p>
      ) : null}
      <button
        type="button"
        aria-label={`Remove ${sign.text.trim() || "it"}`}
        className={`${TEXT_ACTION_SM} -mx-2 text-danger!`}
        onClick={onRemove}
      >
        Remove
      </button>
    </div>
  );
}
