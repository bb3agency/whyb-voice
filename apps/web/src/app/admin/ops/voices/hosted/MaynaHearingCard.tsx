"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { configHref } from "@/app/admin/ops/config/configSections";
import { ActionButton } from "@/components/arc/feedback";
import { StatusPill } from "@/components/admin/kit";
import { Checklist, type ChecklistItem } from "@/components/console/checklist";
import { Drawer } from "@/components/console/drawer";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import {
  ANY_LENGTH_LABEL,
  NoticeBox,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatRupeeRateExact,
} from "@/components/ui";
import { LANGUAGE_NAMES } from "@/lib/agentState";
import { useMaynaHearing, type MaynaHearing } from "@/lib/api/opsHostedVoices";
import { lookup } from "@/lib/lookup";

import { ReadFailure } from "@/components/admin/readFailure";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { agentVoiceHref } from "./HostedVoiceList";
import { SettingForm, SETTLES_IN_MS } from "./SettingForm";

const TITLE = "Mayna hearing";
const PRICES_HREF = configHref("voice-engine", { panel: "engine_minute_price" });

type Step = { id: string; label: string; done: boolean; detail: string; go: { href: string; label: string } };

/** What stands before the switch, in the order an operator does it (`MaynaHearingOut`). */
export function maynaSteps(data: MaynaHearing): Step[] {
  return [
    {
      id: "account",
      label: "Save our Plivo speech account",
      done: data.key_saved,
      detail: "A sub-account only for speech: its id here, then its token in the platform keys.",
      go: { href: configHref("voice-engine", { setting: "plivo_speech_auth_id" }), label: "Open the id" },
    },
    {
      id: "price",
      label: "Record what Mayna costs",
      done: data.price_inr_per_min !== null,
      detail: `Plivo publishes ${formatRupeeRateExact(data.published_inr_per_min)} a minute. Add the 18% GST Plivo charges on it: we cannot claim it back.`,
      go: { href: PRICES_HREF, label: "Open prices" },
    },
    {
      id: "sarvam",
      label: "Record what Sarvam's hearing costs",
      done: data.sarvam_inr_per_min !== null,
      detail: "It comes off the minute of every call Mayna hears.",
      go: { href: PRICES_HREF, label: "Open prices" },
    },
    {
      id: "told",
      label: "Tell clients that Mayna hears calls",
      done: data.disclosed,
      detail: "Plivo carries the calls already. Hearing the words is a new use of it.",
      go: { href: configHref("voice-engine", { setting: "mayna_hearing_disclosed" }), label: "Record it" },
    },
  ];
}

function state(data: MaynaHearing): { tone: "ok" | "warn" | "neutral"; label: string } {
  const testing = data.test_accounts.length;
  if (!data.enabled && testing === 0) return { tone: "neutral", label: data.ready ? "Off, ready" : "Off" };
  if (data.resting) return { tone: "warn", label: "Failing, Sarvam hears" };
  if (data.enabled) return data.ready ? { tone: "ok", label: "On for everyone" } : { tone: "warn", label: "On, not complete" };
  return { tone: "neutral", label: `Testing on ${formatCount(testing)} ${testing === 1 ? "account" : "accounts"}` };
}

type Move = "test" | "on" | "off";

const MOVES: Record<Move, { key: string; start?: boolean; title: string; description: string }> = {
  test: {
    key: "mayna_hearing_test_tenant_ids",
    title: "Test Mayna on chosen accounts",
    description: "Mayna hears their next calls. Everyone else stays with Sarvam.",
  },
  on: {
    key: "mayna_hearing_enabled",
    start: true,
    title: "Switch Mayna on for everyone",
    description: "Mayna hears every client's next call. Sarvam takes over when it fails.",
  },
  off: {
    key: "mayna_hearing_enabled",
    start: false,
    title: "Go back to Sarvam",
    description: "Sarvam hears every next call, on the test accounts too. Calls in progress go on.",
  },
};

/** Live agents with a language Mayna lacks, or more than four. */
function StayWithSarvam({ data }: { data: MaynaHearing }) {
  const count = data.agents_sarvam_hears_count;
  if (count === 0) return null;
  const left = count - data.agents_sarvam_hears.length;
  return (
    <NoticeBox tone="info" title={`${formatCount(count)} ${count === 1 ? "agent stays" : "agents stay"} with Sarvam`}>
      <p className="mt-1">Mayna cannot hear one of their languages, or they speak more than four.</p>
      <ul className="mt-2 space-y-1">
        {data.agents_sarvam_hears.map((agent) => (
          <li key={agent.agent_id}>
            <Link href={agentVoiceHref(agent.tenant_id, agent.agent_id)} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
              {agent.agent_name}
            </Link>
            <p className="text-meta text-ink-muted">
              {`${agent.tenant_name}: ${agent.languages.map((tag) => lookup(LANGUAGE_NAMES, tag) ?? tag).join(", ")}`}
            </p>
          </li>
        ))}
      </ul>
      {left > 0 ? <p className="mt-2 text-meta text-ink-muted">And {formatCount(left)} more.</p> : null}
    </NoticeBox>
  );
}

/** Plivo's Mayna hearing callers in place of Sarvam: off, test accounts, everyone, and back. */
export function MaynaHearingCard() {
  const [settling, setSettling] = useState(false);
  const [move, setMove] = useState<Move | null>(null);
  const asked = useMaynaHearing({ settling });
  useEffect(() => {
    if (!settling) return;
    const done = window.setTimeout(() => setSettling(false), SETTLES_IN_MS);
    return () => window.clearTimeout(done);
  }, [settling]);

  if (asked.error != null && !asked.data) {
    return (
      <Section headingLevel={3} title={TITLE}>
        <ReadFailure
          error={asked.error}
          what="Whether Mayna is ready did not load."
          onRetry={() => void asked.refetch()}
        />
      </Section>
    );
  }
  if (!asked.data) {
    return (
      <Panel>
        <Skeleton rows={2} label="Reading whether Mayna is ready" />
      </Panel>
    );
  }

  const data = asked.data;
  const testing = data.test_accounts;
  const inUse = data.enabled || testing.length > 0;
  const steps = maynaSteps(data);
  const items: ChecklistItem[] = steps.map((step) => ({
    id: step.id,
    label: step.label,
    state: step.done ? "done" : "todo",
    detail: step.done ? undefined : step.detail,
    action: step.done ? undefined : (
      <Link href={step.go.href} className={SECONDARY_BUTTON_SM}>
        {step.go.label}
      </Link>
    ),
  }));
  const pill = state(data);
  const opened = move === null ? null : MOVES[move];
  const close = () => setMove(null);

  return (
    <Panel as="section" className="space-y-4">
      {/* The rest stays under it: a move may be open, with its reason typed. */}
      <ReadAgainFailed what="Whether Mayna is ready did not refresh." read={asked} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="text-body font-semibold text-ink">{TITLE}</h3>
        <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        <InfoTip label={TITLE}>
          Plivo&apos;s Mayna hears callers on Clear and Studio, at the same price to clients. Sarvam
          takes over in the call when Mayna fails, and hears every call past the limit.
        </InfoTip>
        {inUse && data.live_calls !== null ? (
          <p className="text-meta tabular-nums text-ink-muted">
            {formatCount(data.live_calls)} of {formatCount(data.places)} calls at once in use
          </p>
        ) : null}
      </div>

      {inUse && data.resting ? (
        <NoticeBox tone="warn" title="Mayna is failing, so Sarvam hears every new call">
          <p className="mt-1">One call at a time tries it again. If this lasts, go back to Sarvam.</p>
        </NoticeBox>
      ) : null}

      {data.enabled && data.ready ? null : (
        <Checklist
          label={data.enabled ? "Still to do" : "Before Mayna can be switched on"}
          items={items}
          collapsible
          defaultOpen={!data.ready}
        />
      )}

      {testing.length > 0 && !data.enabled ? (
        <ul aria-label="Accounts testing Mayna" className="flex flex-wrap gap-x-4 gap-y-1">
          {testing.map((account) => (
            <li key={account.tenant_id}>
              <Link href={`/admin/tenants/${account.tenant_id}/agents`} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
                {account.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      {/* A closed button says why under itself: beside it, the reason read as the next button's. */}
      <div className={`flex gap-2 ${data.enabled || (data.ready && (data.can_test || inUse)) ? "flex-wrap" : "flex-col items-start"}`}>
        {data.enabled ? null : (
          <>
            <ActionButton
              variant="secondary-sm"
              waitingFor={data.can_test || inUse ? null : "Do the steps above first, except telling clients."}
              onClick={() => setMove("test")}
            >
              {testing.length === 0 ? "Test on chosen accounts" : "Change test accounts"}
            </ActionButton>
            <ActionButton
              variant="secondary-sm"
              waitingFor={data.ready ? null : "Do the steps above first."}
              onClick={() => setMove("on")}
            >
              Switch on for everyone
            </ActionButton>
          </>
        )}
        {inUse ? (
          <ActionButton variant="secondary-sm" onClick={() => setMove("off")}>
            Go back to Sarvam
          </ActionButton>
        ) : null}
      </div>

      <StayWithSarvam data={data} />

      <Drawer open={opened !== null} onClose={close} title={opened?.title ?? ""} description={opened?.description} width="md">
        {opened ? (
          <SettingForm
            settingKey={opened.key}
            start={opened.start}
            onDone={close}
            onSaved={() => {
              close();
              setSettling(true);
            }}
          />
        ) : null}
      </Drawer>
    </Panel>
  );
}
