"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, Plus, RefreshCw } from "lucide-react";

import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { sentenceCase } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FilterSelect, FilterToolbar, type ActiveFilter } from "@/components/arc/filter-toolbar";
import { SearchField } from "@/components/arc/search-field";
import { InfoTip } from "@/components/console/infoTip";
import { FiltersButton, ListCard, QuickFilters, SearchButton } from "@/components/console/listTools";
import { PageTop } from "@/components/console/pageTop";
import { PageStack } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER } from "@/components/console/rowValue";
import {
  PRIMARY_BUTTON,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatCountOf,
} from "@/components/ui";
import type { HostedVoices } from "@/lib/api/opsHostedVoices";
import { useRefreshVoiceCatalogue } from "@/lib/api/opsVoices";
import { useKeptState } from "@/lib/keptState";

import { AddVoicesDrawer } from "./AddVoicesDrawer";
import { HostedVoiceList } from "./HostedVoiceList";
import { ReadyRow } from "./ReadyRow";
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
const TIERS: { value: TierFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "clear", label: "Clear" },
  { value: "studio", label: "Studio" },
];
const TIERS_IN_SIGHT: ReadonlySet<string> = new Set(TIERS.map((tier) => tier.value));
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
  // Found again on the way back from an agent a voice opened.
  const [filters, setFilters] = useKeptState<VoiceFilters>("ops.voices:filters", NO_FILTERS);
  const [more, setMore] = useState(false);
  // Open on the way back too, while words found again narrow the list.
  const [searching, setSearching] = useState(filters.query !== "");
  const searchBox = useRef<HTMLInputElement>(null);
  const focusSearch = useRef(false);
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
  const archived = voices.filter((v) => v.state === "archived");
  // Archived voices are out of the list until asked for, so they are out of its count too.
  const listed = filters.state === NO_FILTERS.state ? kept.length : voices.length;

  // Not while the list itself shows them, or each would stand on the page twice.
  const putAway = filters.state === "archived" || filters.state === "any" ? [] : archived;
  const active = activeFilters(filters, set);
  // The tier has its own buttons in sight, and the words their box.
  const hidden = active.filter((filter) => filter.id !== "tier" && filter.id !== "query").length;
  const openSearch = () => {
    setSearching(true);
    focusSearch.current = true;
  };
  useEffect(() => {
    if (!searching || !focusSearch.current) return;
    focusSearch.current = false;
    searchBox.current?.focus();
  }, [searching]);

  const ready = (
    <FoldGroup rows className={EVEN_ROWS}>
      <ReadyRow added={added} onAdd={openAdd} onRefresh={() => refreshFeedback.run()} refreshing={refreshFeedback.status} />
      {putAway.length > 0 ? (
        <FoldSection id="archived" title="Archived" tone="people" icon={Archive} value={formatCountOf(putAway.length, "voice")}>
          <div className="-mx-(--panel-x) -my-(--panel-y)">
            <HostedVoiceList label="Archived voices" voices={putAway} onOpen={setOpenId} empty={null} />
          </div>
        </FoldSection>
      ) : null}
    </FoldGroup>
  );

  return (
    <PageStack>
      <CampaignTop list />
      <PageTop
        actions={
          <>
            <ActionButton
              variant="secondary"
              status={refreshFeedback.status}
              pendingLabel={<span className="sr-only">Reading the voices again</span>}
              successLabel={<span className="sr-only">Refreshed</span>}
              aria-label="Refresh the voices"
              title="Refresh the voices"
              className="w-9 px-0! touch:w-11"
              onClick={() => refreshFeedback.run()}
            >
              <RefreshCw aria-hidden className="h-4 w-4" />
            </ActionButton>
            <button type="button" className={PRIMARY_BUTTON} onClick={openAdd}>
              <Plus aria-hidden className="h-4 w-4" />
              Add voices
            </button>
          </>
        }
      />

      {/* The set-up leads while a Studio step is left to do, and follows the list once it is ready. */}
      {added.studio_ready ? null : <div className={OPEN_ALL_UNDER}>{ready}</div>}

      <div className="flex min-w-0 flex-col gap-3">
        <ListCard>
          {voices.length > 0 && (
            <div className="flex flex-col gap-3 border-b border-line px-(--panel-x) py-3.5">
              <div className="flex items-start justify-between gap-2">
                <QuickFilters
                  label="Tier"
                  moreLabel="More tiers"
                  options={TIERS.map(({ value, label }) => ({ value, label, count: formatCount(tierCount(value)) }))}
                  inSight={TIERS_IN_SIGHT}
                  value={filters.tier}
                  onValueChange={(tier) => set({ tier: tier as TierFilter })}
                />
                <div className="flex shrink-0 items-center gap-2">
                  <SearchButton
                    label="Find a voice"
                    open={searching}
                    panelId="voices-search"
                    onOpen={openSearch}
                    onToggle={() => {
                      if (!searching) return openSearch();
                      // Closing it lets go of its words, or the list would stay narrowed by them unseen.
                      setSearching(false);
                      set({ query: "" });
                    }}
                  />
                  <FiltersButton open={more} panelId="voices-more-filters" count={hidden} onToggle={() => setMore((was) => !was)} />
                </div>
              </div>
              <div id="voices-search" hidden={!searching}>
                <SearchField
                  ref={searchBox}
                  label="Search offered voices by name"
                  hideLabel
                  placeholder="Search by name"
                  value={filters.query}
                  onValueChange={(query) => set({ query })}
                  className="sm:w-72"
                />
              </div>
              <div id="voices-more-filters" hidden={!more} role="group" aria-label="Filters">
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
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
              </div>
              {active.length > 0 ? (
                <FilterToolbar
                  className="space-y-0!"
                  active={active}
                  onClearAll={() => setFilters(NO_FILTERS)}
                  count={{ shown: filtered.length, total: listed, noun: "voice" }}
                />
              ) : null}
            </div>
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
                  <Plus aria-hidden className="h-3.5 w-3.5" />
                  Add voices
                </button>
              ) : undefined
            }
          />
        </ListCard>
        <p className="text-meta text-ink-muted">
          Clients can choose {formatCount(added.offered)} of {formatCountOf(kept.length, "voice")}.
          {silent > 0 ? ` ${formatCount(silent)} ${silent === 1 ? "has" : "have"} no preview.` : ""}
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
        </p>
      </div>

      {added.studio_ready ? <div className={OPEN_ALL_UNDER}>{ready}</div> : null}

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
