"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import { Bookmark, Trash2 } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import type { Session } from "@/lib/api/client";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD_INLINE, ProblemNotice } from "@/components/ui";
import { say, sayWith } from "@/lib/words/say";

/** The part of a saved view this bar reads. */
export interface NamedView {
  id: string;
  name: string;
}

/** One text for two sets of filters that ask for the same thing: a key left out and an empty one agree. */
function asAsked(value: unknown): string {
  const plain = (part: unknown): unknown => {
    if (Array.isArray(part)) return part.length ? part.map(plain) : null;
    if (typeof part !== "object" || part === null) return part ?? null;
    const kept = Object.entries(part)
      .map(([key, inner]) => [key, plain(inner)] as const)
      .filter(([, inner]) => inner !== null)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return kept.length ? kept : null;
  };
  return JSON.stringify(plain(value));
}

/** Whether saving `body` over `view` would leave it as it is. */
function leavesAsIs(body: { name: string }, view: NamedView): boolean {
  const saved = view as unknown as Record<string, unknown>;
  return Object.entries(body).every(([key, value]) => key === "name" || asAsked(value) === asAsked(saved[key]));
}

/** Save or update: `viewId` set means update that view. */
export interface SaveViewVars<B> {
  viewId?: string;
  body: B;
}

/**
 * NAMED LENSES OVER A LIST — the Leads table's and the Calls log's (SURFACES §2, D-893 L2).
 *
 * **Private to the person who saved them**, which is the industry default (Tableau custom
 * views, SeaTable private views both create private and require an explicit act to share)
 * and the only version with no leak surface.
 *
 * **A view holds every filter on the screen** except the search box, so applying one puts
 * all of them back and clears the rest; the caller's `bodyFor` and `onApply` are exact
 * inverses. A date range that ends today can be kept as "the last N days" (`rollingNote`),
 * on by default, because a view called "This week" that froze on the day it was saved would
 * quietly stop meaning this week.
 *
 * Once a filter differs from the chosen view the bar says so, and only then offers "Update":
 * before that it would save the same view again, or an emptied one over it.
 *
 * The `<select>` carries a visible `<label>` rather than a placeholder option: axe cannot
 * see placeholder-as-label and neither can a person who is not looking at the arrow.
 */
export function SavedViewBar<V extends NamedView, B extends { name: string }>({
  views,
  error,
  onRetry,
  activeViewId,
  canWrite,
  writeReason,
  onApply,
  bodyFor,
  session,
  useSave,
  useRemove,
  allLabel,
  describe,
  notice,
  rollingNote,
}: {
  views: V[] | undefined;
  error: unknown;
  /** Reads the list again, offered when it did not load. */
  onRetry?: () => void;
  activeViewId: string | undefined;
  canWrite: boolean;
  writeReason: string | null;
  onApply: (view: V | undefined) => void;
  /** The current filters as a view body; `rolling` keeps ranges ending today moving. */
  bodyFor: (name: string, rolling: boolean) => B;
  session: Session;
  /** The screen's save and delete hooks, created here because their feedback is given here. */
  useSave: (session: Session) => UseMutationResult<V, unknown, SaveViewVars<B>>;
  useRemove: (session: Session) => UseMutationResult<unknown, unknown, string>;
  /** The picker's "no view" entry, e.g. "All leads (no view)". */
  allLabel: string;
  /** One line on what the chosen view shows, or null. */
  describe?: (view: V) => string | null;
  /** A sentence about the chosen view the person must see (what it lost), or null. */
  notice?: (view: V) => string | null;
  /** Set while a date range on screen ends today: what keeping it moving means. */
  rollingNote: string | null;
}) {
  const ids = useId();
  const save = useSave(session);
  const remove = useRemove(session);
  // A new view closes its form, and an update takes its own button away, so both are said in a
  // toast. A refused name is said beside the form.
  const saving = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: (view, vars) => (vars.viewId ? say("Updated the view “{name}”", { name: view.name }) : say("Saved the view “{name}”", { name: view.name })),
  });
  const deleting = useActionFeedback(remove, {
    errorTitle: say("Could not delete the view"),
    successToast: say("View deleted"),
  });
  const updatingThis = Boolean(save.variables?.viewId);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  /** Whether dates that end today keep moving; null until the person says. */
  const [moving, setMoving] = useState<boolean | null>(null);

  const active = views?.find((v) => v.id === activeViewId);
  const asSaved = (keep: boolean) => (active ? leavesAsIs(bodyFor(active.name, keep), active) : true);
  const rolling = moving ?? !(active && !asSaved(true) && asSaved(false));
  // What the filters were when the view was put on them: a view whose saved shape the screen words
  // in another way still counts as unchanged then.
  const asPicked = useRef<{ id: string | undefined; filters: string }>({ id: activeViewId, filters: "" });
  const now = active || naming ? asAsked(bodyFor("", true)) : "";
  const latest = useRef(now);
  latest.current = now;
  useEffect(() => {
    if (asPicked.current.id === activeViewId) return;
    asPicked.current = { id: activeViewId, filters: now };
    setMoving(null);
  }, [activeViewId, now]);
  const changed = active !== undefined && !asSaved(rolling) && (moving !== null || asPicked.current.filters !== now);

  const description = active && describe && !changed ? describe(active) : null;
  const warning = active && notice ? notice(active) : null;

  // A request that never landed must not render as "you have no saved views" — that is a
  // statement about this person's account made from our own ignorance (BUILD-LOG §52).
  // One quiet line: the list under this bar is a reading of its own, and may well be there.
  if (error && !views)
    return (
      <p role="status" className="flex flex-wrap items-center gap-x-4 text-meta text-ink-muted">
        {say("Your saved views did not load.")}
        {onRetry ? (
          <button type="button" onClick={onRetry} className={TEXT_ACTION}>
            {say("Try again")}
          </button>
        ) : null}
      </p>
    );

  const rollingBox = rollingNote ? (
    <label className="flex items-start gap-2 text-meta text-ink touch:min-h-11">
      <input
        type="checkbox"
        checked={rolling}
        onChange={(e) => setMoving(e.target.checked)}
        className="mt-0.5"
      />
      <span>
        {sayWith("Keep the dates moving {part}", { part: <span className="text-ink-muted">({rollingNote})</span> })}
      </span>
    </label>
  ) : null;

  return (
    <div className="space-y-2">
      {/* The label sits beside the picker, not above it: one row for the whole bar. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2 max-sm:basis-full">
          <label htmlFor={`${ids}-pick`} className="shrink-0 text-meta text-ink-muted max-sm:sr-only">
            {say("Saved view")}
          </label>
          <select
            id={`${ids}-pick`}
            value={activeViewId ?? ""}
            // Disabled with a sentence rather than empty, while the list is still coming:
            // an empty picker reads as "you have none", which we do not yet know.
            disabled={views === undefined}
            onChange={(e) => onApply(views?.find((v) => v.id === e.target.value))}
            className={`${FIELD_INLINE} block max-w-full max-sm:w-full`}
          >
            <option value="">{views === undefined ? say("Reading your views…") : allLabel}</option>
            {(views ?? []).map((view) => (
              <option key={view.id} value={view.id}>
                {view.name}
              </option>
            ))}
          </select>
        </div>

        {naming ? (
          <form
            className="flex min-w-0 flex-wrap items-center gap-2 max-sm:basis-full"
            /* No rule on this form can refuse a submit, and `noValidate` is still here:
               it is the client realm's invariant that the BROWSER never writes a refusal
               on our screens (tests/formValidation.test.tsx pins it). */
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              const sent = now;
              save.mutate(
                { body: bodyFor(name.trim(), rolling) },
                {
                  onSuccess: (view) => {
                    setNaming(false);
                    setName("");
                    setMoving(null);
                    // Filters changed while it was being saved are what the person is looking at now.
                    if (latest.current === sent) onApply(view);
                  },
                },
              );
            }}
          >
            <label htmlFor={`${ids}-name`} className="shrink-0 text-meta text-ink-muted max-sm:basis-full">
              {say("Name this view")}
            </label>
            <input
              id={`${ids}-name`}
              // Pressing "Save this view" is asking to name it.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                // The refusal was about the last name.
                if (save.isError) save.reset();
              }}
              maxLength={60}
              autoComplete="off"
              className={`${FIELD_INLINE} w-48 max-sm:min-w-32 max-sm:flex-1`}
            />
            <ActionButton
              type="submit"
              variant="secondary"
              status={updatingThis ? "idle" : saving.status}
              successLabel={say("Saved")}
              disabled={!name.trim()}
            >
              {say("Save")}
            </ActionButton>
            <button
              type="button"
              onClick={() => {
                setNaming(false);
                setName("");
                if (save.isError) save.reset();
                // The button pressed goes away with the form.
                window.requestAnimationFrame(() => opener.current?.focus());
              }}
              className={`${TEXT_ACTION} mx-0`}
            >
              {say("Cancel")}
            </button>
          </form>
        ) : (
          <button
            ref={opener}
            type="button"
            onClick={() => setNaming(true)}
            disabled={!canWrite}
            title={writeReason ?? undefined}
            className={`${TEXT_ACTION} shrink-0`}
          >
            <Bookmark aria-hidden className="h-3.5 w-3.5" />
            {say("Save this view")}
          </button>
        )}

        {active && (
          <>
            {changed ? (
              <ActionButton
                variant="secondary-sm"
                status={updatingThis ? saving.status : "idle"}
                successLabel={say("Updated")}
                disabled={!canWrite}
                title={writeReason ?? undefined}
                onClick={() =>
                  save.mutate(
                    { viewId: active.id, body: bodyFor(active.name, rolling) },
                    {
                      onSuccess: () => {
                        asPicked.current = { id: active.id, filters: now };
                        setMoving(null);
                      },
                    },
                  )
                }
              >
                <span className="max-w-48 truncate">{say("Update “{name}”", { name: active.name })}</span>
              </ActionButton>
            ) : null}
            <button
              type="button"
              disabled={!canWrite}
              title={writeReason ?? undefined}
              onClick={() => setAsking(true)}
              className={`${TEXT_ACTION} shrink-0`}
            >
              <Trash2 aria-hidden className="h-3.5 w-3.5" />
              {say("Delete view")}
            </button>
          </>
        )}
      </div>

      {(naming || active) && rollingBox}

      {changed ? (
        <p className="text-meta text-ink-muted">{say("Changed since you saved it.")}</p>
      ) : description ? (
        <p className="text-meta text-ink-muted">{say("Shows {description}.", { description })}</p>
      ) : null}

      {/* Errors from the mutations, in the server's own words. A refused name clash has a
          remediation the client can act on. */}
      {save.error != null && <ProblemNotice error={save.error} />}

      {warning && <p className="text-meta text-warn">{warning}</p>}

      {asking && active ? (
        <ConfirmDialog
          title={say("Delete the view “{name}”?", { name: active.name })}
          confirmLabel={say("Delete view")}
          pendingLabel={say("Deleting…")}
          successLabel={say("Deleted")}
          status={deleting.status}
          error={remove.error}
          onCancel={() => setAsking(false)}
          onConfirm={() =>
            remove.mutate(active.id, {
              onSuccess: () => {
                setAsking(false);
                onApply(undefined);
              },
            })
          }
        >
          {say("Only this set of filters goes. Everything in the list stays.")}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
