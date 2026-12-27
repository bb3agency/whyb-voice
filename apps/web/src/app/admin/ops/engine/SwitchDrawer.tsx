"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { DRAWER_FIELDS, DRAWER_FORM, FormFoot } from "@/app/admin/ops/FormFoot";
import { configHref } from "@/app/admin/ops/config/configSections";
import { useLanded } from "@/app/admin/useLanded";
import { HAIRLINE_LIST } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON,
  Skeleton,
  formatCountOf,
  formatPhone,
} from "@/components/ui";
import {
  useStartSwitch,
  useSwitchPreview,
  type SwitchEngine,
  type SwitchPreview,
} from "@/lib/api/engineSwitch";
import { engineInSentence } from "@/lib/engineLabel";
import { languageName } from "@/lib/languageNames";

/** Agents named under each heading before "Show all". */
const FIRST_SHOWN = 20;

/** A language as people say it, whether the server sent its name or its code ("hi"). */
const spoken = (language: string): string => languageName(language) ?? language;

/** "Clear 2 (Kavitha)", or "Clear 2 (Kavitha), whose own language is Telugu, not Hindi" when it is not the agent's. */
export function newVoice(
  agent: Pick<SwitchPreview["agents"][number], "new_voice" | "new_voice_language" | "language">,
): string {
  if (agent.new_voice_language === null || agent.language === null) return agent.new_voice ?? "";
  return `${agent.new_voice}, whose own language is ${spoken(agent.new_voice_language)}, not ${spoken(agent.language)}`;
}

/** "1 of them has no other yet", "2 of them have none on Bolna yet". */
export function without(count: number, rest: string): string {
  return `${count} of them ${count === 1 ? "has" : "have"} ${rest}`;
}

/** "Hindi", "Hindi or Tamil". */
function listed(names: readonly string[]): string {
  return new Intl.ListFormat("en-IN", { type: "disjunction" }).format(names);
}

/**
 * How long the switch waits for the list of what would move. The list goes through every agent, so
 * it slows with their number, and this is the button pressed when an engine is down.
 */
const PREVIEW_WAIT_MS = 10_000;
const UNREAD = "You can switch without it: an agent that cannot move stays where it is and is listed.";

/**
 * What switching to one engine would do, then the switch itself. The preview is read when the
 * drawer opens and the button stays shut until it has answered, so nobody switches unseen.
 *
 * No toast: the page behind says it, and `onSwitched` puts the reader where it does.
 */
export function SwitchDrawer({
  engine,
  selected,
  onClose,
  onSwitched,
}: {
  engine: SwitchEngine;
  /** It is the engine in use now, by the last read of the page behind. */
  selected: boolean;
  onClose: () => void;
  onSwitched?: () => void;
}) {
  const preview = useSwitchPreview(engine.engine);
  const start = useStartSwitch();
  const feedback = useActionFeedback(start, { errorDisplay: "inline" });
  const [reason, setReason] = useState("");
  const said = reason.trim();
  const name = engineInSentence(engine.label);
  const done = () => {
    onSwitched?.();
    onClose();
  };
  useLanded(start.error, selected, done);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), PREVIEW_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const unread = preview.data === undefined;
  const waiting =
    unread && preview.error === null && !waited
      ? "Checking what would move."
      : said.length < 3
        ? "Say why."
        : null;
  return (
    <Drawer
      open
      width="lg"
      onClose={onClose}
      dirty={reason !== "" && !start.isPending && !start.isSuccess}
      title={`Switch to ${name}`}
      description="New calls go there as each agent is moved. Nothing is hung up."
    >
      <form
        className={DRAWER_FORM}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (waiting !== null || start.isPending) return;
          start.mutate(
            { to: engine.engine, reason: said },
            { onSuccess: done },
          );
        }}
      >
        <div className={`${DRAWER_FIELDS} space-y-6!`}>
          {preview.error !== null && (
            <ProblemNotice
              error={preview.error}
              what="What would move did not load."
              note={UNREAD}
              onRetry={() => void preview.refetch()}
            />
          )}
          {unread && preview.error === null && waited && <p className="text-body text-ink-muted">Still checking. {UNREAD}</p>}
          {preview.isLoading && <Skeleton rows={4} label="Checking what would move" />}
          {preview.data && <Preview preview={preview.data} onLeave={onClose} />}
          <label className="block">
            <span className={FIELD_LABEL}>Why are you switching?</span>
            <input
              type="text"
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
              className={FIELD}
            />
            <span className={FIELD_HINT}>Kept in the activity log.</span>
          </label>
        </div>
        <FormFoot
          problem={start.error !== null && <ProblemNotice error={start.error} what="Nothing was switched" />}
          note={start.isPending ? null : waiting}
          onCancel={onClose}
        >
          <ActionButton
            type="submit"
            status={feedback.status}
            pendingLabel="Switching…"
            disabled={waiting !== null}
          >
            Switch to {name}
          </ActionButton>
        </FormFoot>
      </form>
    </Drawer>
  );
}

function Preview({ preview, onLeave }: { preview: SwitchPreview; onLeave: () => void }) {
  const to = engineInSentence(preview.to_label);
  const [all, setAll] = useState(false);
  const blocked = preview.agents.filter((agent) => agent.blocked !== null);
  const voices = preview.agents.filter((agent) => agent.new_voice !== null);
  const accents = [
    ...new Set(
      voices.flatMap((agent) =>
        agent.new_voice_language && agent.language ? [spoken(agent.language)] : [],
      ),
    ),
  ];
  const folded = Math.max(blocked.length, voices.length) > FIRST_SHOWN;
  return (
    <div className="space-y-6">
      <p className="text-body text-ink">
        {formatCountOf(preview.agents_total, "agent")} to move.
        {preview.calls_running > 0 &&
          ` ${formatCountOf(preview.calls_running, "outgoing call")} running now will finish where they are.`}
      </p>

      {preview.to_move.clients > 0 && (
        <NoticeBox
          tone="warn"
          title={`${formatCountOf(preview.to_move.clients, "client")} with a number ${to} cannot use`}
          action={
            <Link href="/admin/new-numbers" className={SECONDARY_BUTTON} onClick={onLeave}>
              Open New numbers
            </Link>
          }
        >
          <p className="mt-1">
            {preview.to_move.without > 0
              ? `${without(preview.to_move.without, `none on ${to} yet`)}. `
              : "Each has one there already. "}
            The old ones ring while their engine answers, and a campaign with no number on {to} stops.
          </p>
        </NoticeBox>
      )}

      {preview.trial_number_left !== null && (
        <NoticeBox tone="warn" title="Free-trial test calls will stop">
          <p className="mt-1">
            They ring from {formatPhone(preview.trial_number_left)}, which {to} does not hold. After switching,{" "}
            <Link
              href={configHref("calling-limits", { setting: "trial_caller_number" })}
              className="font-emphasis text-ink underline underline-offset-4"
            >
              choose a trial number
            </Link>{" "}
            held there.
          </p>
        </NoticeBox>
      )}

      {blocked.length > 0 && (
        <section aria-labelledby="switch-blocked" className="space-y-2">
          <h3 id="switch-blocked" className="text-body font-semibold text-ink">
            {formatCountOf(blocked.length, "agent")} cannot move yet
          </h3>
          <ul className={HAIRLINE_LIST}>
            {(all ? blocked : blocked.slice(0, FIRST_SHOWN)).map((agent) => (
              <li key={agent.agent_id} className="space-y-1 py-3">
                <p className="text-body text-ink [overflow-wrap:anywhere]">
                  <Link
                    href={`/admin/tenants/${agent.tenant_id}/agents/${agent.agent_id}/prompt`}
                    className={TEXT_ACTION}
                  >
                    {agent.agent}
                  </Link>
                  , {agent.client}
                </p>
                <p className="text-meta text-ink-muted">{agent.blocked}</p>
              </li>
            ))}
          </ul>
          <p className="text-meta text-ink-muted">They stay on their engine until you fix this.</p>
        </section>
      )}

      {voices.length > 0 && (
        <section aria-labelledby="switch-voices" className="space-y-2">
          <h3 id="switch-voices" className="text-body font-semibold text-ink">
            {formatCountOf(voices.length, "agent")} will sound different
          </h3>
          <ul className={HAIRLINE_LIST}>
            {(all ? voices : voices.slice(0, FIRST_SHOWN)).map((agent) => (
              <li
                key={agent.agent_id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
              >
                <span className="min-w-0 text-body text-ink [overflow-wrap:anywhere]">
                  {agent.agent}, {agent.client}
                </span>
                <span className="text-meta text-ink-muted">
                  {agent.voice ?? "Its voice"} becomes {newVoice(agent)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-meta text-ink-muted">Going back gives each its own voice again.</p>
        </section>
      )}
      {accents.length > 0 && (
        <NoticeBox
          tone="warn"
          title={`No ${listed(accents)} voice is switched on for ${to}`}
          action={
            <Link
              href={`/admin/ops/engine/${preview.to}?step=voices`}
              className={SECONDARY_BUTTON}
              onClick={onLeave}
            >
              Choose voices
            </Link>
          }
        >
          <p className="mt-1">Those agents will speak with another language&apos;s accent.</p>
        </NoticeBox>
      )}
      {folded && !all && (
        <button type="button" className={TEXT_ACTION} onClick={() => setAll(true)}>
          Show every agent
        </button>
      )}
    </div>
  );
}
