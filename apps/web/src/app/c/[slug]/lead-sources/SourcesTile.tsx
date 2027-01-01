"use client";

import { GitMerge, Plus } from "lucide-react";

import { IconTile } from "@/components/console/iconTile";
import { CardName, LightTile, TileFigure } from "@/components/console/lightCards";
import { StatusPill } from "@/components/console/statusPill";
import { PRIMARY_BUTTON, Skeleton, formatCount } from "@/components/ui";
import type { LeadSource } from "@/lib/api/leadSources";
import { useOwnWords } from "@/lib/api/ownWords";

import { NOT_LOADED } from "../campaigns/FoldSection";

import { arrivesUncalled } from "./SourceCards";
import { CREATABLE_SOURCES, sourceIcon, sourceLogo } from "./sourceKinds";

/** What the add form offers by name; "Something else" has no mark of its own. */
const OFFERED = CREATABLE_SOURCES.filter((kind) => kind !== "custom");
/** The most marks on one line; the number over them counts every source. */
const MARKS = 6;

/** "All on", "2 on, 1 off", or "Off" for the only one. */
export function onWords(items: readonly LeadSource[]): string {
  const on = items.filter((item) => item.active).length;
  if (on === items.length) return items.length === 1 ? "On" : "All on";
  if (on === 0) return items.length === 1 ? "Off" : "All off";
  return `${formatCount(on)} on, ${formatCount(items.length - on)} off`;
}

/** Where new people come from, in one look: how many sources, which, and whether they are on. */
export function SourcesTile({
  id,
  items,
  failed,
  refusal,
  onAdd,
}: {
  id?: string;
  items: readonly LeadSource[] | undefined;
  failed: boolean;
  /** Why this person cannot add one, if they cannot. */
  refusal: string | null;
  onAdd: () => void;
}) {
  const own = useOwnWords();
  const kinds: readonly string[] = items?.length ? [...new Set(items.map((item) => item.source))] : items ? OFFERED : [];
  const uncalled = items?.filter(arrivesUncalled).length ?? 0;
  return (
    <LightTile id={id}>
      <CardName icon={GitMerge} place="sea" heading="h2">
        {`Where new ${own.people} come from`}
      </CardName>
      {items === undefined ? (
        failed ? (
          <TileFigure>{NOT_LOADED()}</TileFigure>
        ) : (
          <div className="mt-4">
            <Skeleton rows={3} />
          </div>
        )
      ) : items.length === 0 ? (
        <TileFigure under="Your website form, Facebook and Instagram ads, or a sheet">None yet</TileFigure>
      ) : (
        <TileFigure under={onWords(items)}>
          {formatCount(items.length)} {items.length === 1 ? "source" : "sources"}
        </TileFigure>
      )}
      {kinds.length > 0 ? (
        <div aria-hidden className="mt-4 flex flex-wrap items-center gap-2">
          {kinds.slice(0, MARKS).map((kind) => (
            <IconTile key={kind} service={sourceLogo(kind)} icon={sourceIcon(kind)} />
          ))}
          {kinds.length > MARKS ? <span className="text-meta text-ink-muted">+{kinds.length - MARKS}</span> : null}
        </div>
      ) : null}
      {uncalled > 0 ? (
        <p className="mt-3">
          <StatusPill tone="warn" wrap>
            {uncalled === items?.length ? `New ${own.people} are not called` : `Nobody calls from ${formatCount(uncalled)} of them`}
          </StatusPill>
        </p>
      ) : null}
      <div className="mt-auto pt-4">
        <button
          type="button"
          onClick={onAdd}
          disabled={refusal !== null}
          title={refusal ?? undefined}
          className={`${PRIMARY_BUTTON} max-sm:w-full`}
        >
          <Plus aria-hidden className="h-4 w-4" />
          {items?.length === 0 ? "Add your first source" : "Add a source"}
        </button>
      </div>
    </LightTile>
  );
}
