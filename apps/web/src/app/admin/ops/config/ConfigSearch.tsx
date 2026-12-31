"use client";

import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { BESIDE_TABS } from "@/app/admin/ops/OpenRow";
import { modelName } from "@/app/admin/ops/modelNames";
import { MonoValue } from "@/app/admin/ops/opsLanguage";
import { SearchField } from "@/components/arc/search-field";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { FilterChip, SECONDARY_BUTTON_SM, formatCountOf } from "@/components/ui";
import type { ConfigList } from "@/lib/api/opsConfig";
import { useInrLlmPrices, useModelPrices } from "@/lib/api/opsModelPricing";
import { useSecrets } from "@/lib/api/opsSecrets";

import { SettingsList } from "./ConfigTopic";
import type { PanelAccess } from "./configPanels";
import { configHref, featureHref, featuresFound, searchPage, type ConfigFilter } from "./configTopics";

/**
 * Find anything on the page: a setting (its name now or before, key, variable, words or value), a
 * topic (its name, what it is about, what its panels list), or a key by its name. "Edited from
 * default" narrows the settings to what somebody changed, "Not set" to the ones with no value. While a
 * filter is on, only the topics that hold a match are drawn, each with the settings found in it.
 */
export function ConfigSearchBar({
  filter,
  unset,
  onChange,
}: {
  filter: ConfigFilter;
  /** How many settings the call service in use reads have no value. */
  unset: number;
  onChange: (next: ConfigFilter) => void;
}) {
  return (
    <>
      {/* Filtered on every keystroke: the index is local, so there is nothing to debounce. */}
      <SearchField
        label="Search settings and keys"
        hideLabel
        className={`${BESIDE_TABS} sm:w-64`}
        value={filter.query}
        onValueChange={(query) => onChange({ ...filter, query })}
        placeholder="Search settings"
        autoCorrect="off"
        autoCapitalize="off"
        slashToFocus
      />
      <div className="flex flex-wrap items-center gap-2">
        <FilterChip
          label="Edited from default"
          active={filter.changedOnly}
          onClick={() => onChange({ ...filter, changedOnly: !filter.changedOnly })}
        />
        <FilterChip
          label="Not set"
          count={unset}
          active={filter.unsetOnly === true}
          onClick={() => onChange({ ...filter, unsetOnly: !filter.unsetOnly })}
        />
        <InfoTip label="Configuration">
          <p>Each change needs a reason. Stored keys are never shown.</p>
          <p>
            Settings and vendor keys you can change without the server. Most changes reach every live agent within
            seconds; a row that needs a restart says so. Keys can be replaced, never shown.
          </p>
        </InfoTip>
      </div>
    </>
  );
}

/**
 * The model ids and names the AI prices list, for the search index, and whether a
 * read behind them failed (then the topic is still found by its name, and the results say
 * the model names were not searched rather than implying there are none).
 */
function useModelNames(): { names: string[]; failed: boolean } {
  const dollars = useModelPrices();
  const rupees = useInrLlmPrices();
  const names: string[] = [];
  if (dollars.data) {
    for (const price of dollars.data.prices) names.push(price.model, modelName(price.model));
    for (const row of dollars.data.tts_prices) names.push(row.provider, row.tts_model, row.tier_label);
  }
  if (rupees.data) {
    for (const row of rupees.data.prices) names.push(row.model, modelName(row.model));
  }
  return { names: names.filter(Boolean), failed: dollars.isError || rupees.isError };
}

export function ConfigSearchResults({
  config,
  filter,
  access,
  onClear,
  onOpen,
}: {
  config: ConfigList;
  filter: ConfigFilter;
  access: PanelAccess;
  onClear: () => void;
  onOpen: (topic: string) => void;
}) {
  const secrets = useSecrets(access.keys.allowed);
  const models = useModelNames();
  // Names only, and only for a viewer who may read them; a failed read searches none and
  // says so below.
  const keys = access.keys.allowed && secrets.data ? secrets.data.secrets.map((secret) => secret.key) : null;
  const unsearched = [
    models.failed ? "model names (the AI prices did not load)" : null,
    access.keys.allowed && secrets.isError ? "names of keys (they did not load)" : null,
  ].filter((item): item is string => item !== null);
  const found = searchPage(config, filter, keys, {
    model_pricing: models.names,
    server_only_keys: config.bootstrap.flatMap((entry) => [entry.key, entry.label]),
  });
  const elsewhere = featuresFound(config, filter);
  const settings = found.reduce((total, each) => total + each.fields.length, 0) + elsewhere.length;
  const nothing = found.length + elsewhere.length === 0;
  const typed = filter.query.trim();
  // A filter on its own is not a search: its own chip turns it off, and is still in view.
  const chosen = [
    filter.unsetOnly ? "Not set" : null,
    filter.changedOnly ? "Edited from default" : null,
  ].filter((name): name is string => name !== null);

  return (
    <section aria-labelledby="config-search-heading" className="flex min-w-0 flex-col gap-(--panel-gap,1.25rem)">
      <Panel className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="config-search-heading" className="text-heading text-ink">
            {typed || chosen.length === 0 ? "Search results" : chosen.join(", ")}
          </h2>
          {typed && (
            <button type="button" onClick={onClear} className={SECONDARY_BUTTON_SM}>
              <X aria-hidden className="h-3.5 w-3.5" />
              Clear search
            </button>
          )}
        </div>
        {/* Polite: the count follows typing and must not interrupt it. */}
        <p role="status" className="text-body text-ink-muted">
          {nothing
            ? typed
              ? `Nothing here matches "${typed}". Try another word, or clear the search to see every topic.`
              : "No setting here."
            : settings > 0
              ? formatCountOf(settings, "setting")
              : formatCountOf(found.length, "topic")}
        </p>
        {unsearched.length > 0 && <p className="text-meta text-ink-muted">Not searched: {unsearched.join("; ")}.</p>}
      </Panel>
      {found.map(({ topic, group, fields, keys: names }) => (
        <FoundCard
          key={topic.id}
          title={topic.label}
          note={group}
          action={
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              aria-label={`Open ${topic.label}`}
              onClick={() => onOpen(topic.id)}
            >
              Open
            </button>
          }
        >
          {names.length > 0 && (
            <ul className="divide-y divide-line" aria-label="Keys">
              {names.map((name) => (
                <li key={name}>
                  <Link href={configHref({ credential: name })} className={PLACE_ROW}>
                    <MonoValue className="min-w-0 [overflow-wrap:anywhere]">{name}</MonoValue>
                    <ArrowRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {fields.length > 0 ? (
            <SettingsList fields={fields} access={access.settings} label={topic.label} ruled />
          ) : names.length === 0 ? (
            <p className="text-body text-ink-muted">{topic.line}</p>
          ) : null}
        </FoundCard>
      ))}
      {elsewhere.length > 0 && (
        <FoundCard title="Client features" note="On its own page">
          <ul className="divide-y divide-line" aria-label="Settings in Client features">
            {elsewhere.map((field) => (
              <li key={field.key}>
                <Link href={featureHref(field.key)} className={PLACE_ROW}>
                  <span className="min-w-0">
                    <span className="block text-body text-ink">{field.label}</span>
                    <span className="mt-0.5 block text-meta text-ink-muted">{field.description}</span>
                  </span>
                  <ArrowRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </FoundCard>
      )}
    </section>
  );
}

function FoundCard({
  title,
  note,
  action,
  children,
}: {
  title: string;
  note: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Panel as="section" className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 text-heading text-ink">
          {title}
          <span className="ml-2 inline-block text-meta font-normal text-ink-muted">{note}</span>
        </h2>
        {action}
      </div>
      {children}
    </Panel>
  );
}

const PLACE_ROW =
  "-mx-2 flex w-[calc(100%+var(--spacing)*4)] items-start justify-between gap-3 rounded-md px-2 py-3 text-left hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand";
