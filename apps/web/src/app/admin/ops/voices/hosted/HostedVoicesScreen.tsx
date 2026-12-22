"use client";

import { useState } from "react";
import { ChevronDown, Plus, RefreshCw } from "lucide-react";

import { sentenceCase } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FilterToolbar, type ActiveFilter } from "@/components/arc/filter-toolbar";
import { SearchField } from "@/components/arc/search-field";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import {
  PRIMARY_BUTTON,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatCountOf,
} from "@/components/ui";
import type { HostedVoices } from "@/lib/api/opsHostedVoices";
import { useRefreshVoiceCatalogue } from "@/lib/api/opsVoices";

import { AddVoicesDrawer } from "./AddVoicesDrawer";
import { ClearCompanyCard } from "./ClearCompanyCard";
import { MaynaHearingCard } from "./MaynaHearingCard";
import { FILTER_SELECT, HostedVoiceList, TierChips } from "./HostedVoiceList";
import { StudioVoicesCard } from "./StudioVoicesCard";
import { VoiceDrawer } from "./VoiceDrawer";
import {
  NO_FILTERS,
  accentOf,
  genderOf,
  applyFilters,
  choices,
  isFiltered,
  type PreviewFilter,
  type StateFilter,
  type TierFilter,
  type VoiceFilters,
} from "./voiceFilters";

const STATE_OPTIONS: { value: StateFilter; label: string }[] = [
  { value: "active", label: "Not archived" },
  { value: "offered", label: "Offered" },
  { value: "not_offered", label: "Not offered" },
  { value: "archived", label: "Archived" },
  { value: "any", label: "Any state" },
];
const PREVIEW_OPTIONS: { value: PreviewFilter; label: string }[] = [
  { value: "any", label: "Any preview" },
  { value: "with", label: "Has a preview" },
  { value: "without", label: "No preview" },
];

/**
 * The Voices page: the Clear voices of our Sarvam, Gnani and Plivo accounts and the Studio voices of our
 * Cartesia key (D-1097), as the engine in use lists them.
 *
 * Task first: which voices clients can pick (one compact row each, filterable), adding more
 * from the platform's full list (its own flow), and getting Studio ready. Everything about one
 * voice — its ids, preview, name, agents and, for a cloned person's voice, their consent — is
 * in its detail drawer, so the list stays scannable at hundreds of rows.
 *
 * `added` is the page's probe query, so the list costs no second request; the full platform
 * list is read only when "Add voices" opens.
 */
export function HostedVoicesScreen({ added }: { added: HostedVoices }) {
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filters, setFilters] = useState<VoiceFilters>(NO_FILTERS);
  const [more, setMore] = useState(false);
  const refresh = useRefreshVoiceCatalogue();
  // The answer is a toast: a line above the list moved the whole page under the reader.
  const refreshFeedback = useActionFeedback(refresh, {
    errorTitle: "The voices could not be re-read",
    successToast: (answer) => answer.note,
  });

  const voices = added.voices;
  const filtered = applyFilters(voices, filters);
  const accents = choices(voices, accentOf);
  const genders = choices(voices, genderOf);
  const tierCount = (tier: TierFilter) =>
    applyFilters(voices, { ...filters, tier }).length;
  const open = openId ? voices.find((v) => v.voice_id === openId) : undefined;
  const set = (patch: Partial<VoiceFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const openAdd = () => setAdding(true);
  const kept = voices.filter((v) => v.state !== "archived");
  const silent = kept.filter((v) => !v.preview_available).length;
  const archived = voices.length - kept.length;
  // Archived voices are out of the list until asked for, so they are out of its count too.
  const listed = filters.state === NO_FILTERS.state ? kept.length : voices.length;

  const studio = <StudioVoicesCard onRefresh={() => refreshFeedback.run()} refreshing={refreshFeedback.status} />;

  return (
    <PageStack>
      <PageTop
        summary={
          <>
            Clients can choose <b>{formatCountOf(added.offered, "voice")}</b>.{" "}
            {silent > 0 ? `${formatCount(silent)} added ${silent === 1 ? "voice has" : "voices have"} no preview. ` : null}
            <InfoTip label="Where these voices come from">
              <p>
                The Clear voices of Sarvam, Gnani and Koyal, and the Studio voices of our Cartesia key:{" "}
                {formatCount(added.cached)} on the platform in all.
              </p>
              <p>
                Refresh reads them again. Clone a voice in Cartesia, then refresh: it appears here, not added
                yet. Nothing here changes an agent or a call.
              </p>
            </InfoTip>
          </>
        }
        actions={
          <>
            <ActionButton
              variant="secondary"
              status={refreshFeedback.status}
              pendingLabel="Reading…"
              successLabel="Refreshed"
              onClick={() => refreshFeedback.run()}
            >
              <RefreshCw aria-hidden className="h-4 w-4" />
              Refresh
            </ActionButton>
            <button type="button" className={PRIMARY_BUTTON} onClick={openAdd}>
              <Plus aria-hidden className="h-4 w-4" />
              Add voices
            </button>
          </>
        }
      />

      {/* Studio's steps lead while one is left to do, and follow the list once it is ready. */}
      {added.studio_ready ? null : studio}

      <Section
        panel
        title="Offered voices"
        action={
          <p className="text-meta tabular-nums text-ink-muted">
            {formatCount(added.offered)} of {formatCount(kept.length)} offered
          </p>
        }
      >
        <div className="space-y-3">
        {voices.length > 0 && (
          <FilterToolbar
            search={
              <SearchField
                label="Search offered voices by name"
                hideLabel
                placeholder="Search by name"
                value={filters.query}
                onValueChange={(query) => set({ query })}
                className="sm:w-72"
              />
            }
            active={activeFilters(filters, set)}
            onClearAll={() => setFilters(NO_FILTERS)}
            count={{ shown: filtered.length, total: listed, noun: "voice" }}
            tools={
              archived > 0 && filters.state === NO_FILTERS.state ? (
                <button type="button" className={TEXT_ACTION} onClick={() => set({ state: "archived" })}>
                  Show {formatCount(archived)} archived
                </button>
              ) : undefined
            }
            filters={
              <>
              <TierChips value={filters.tier} onChange={(tier) => set({ tier })} countOf={tierCount} />
              {/* The rarer four stay one press away; one in use still shows as a chip below. A
                  phone already folds every filter behind "Filters", so there they all open at once. */}
              <button
                type="button"
                className={`${TEXT_ACTION} max-sm:hidden sm:mx-0`}
                aria-expanded={more}
                aria-controls="voices-more-filters"
                onClick={() => setMore((was) => !was)}
              >
                More filters
                <ChevronDown aria-hidden className={`h-4 w-4 motion-safe:transition-transform ${more ? "rotate-180" : ""}`} />
              </button>
              <div id="voices-more-filters" className={more ? "contents" : "contents sm:hidden"}>
              <FilterSelect
                label="State"
                value={filters.state}
                options={STATE_OPTIONS}
                onChange={(state) => set({ state })}
              />
              <FilterSelect
                label="Preview"
                value={filters.preview}
                options={PREVIEW_OPTIONS}
                onChange={(preview) => set({ preview })}
              />
              {accents.length > 1 && (
                <FilterSelect
                  label="Accent or language"
                  value={filters.accent}
                  options={[{ value: "", label: "Any accent" }, ...accents.map((a) => ({ value: a, label: a }))]}
                  onChange={(accent) => set({ accent })}
                />
              )}
              {genders.length > 0 && (
                <FilterSelect
                  label="Gender"
                  value={filters.gender}
                  options={[{ value: "", label: "Any gender" }, ...genders.map((g) => ({ value: g, label: sentenceCase(g) }))]}
                  onChange={(gender) => set({ gender })}
                />
              )}
              </div>
              </>
            }
          />
        )}

        <HostedVoiceList
          key={JSON.stringify(filters)}
          voices={filtered}
          onOpen={setOpenId}
          empty={
            voices.length === 0
              ? "No voice is added yet. Add Clear or Studio voices from the platform's list."
              : "No voice matches these filters."
          }
          onClearFilters={isFiltered(filters) ? () => setFilters(NO_FILTERS) : undefined}
          emptyAction={
            voices.length === 0 ? (
              <button type="button" className={SECONDARY_BUTTON_SM} onClick={openAdd}>
                <Plus aria-hidden className="h-4 w-4" />
                Add voices
              </button>
            ) : undefined
          }
        />
        </div>
      </Section>

      {added.studio_ready ? studio : null}
      <ClearCompanyCard company="gnani" onAdd={openAdd} />
      <ClearCompanyCard company="koyal" onAdd={openAdd} />
      <MaynaHearingCard />

      {adding && <AddVoicesDrawer onClose={() => setAdding(false)} />}
      {open && (
        <VoiceDrawer voice={open} onClose={() => setOpenId(null)} />
      )}
    </PageStack>
  );
}

/** Each filter that differs from the default, as a removable chip under the toolbar. */
function activeFilters(filters: VoiceFilters, set: (patch: Partial<VoiceFilters>) => void): ActiveFilter[] {
  const optionLabel = <T extends string>(options: { value: T; label: string }[], value: T) =>
    options.find((option) => option.value === value)?.label ?? value;
  const active: ActiveFilter[] = [];
  if (filters.query.trim())
    active.push({ id: "query", label: `“${filters.query.trim()}”`, onRemove: () => set({ query: "" }) });
  if (filters.tier !== NO_FILTERS.tier)
    active.push({ id: "tier", label: filters.tier === "clear" ? "Clear" : "Studio", onRemove: () => set({ tier: NO_FILTERS.tier }) });
  if (filters.state !== NO_FILTERS.state)
    active.push({ id: "state", label: optionLabel(STATE_OPTIONS, filters.state), onRemove: () => set({ state: NO_FILTERS.state }) });
  if (filters.preview !== NO_FILTERS.preview)
    active.push({ id: "preview", label: optionLabel(PREVIEW_OPTIONS, filters.preview), onRemove: () => set({ preview: NO_FILTERS.preview }) });
  if (filters.accent) active.push({ id: "accent", label: filters.accent, onRemove: () => set({ accent: "" }) });
  if (filters.gender) active.push({ id: "gender", label: sentenceCase(filters.gender), onRemove: () => set({ gender: "" }) });
  return active;
}

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <select
      aria-label={label}
      className={FILTER_SELECT}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
