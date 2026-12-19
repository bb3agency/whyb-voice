"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { ConfigForm } from "@/app/admin/ops/config/ConfigForm";
import { etagOf } from "@/app/admin/ops/config/configField";
import { configHref } from "@/app/admin/ops/config/configSections";
import { StatusPill } from "@/components/admin/kit";
import { Checklist, type ChecklistItem } from "@/components/console/checklist";
import { Drawer } from "@/components/console/drawer";
import { InfoTip } from "@/components/console/infoTip";
import { ActionButton } from "@/components/arc/feedback";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { NoticeBox, PRIMARY_BUTTON_SM, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatCount, formatRupeeRateExact } from "@/components/ui";
import { useOpsConfig } from "@/lib/api/opsConfig";
import { useClearCompany, type ClearCompany, type ClearCompanyKey } from "@/lib/api/opsHostedVoices";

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
  /** The page that does the step, or null when Add voices at the top of this one does. */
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
      detail: "Press Refresh, then Add voices, at the top of this page.",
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

/** Longer than a saved setting takes to reach every process. */
const SETTLES_IN_MS = 20_000;

/** The account picker, as the setting's own form: its reason, confirmation and record with it. */
function TestAccountsForm({ testKey, onDone, onSaved }: { testKey: string; onDone: () => void; onSaved: () => void }) {
  const config = useOpsConfig();
  if (config.error != null) return <ProblemNotice error={config.error} onRetry={() => void config.refetch()} />;
  const field = config.data?.fields.find((each) => each.key === testKey);
  if (!config.data) return <Skeleton rows={3} label="Reading the chosen accounts" />;
  const basis = field ? etagOf(field) : null;
  if (!field || basis === null) {
    return <p className="text-body text-ink-muted">Reload this page to choose accounts.</p>;
  }
  return <ConfigForm field={field} basis={basis} onDone={onDone} onWritten={onSaved} />;
}

/** Real calls on one of these voices for the accounts chosen here, before clients are told. */
function TestAccounts({ facts, data, onSaved }: { facts: Facts; data: ClearCompany; onSaved: () => void }) {
  const [choosing, setChoosing] = useState(false);
  const chosen = data.test_accounts;
  return (
    <section aria-label={`Test ${facts.name} on chosen accounts`} className="space-y-2 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 className="text-body font-semibold text-ink">Test on chosen accounts</h3>
        <ActionButton
          variant={data.can_test && chosen.length === 0 ? "primary-sm" : "secondary-sm"}
          waitingFor={
            data.can_test || chosen.length > 0 ? null : "Do the steps above first, except telling clients."
          }
          onClick={() => setChoosing(true)}
        >
          {chosen.length === 0 ? "Choose accounts" : "Change accounts"}
        </ActionButton>
      </div>
      <p className="text-body text-ink">
        Only accounts you own or that agreed: their agents&apos; words go to {facts.reader}.
      </p>
      {chosen.length > 0 ? (
        <ul aria-label={`Accounts testing ${facts.name}`} className="flex flex-wrap gap-x-4 gap-y-1">
          {chosen.map((account) => (
            <li key={account.tenant_id}>
              <Link href={`/admin/tenants/${account.tenant_id}/agents`} className={TEXT_ACTION}>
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
        <TestAccountsForm
          testKey={facts.testKey}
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

/** Agents still set to one of these voices their account may not use: callers hear the stand-in. */
function AgentsToChange({ name, agents }: { name: string; agents: ClearCompany["agents_to_change"] }) {
  if (agents.length === 0) return null;
  return (
    <NoticeBox
      tone="warn"
      title={`${formatCount(agents.length)} ${agents.length === 1 ? "agent needs" : "agents need"} another voice`}
    >
      <p className="mt-1">Set to a {name} voice they may not use, so callers hear a Sarvam voice instead.</p>
      <ul className="mt-2 space-y-1">
        {agents.map((agent) => (
          <li key={agent.agent_id}>
            <Link href={`/admin/tenants/${agent.tenant_id}/agents`} className={TEXT_ACTION}>
              {agent.agent_name}
            </Link>
            <span className="text-meta text-ink-muted">{` · ${agent.tenant_name}`}</span>
          </li>
        ))}
      </ul>
    </NoticeBox>
  );
}

/** Gnani's or Koyal's voices on the Clear level: the switch, and what is still missing before it. */
export function ClearCompanyCard({ company }: { company: ClearCompanyKey }) {
  const facts = FACTS[company];
  const title = `${facts.name} voices`;
  const [settling, setSettling] = useState(false);
  const asked = useClearCompany(company, { settling });
  useEffect(() => {
    if (!settling) return;
    const done = window.setTimeout(() => setSettling(false), SETTLES_IN_MS);
    return () => window.clearTimeout(done);
  }, [settling]);

  if (asked.error != null) {
    return (
      <Section panel title={title}>
        <ProblemNotice error={asked.error} onRetry={() => void asked.refetch()} />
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
  const next = steps.find((step) => !step.done);
  const items: ChecklistItem[] = steps.map((step) => ({
    id: step.id,
    label: step.label,
    state: step.done ? "done" : "todo",
    detail: step.done ? undefined : step.detail,
    action:
      step.done || step.go === null ? undefined : (
        <Link href={step.go.href} className={step === next ? PRIMARY_BUTTON_SM : TEXT_ACTION}>
          {step.go.label}
        </Link>
      ),
  }));
  const pill = state(data);

  return (
    <Panel as="section" className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-heading text-ink">{title}</h2>
        <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        <InfoTip label={title}>
          More voices for the Clear level, at the same price to clients. Sarvam still hears every
          caller, and speaks in a voice of the same gender when {facts.name} fails or is full.
        </InfoTip>
        {(data.enabled || data.test_accounts.length > 0) && data.live_calls !== null ? (
          <p className="text-meta tabular-nums text-ink-muted">
            {formatCount(data.live_calls)} of {formatCount(data.places)} calls at once in use
          </p>
        ) : null}
        {data.ready || data.enabled ? (
          <Link href={configHref("voice-engine", { setting: facts.switchKey })} className={`${data.enabled ? SECONDARY_BUTTON : PRIMARY_BUTTON_SM} sm:ml-auto`}>
            {data.enabled ? "Open the switch" : "Switch on"}
          </Link>
        ) : null}
      </div>

      <Checklist
        label={`Before ${title} can be switched on`}
        items={items}
        collapsible
        defaultOpen={!data.ready}
      />
      {/* On for every client, there is nothing left to try on a few. */}
      {data.enabled ? null : <TestAccounts facts={facts} data={data} onSaved={() => setSettling(true)} />}
      <AgentsToChange name={facts.name} agents={data.agents_to_change} />
    </Panel>
  );
}
