"use client";

import { ArrowRight, ToggleRight, X } from "lucide-react";
import Link from "next/link";

import { BESIDE_TABS } from "@/app/admin/ops/OpenRow";
import { modelName } from "@/app/admin/ops/modelNames";
import { MonoValue } from "@/app/admin/ops/opsLanguage";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { SearchField } from "@/components/arc/search-field";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { EVEN_ROWS, RowBody, RowValue } from "@/components/console/rowValue";
import { FilterChip, SECONDARY_BUTTON_SM } from "@/components/ui";
import type { ConfigList } from "@/lib/api/opsConfig";
import { useInrLlmPrices, useModelPrices } from "@/lib/api/opsModelPricing";
import { useSecrets } from "@/lib/api/opsSecrets";

import { SettingsList } from "./ConfigSection";
import { sectionLook } from "./sectionRows";
import {
  featureHref,
  featuresFound,
  filterAcrossSections,
  matchTargets,
  screenSections,
  searchTargets,
  sectionAnchor,
  servedSections,
  suggestedSection,
  type ConfigFilter,
  type SearchTarget,
} from "./configSections";

type Access = { allowed: boolean; reason: string | null };

/**
 * Find anything on the configuration screen: a setting (its name, key, variable,
 * description, section or value), a section, a panel (by its title, what it holds and the
 * names it lists, such as a model id), or a credential by its name. "Edited from default"
 * narrows the settings to what somebody changed, "Not set" to the ones with no value. While a filter is on, only the
 * rows that hold a match are drawn, opened on what was found, and each place jumps to where it is.
 */
export function ConfigSearchBar({
  filter,
  unset,
  onChange,
}: {
  filter: ConfigFilter;
  /** How many settings the engine in use reads have no value. */
  unset: number;
  onChange: (next: ConfigFilter) => void;
}) {
  return (
    <>
      {/* Filtered on every keystroke: the index is local, so there is nothing to debounce. */}
      <SearchField
        label="Search settings, panels and credentials"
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
        <InfoTip label="Platform configuration">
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
 * The model ids and names the Model prices panel lists, for the search index, and whether a
 * read behind them failed (then the panel is still found by its title, and the results say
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
  secretsAccess,
  onClear,
  onJump,
}: {
  config: ConfigList;
  filter: ConfigFilter;
  access: Access;
  /** Whether this viewer may read credential names; never their values. */
  secretsAccess: Access;
  onClear: () => void;
  onJump: (section: string, anchor: string) => void;
}) {
  const secrets = useSecrets(secretsAccess.allowed);
  const models = useModelNames();
  // Names only, and only for a viewer who may read them; a failed read searches none and
  // says so below.
  const credentialKeys =
    secretsAccess.allowed && secrets.data ? secrets.data.secrets.map((secret) => secret.key) : null;
  const unsearched = [
    models.failed ? "model names (the model price read failed)" : null,
    secretsAccess.allowed && secrets.isError ? "credential names (the credentials read failed)" : null,
  ].filter((item): item is string => item !== null);
  const groups = filterAcrossSections(config, filter);
  const settings = groups.reduce((total, group) => total + group.fields.length, 0);
  // Panels and credentials have no "edited" state, so "Edited from default" and "Not set" show settings.
  const targets = filter.changedOnly || filter.unsetOnly
    ? []
    : matchTargets(searchTargets(config, credentialKeys, { model_pricing: models.names }), filter.query);
  // One row for each section that holds a match, in the order the rows stand in without a search.
  const found = screenSections(servedSections(config))
    .map(({ id, label }) => ({
      id,
      label,
      fields: groups.find((group) => group.section.id === id)?.fields ?? [],
      places: targets.filter((target) => target.section === id),
    }))
    .filter((row) => row.fields.length + row.places.length > 0);
  const elsewhere = featuresFound(config, filter);
  const nothing = settings + targets.length + elsewhere.length === 0;
  const suggestion = nothing && filter.query.trim() ? suggestedSection(config, filter.query) : null;

  const typed = filter.query.trim();
  // A filter on its own is not a search: its own chip turns it off, and is still in view.
  const chosen = [
    filter.unsetOnly ? "Not set" : null,
    filter.changedOnly ? "Edited from default" : null,
  ].filter((name): name is string => name !== null);

  return (
    <section aria-labelledby="config-search-heading" className="flex min-w-0 flex-col gap-(--panel-gap,1.25rem)">
      <Panel className="space-y-3">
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
              ? `Nothing on this screen matches "${typed}".`
              : "No setting here."
            : resultSummary(settings + elsewhere.length, targets.length)}
        </p>
        {unsearched.length > 0 && (
          <p className="text-meta text-ink-muted">Not searched: {unsearched.join("; ")}.</p>
        )}
        {suggestion && (
          <div className="space-y-2">
            <p className="text-body text-ink-muted">Clear the search to see every section, or open the closest one.</p>
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              onClick={() => onJump(suggestion.id, sectionAnchor(suggestion.id))}
            >
              Open {suggestion.label}
              <ArrowRight aria-hidden className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </Panel>
      {found.length + elsewhere.length > 0 && (
        <FoldGroup rows className={EVEN_ROWS}>
          {elsewhere.length > 0 && (
            <FoldSection
              id="config-section-client-features"
              found
              title="Client features"
              tone="add"
              icon={ToggleRight}
              value={<RowValue>{resultSummary(elsewhere.length, 0)}</RowValue>}
            >
              <RowBody>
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
              </RowBody>
            </FoldSection>
          )}
          {found.map(({ id, label, fields, places }) => {
            const { icon, tone } = sectionLook(id);
            return (
              // `found` opens it while the search lasts, over whatever the person had folded.
              <FoldSection
                key={id}
                id={sectionAnchor(id)}
                found
                title={label}
                tone={tone}
                icon={icon}
                value={<RowValue>{resultSummary(fields.length, places.length)}</RowValue>}
              >
                <RowBody className="space-y-4">
                  {places.length > 0 && (
                    <ul className="divide-y divide-line" aria-label={`Places in ${label}`}>
                      {places.map((target) => (
                        <li key={target.anchor}>
                          <TargetRow target={target} sectionLabel={label} onJump={onJump} />
                        </li>
                      ))}
                    </ul>
                  )}
                  {fields.length > 0 && <SettingsList fields={fields} access={access} />}
                  <button
                    type="button"
                    className={SECONDARY_BUTTON_SM}
                    aria-label={`Open section: ${label}`}
                    onClick={() => onJump(id, sectionAnchor(id))}
                  >
                    Open section
                    <ArrowRight aria-hidden className="h-3.5 w-3.5" />
                  </button>
                </RowBody>
              </FoldSection>
            );
          })}
        </FoldGroup>
      )}
    </section>
  );
}

function resultSummary(settings: number, places: number): string {
  const parts: string[] = [];
  if (settings > 0) parts.push(settings === 1 ? "1 setting" : `${settings} settings`);
  if (places > 0) parts.push(places === 1 ? "1 place" : `${places} places`);
  return parts.join(" and ");
}

const PLACE_ROW =
  "-mx-2 flex w-[calc(100%+var(--spacing)*4)] items-start justify-between gap-3 rounded-md px-2 py-3 text-left hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand";

const KIND_LABEL: Record<SearchTarget["kind"], string> = {
  section: "Section",
  panel: "Panel",
  credential: "Credential",
};

function TargetRow({
  target,
  sectionLabel,
  onJump,
}: {
  target: SearchTarget;
  sectionLabel: string;
  onJump: (section: string, anchor: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onJump(target.section, target.anchor)}
      className={PLACE_ROW}
    >
      <span className="min-w-0">
        <span className="block text-body text-ink">
          {target.kind === "credential" ? <MonoValue>{target.title}</MonoValue> : target.title}
        </span>
        <span className="mt-0.5 block text-meta text-ink-muted">
          {KIND_LABEL[target.kind]}
          {target.kind !== "section" ? ` in ${sectionLabel}` : ""}. {target.detail}
        </span>
      </span>
      <ArrowRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />
    </button>
  );
}
