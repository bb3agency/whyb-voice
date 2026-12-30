"use client";

/**
 * PICK FROM WHAT YOUR AGENTS KNOW (founder, 16 Nov 2026: one place to add things). The one
 * pick list a campaign's and an inbound line's Files both show: the account's typed notes,
 * files and links, each by its source id and pressed to pick it for Pip to write from, with
 * search once there are many. The last one adds something new, which is picked at once. Save
 * shows once a pick changed, and replaces the last choice.
 */

import type { UseMutationResult } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import { useMemo, useState } from "react";

import { SearchField } from "@/components/arc/search-field";
import { ActionButton } from "@/components/arc/feedback";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, Skeleton } from "@/components/ui";
import type { NewCampaignSource } from "@/lib/api/campaignWorkspace";
import { useKbNotes, useKbUploads, type KbUpload } from "@/lib/api/kb";
import { useClientRealm } from "@/lib/api/session";
import { useSwapFocus } from "@/lib/useSwapFocus";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { AddSourceForm } from "./AddSource";
import { matchesWords } from "./matchWords";

/** One press of the list. A website is one choice of all its pages, as it is one row in Knowledge. */
type SourceChoice = {
  key: string;
  ids: string[];
  name: string;
  kind: string;
  /** The owner keeps it off calls, so nothing is written from it. */
  offCalls: boolean;
};

/** Search shows from this many choices on. */
const SEARCH_FROM = 7;

/**
 * The names of the `saved` sources still in the pick list: one removed from What your agents
 * know stays in the saved ids but is not chosen any more. Null until the list has loaded.
 */
export function useChosenNames(saved: string[]): string[] | null {
  const { choices, ready } = useSourceChoices();
  if (!ready) return null;
  return choices.filter((choice) => isChosen(choice, saved)).map((choice) => choice.name);
}

const isChosen = (choice: SourceChoice, chosen: string[]) => choice.ids.some((id) => chosen.includes(id));

/** A website's name in the list: its address without what every address has. */
function hostOf(upload: KbUpload): string {
  try {
    return new URL(upload.source_url ?? "").hostname.replace(/^www\./, "");
  } catch {
    return upload.name;
  }
}

function uploadChoices(uploads: readonly KbUpload[]): SourceChoice[] {
  const sites = new Map<string, SourceChoice>();
  return uploads.flatMap((upload) => {
    const offCalls = upload.calls_use === "no";
    if (!upload.site_id) {
      const kind = upload.source_kind === "url" ? "Link" : "File";
      return [{ key: upload.source_id, ids: [upload.source_id], name: upload.name, kind, offCalls }];
    }
    const held = sites.get(upload.site_id);
    if (held) {
      held.ids.push(upload.source_id);
      held.offCalls &&= offCalls;
      return [];
    }
    const site = { key: upload.site_id, ids: [upload.source_id], name: hostOf(upload), kind: "Website", offCalls };
    sites.set(upload.site_id, site);
    return [site];
  });
}

/** The account's knowledge as a pick list: typed notes and uploads, each by its source id. */
function useSourceChoices() {
  const { session } = useClientRealm();
  const notes = useKbNotes(session);
  const uploads = useKbUploads(session);
  const choices = useMemo<SourceChoice[]>(() => {
    const fromNotes = (notes.data?.notes ?? [])
      .filter((note) => note.state !== "removed")
      .map((note) => ({ key: note.id, ids: [note.id], name: note.name, kind: "Note", offCalls: false }));
    // A replaced file's old copy is archived; Knowledge hides it, and so does this.
    const fromUploads = uploadChoices((uploads.data ?? []).filter((upload) => upload.review_state !== "archived"));
    return [...fromUploads, ...fromNotes];
  }, [notes.data, uploads.data]);
  return {
    choices,
    isLoading: notes.isLoading || uploads.isLoading,
    error: notes.error ?? uploads.error,
    ready: notes.data !== undefined && uploads.data !== undefined,
    refetch: () => {
      void notes.refetch();
      void uploads.refetch();
    },
  };
}

/** A file or note as one press: tinted with a tick once it is picked. */
const PILL =
  "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-[0.625rem] border px-3 py-1.5 text-body leading-snug has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand touch:min-h-11";

export function SourcePicker<TData, TError, TContext>({
  saved,
  legend,
  canWrite,
  refusal,
  save,
  add,
}: {
  /** The source ids picked now. */
  saved: string[];
  /** What the list is for, for a screen reader ("Sources for this line"). */
  legend: string;
  canWrite: boolean;
  refusal?: string;
  save: UseMutationResult<TData, TError, string[], TContext>;
  /** Puts a new file, link or note into Knowledge and picks it. */
  add: Pick<UseMutationResult<unknown, Error, NewCampaignSource>, "mutateAsync" | "isPending" | "error" | "reset">;
}) {
  const [adding, setAdding] = useState(false);
  const { opener, form } = useSwapFocus<HTMLDivElement>(adding);
  const sources = useSourceChoices();
  const [picked, setPicked] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  // A file added below is saved at once while ticks here still wait: it joins them.
  const [before, setBefore] = useState(saved);
  if (before.join() !== saved.join()) {
    setBefore(saved);
    if (picked) {
      const kept = picked.filter((id) => saved.includes(id) || !before.includes(id));
      setPicked([...kept, ...saved.filter((id) => !before.includes(id) && !kept.includes(id))]);
    }
  }
  const chosen = picked ?? saved;
  const dirty = picked !== null && [...picked].sort().join() !== [...saved].sort().join();
  useUnsavedGuard(dirty);
  const shown = sources.choices.filter((choice) => matchesWords(query, [choice.name, choice.kind]));
  // Picked ids no longer in the list have no box to untick, so they are cleared as a group.
  const known = new Set(sources.choices.flatMap((choice) => choice.ids));
  const gone = sources.ready ? chosen.filter((id) => !known.has(id)) : [];
  const toggle = (choice: SourceChoice) =>
    setPicked((current) => {
      const base = current ?? saved;
      return isChosen(choice, base) ? base.filter((id) => !choice.ids.includes(id)) : [...base, ...choice.ids];
    });

  if (sources.isLoading) return <Skeleton rows={2} label="Loading what your agents know" />;
  if (!sources.ready) {
    return <ProblemNotice what="Your files and notes did not load." error={sources.error ?? new Error("Your files and notes did not load.")} onRetry={sources.refetch} />;
  }
  const removed =
    gone.length > 0 ? (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-body text-ink-muted">
          {gone.length === 1 ? "1 picked file or note was removed." : `${gone.length} picked files and notes were removed.`}
        </p>
        {/* A local edit, held while Save sources works; that button carries the spinner. */}
        <ActionButton
          variant="secondary-sm"
          disabled={!canWrite || save.isPending}
          title={refusal}
          onClick={() => setPicked(chosen.filter((id) => known.has(id)))}
        >
          Clear them
        </ActionButton>
      </div>
    ) : null;
  return (
    <Panel className="space-y-3">
      {removed}
      {sources.choices.length >= SEARCH_FROM && (
        <SearchField label="Search files and notes" hideLabel value={query} onValueChange={setQuery} placeholder="Search files and notes" />
      )}
      {sources.choices.length === 0 && <p className="text-body text-ink-muted">Nothing added to Knowledge yet.</p>}
      <div className="flex flex-wrap gap-2">
        {shown.length > 0 && (
          <fieldset className="contents">
            <legend className="sr-only">{legend}</legend>
            {shown.map((choice) => (
              <label
                key={choice.key}
                title={choice.kind}
                className={`${PILL} cursor-pointer border-(--button-line) bg-surface text-ink hover:bg-ink/[0.03] has-checked:border-transparent has-checked:bg-brand-soft has-checked:font-semibold has-checked:text-brand-strong has-disabled:cursor-not-allowed has-disabled:opacity-60`}
              >
                <input
                  type="checkbox"
                  className="peer sr-only"
                  checked={isChosen(choice, chosen)}
                  disabled={!canWrite || save.isPending || (choice.offCalls && !isChosen(choice, chosen))}
                  onChange={() => toggle(choice)}
                />
                <Check aria-hidden className="hidden h-3.5 w-3.5 shrink-0 peer-checked:block" strokeWidth={2.5} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {choice.name}
                  {choice.offCalls ? <span className="font-normal text-ink-muted"> · off calls</span> : null}
                </span>
                <span className="sr-only">, {choice.kind}</span>
              </label>
            ))}
          </fieldset>
        )}
        {adding ? null : (
          <button
            ref={opener}
            type="button"
            disabled={!canWrite}
            title={refusal}
            onClick={() => setAdding(true)}
            className={`press ${PILL} border-dashed border-(--button-line) font-semibold text-brand-strong hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:text-ink-faint`}
          >
            <Plus aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
            Add a file or note
          </button>
        )}
      </div>
      {sources.choices.length > 0 && shown.length === 0 && <p className="text-meta text-ink-muted">Nothing matches “{query}”.</p>}
      {adding ? (
        <div ref={form}>
          <AddSourceForm
            onAdd={(item) => {
              add.reset();
              return add.mutateAsync(item);
            }}
            adding={add.isPending}
            addError={add.error}
            onClose={() => {
              add.reset();
              setAdding(false);
            }}
          />
        </div>
      ) : null}
      {(dirty || save.isPending) && (
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="primary-sm"
            status={save.isPending ? "pending" : "idle"}
            pendingLabel="Saving…"
            disabled={!canWrite}
            title={refusal}
            onClick={() => save.mutate(chosen, { onSuccess: () => setPicked(null) })}
          >
            Save files and notes
          </ActionButton>
          <ActionButton variant="secondary-sm" disabled={save.isPending} onClick={() => setPicked(null)}>
            Cancel
          </ActionButton>
        </div>
      )}
      {save.error != null && <ProblemNotice error={save.error} />}
    </Panel>
  );
}
