"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { configHref } from "@/app/admin/ops/config/configSections";
import { StatusPill } from "@/components/admin/kit";
import { Checklist, type ChecklistItem } from "@/components/console/checklist";
import { Drawer } from "@/components/console/drawer";
import { InfoTip } from "@/components/console/infoTip";
import { ActionButton } from "@/components/arc/feedback";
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
import { useClearCompany, type ClearCompany, type ClearCompanyKey } from "@/lib/api/opsHostedVoices";
import { lookup } from "@/lib/lookup";

import { ReadFailure } from "@/components/admin/readFailure";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { agentVoiceHref } from "./HostedVoiceList";
import { SettingForm, SETTLES_IN_MS } from "./SettingForm";

// Each step lands on the panel, key or setting it names (`configHref`).
const PRICES_HREF = configHref("voice-engine", { panel: "engine_minute_price" });

type Facts = {
  name: string;
  /** The first step: what is saved, and where. */
  account: { label: string; detail: string; href: string; go: string };
  /** What to add to the published price. */
  gst: string;
  toldDetail: string;
  /** Who reads the words of an account that tests these voices. */
  reader: string;
  switchKey: string;
  toldKey: string;
  testKey: string;
};

const FACTS: Record<ClearCompanyKey, Facts> = {
  gnani: {
    name: "Gnani",
    account: {
      label: "Save our Gnani key",
      detail: "In the platform keys, then test it there.",
      href: configHref("credentials", { credential: "gnani_api_key" }),
      go: "Open keys",
    },
    gst: "Add the GST on their bill",
    toldDetail: "Our data agreement promises notice before a new company is used.",
    reader: "Gnani",
    switchKey: "gnani_voices_enabled",
    toldKey: "gnani_disclosed",
    testKey: "gnani_test_tenant_ids",
  },
  koyal: {
    name: "Koyal",
    account: {
      label: "Save our Plivo speech account",
      detail: "A sub-account only for speech: its id here, then its token in the platform keys.",
      href: configHref("voice-engine", { setting: "plivo_speech_auth_id" }),
      go: "Open the id",
    },
    gst: "Add the 18% GST Plivo charges on it",
    toldDetail: "Plivo carries the calls already. Speaking for agents is a new use of it.",
    reader: "Plivo, as text",
    switchKey: "koyal_voices_enabled",
    toldKey: "koyal_disclosed",
    testKey: "koyal_test_tenant_ids",
  },
};

type Step = {
  id: string;
  label: string;
  done: boolean;
  detail: string;
  /** The page that does the step, or null when adding a voice here does. */
  go: { href: string; label: string } | null;
};

/** What stands before the switch, in the order an operator does it (`ClearCompanyOut`). */
export function companySteps(company: ClearCompanyKey, data: ClearCompany): Step[] {
  const facts = FACTS[company];
  return [
    {
      id: "key",
      label: facts.account.label,
      done: data.key_saved,
      detail: facts.account.detail,
      go: { href: facts.account.href, label: facts.account.go },
    },
    {
      id: "price",
      label: `Record what ${facts.name}'s voice costs`,
      done: data.price_inr_per_kchar !== null,
      detail: `${facts.name} publishes ${formatRupeeRateExact(data.published_inr_per_kchar)} per 1,000 characters. ${facts.gst}: we cannot claim it back.`,
      go: { href: PRICES_HREF, label: "Open prices" },
    },
    {
      id: "minutes",
      label: "Record the Clear and Studio minutes of our own call loop",
      done: data.minutes_attested,
      detail: "Such a call costs the minute without a voice, plus its characters.",
      go: { href: PRICES_HREF, label: "Open prices" },
    },
    {
      id: "voices",
      label: `Add a ${facts.name} voice and switch it on`,
      done: data.voices_on > 0,
      detail: `No ${facts.name} voice in the list? Press Refresh at the top first.`,
      go: null,
    },
    {
      id: "told",
      label: `Tell clients about ${facts.name}`,
      done: data.disclosed,
      detail: facts.toldDetail,
      go: { href: configHref("voice-engine", { setting: facts.toldKey }), label: "Record it" },
    },
  ];
}

function state(data: ClearCompany): { tone: "ok" | "warn" | "neutral"; label: string } {
  if (data.enabled) return data.ready ? { tone: "ok", label: "On" } : { tone: "warn", label: "On, not complete" };
  const testing = data.test_accounts.length;
  if (testing > 0) {
    return { tone: "neutral", label: `Testing on ${formatCount(testing)} ${testing === 1 ? "account" : "accounts"}` };
  }
  return data.ready ? { tone: "neutral", label: "Off, ready" } : { tone: "neutral", label: "Off" };
}

/** Real calls on one of these voices for the accounts chosen here, before clients are told. */
function TestAccounts({ facts, data, onSaved }: { facts: Facts; data: ClearCompany; onSaved: () => void }) {
  const [choosing, setChoosing] = useState(false);
  const chosen = data.test_accounts;
  return (
    <section aria-label={`Test ${facts.name} on chosen accounts`} className="space-y-2 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h4 className="text-body font-semibold text-ink">Test on chosen accounts</h4>
        {/* One element: the button and its reason are two, and would be spread across the row. */}
        <div>
          <ActionButton
            variant="secondary-sm"
            waitingFor={
              data.can_test || chosen.length > 0 ? null : "Do the steps above first, except telling clients."
            }
            onClick={() => setChoosing(true)}
          >
            {chosen.length === 0 ? "Choose accounts" : "Change accounts"}
          </ActionButton>
        </div>
      </div>
      <p className="text-body text-ink">
        Only accounts you own or that agreed: their agents&apos; words go to {facts.reader}.
      </p>
      {chosen.length > 0 ? (
        <ul aria-label={`Accounts testing ${facts.name}`} className="flex flex-wrap gap-x-4 gap-y-1">
          {chosen.map((account) => (
            <li key={account.tenant_id}>
              <Link href={`/admin/tenants/${account.tenant_id}/agents`} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
                {account.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-meta text-ink-muted">No account yet.</p>
      )}
      <Drawer
        open={choosing}
        onClose={() => setChoosing(false)}
        title={`Test ${facts.name} on chosen accounts`}
        description={`Their agents can be given a ${facts.name} voice, and calls speak with it.`}
        width="md"
      >
        <SettingForm
          settingKey={facts.testKey}
          onDone={() => setChoosing(false)}
          onSaved={() => {
            setChoosing(false);
            onSaved();
          }}
        />
      </Drawer>
    </section>
  );
}

/** Agents on one of these voices whose calls cannot speak with it: callers hear the stand-in. */
function AgentsToChange({ name, agents }: { name: string; agents: ClearCompany["agents_to_change"] }) {
  if (agents.length === 0) return null;
  return (
    <NoticeBox
      tone="warn"
      title={`${formatCount(agents.length)} ${agents.length === 1 ? "agent needs" : "agents need"} another voice`}
    >
      <p className="mt-1">Set to a {name} voice their calls cannot use, so callers hear a Sarvam voice instead.</p>
      <ul className="mt-2 space-y-1">
        {agents.map((agent) => (
          <li key={agent.agent_id}>
            <Link href={agentVoiceHref(agent.tenant_id, agent.agent_id)} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
              {agent.agent_name}
            </Link>
            <p className="text-meta text-ink-muted">
              {`${agent.tenant_name}: `}
              {agent.unspoken_language === null
                ? `the account may not use ${name}`
                : `the voice does not speak ${lookup(LANGUAGE_NAMES, agent.unspoken_language) ?? agent.unspoken_language}`}
            </p>
          </li>
        ))}
      </ul>
    </NoticeBox>
  );
}

/** Gnani's or Koyal's voices on the Clear level: the switch, and what is still missing before it. */
export function ClearCompanyCard({ company, onAdd }: { company: ClearCompanyKey; onAdd: () => void }) {
  const facts = FACTS[company];
  const title = `${facts.name} voices`;
  const [settling, setSettling] = useState(false);
  const asked = useClearCompany(company, { settling });
  useEffect(() => {
    if (!settling) return;
    const done = window.setTimeout(() => setSettling(false), SETTLES_IN_MS);
    return () => window.clearTimeout(done);
  }, [settling]);

  if (asked.error != null && !asked.data) {
    return (
      <Section headingLevel={3} title={title}>
        <ReadFailure
          error={asked.error}
          what={`Whether ${title} are ready did not load.`}
          onRetry={() => void asked.refetch()}
        />
      </Section>
    );
  }
  if (!asked.data) {
    return (
      <Panel>
        <Skeleton rows={2} label={`Reading whether ${title} are ready`} />
      </Panel>
    );
  }

  const data = asked.data;
  const steps = companySteps(company, data);
  const items: ChecklistItem[] = steps.map((step) => ({
    id: step.id,
    label: step.label,
    state: step.done ? "done" : "todo",
    detail: step.done ? undefined : step.detail,
    action: step.done ? undefined : step.go === null ? (
      <button type="button" className={SECONDARY_BUTTON_SM} onClick={onAdd}>
        Add voices
      </button>
    ) : (
      <Link href={step.go.href} className={SECONDARY_BUTTON_SM}>
        {step.go.label}
      </Link>
    ),
  }));
  const pill = state(data);

  return (
    <Panel as="section" className="space-y-4">
      {/* The rest stays under it: the test accounts may be open, with a change half made. */}
      <ReadAgainFailed what={`${title} did not refresh.`} read={asked} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="text-body font-semibold text-ink">{title}</h3>
        <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        <InfoTip label={title}>
          More voices for the Clear level, at the same price to clients. Sarvam speaks
          in a voice of the same gender when {facts.name} fails or is full.
        </InfoTip>
        {(data.enabled || data.test_accounts.length > 0) && data.live_calls !== null ? (
          <p className="text-meta tabular-nums text-ink-muted">
            {formatCount(data.live_calls)} of {formatCount(data.places)} calls at once in use
          </p>
        ) : null}
        {data.ready || data.enabled ? (
          <Link href={configHref("voice-engine", { setting: facts.switchKey })} className={`${SECONDARY_BUTTON_SM} sm:ml-auto`}>
            {data.enabled ? "Open the switch" : "Switch on"}
          </Link>
        ) : null}
      </div>

      {/* On and complete, there is nothing "before" it any more. */}
      {data.enabled && data.ready ? null : (
        <Checklist
          label={data.enabled ? "Still to do" : `Before ${title} can be switched on`}
          items={items}
          collapsible
          defaultOpen={!data.ready}
        />
      )}
      {/* On for every client, there is nothing left to try on a few. */}
      {data.enabled ? null : <TestAccounts facts={facts} data={data} onSaved={() => setSettling(true)} />}
      <AgentsToChange name={facts.name} agents={data.agents_to_change} />
    </Panel>
  );
}
