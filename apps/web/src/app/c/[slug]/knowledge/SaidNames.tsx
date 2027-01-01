"use client";

/**
 * How every agent says the business's names (D-1143): one list for the account, taught once. A
 * name an agent's own script teaches ("Names and how to say them") wins for that agent.
 *
 * The rows are the list itself, so there is no reading view beside them: what is typed is what is
 * said. Save and Cancel are there only while something differs from what is saved.
 */

import { AudioLines, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { InfoTip } from "@/components/console/infoTip";
import { TintCard } from "@/components/console/lightCards";
import { ProblemNotice } from "@/components/ui";
import { useSaveSaidNames, type CompanyTraining, type SaidName } from "@/lib/api/companyTraining";
import { useClientRealm } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

export const NAMES_HINT = "Write it the way it sounds, in any letters.";
export const NAMES_HALF = "Fill in both, or remove this name.";
export const NAMES_TWICE = "This name is there twice.";

const filled = (row: SaidName) => row.word.trim() !== "" && row.say_as.trim() !== "";
const empty = (row: SaidName) => row.word.trim() === "" && row.say_as.trim() === "";

const nameKey = (row: SaidName) => row.word.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** `QUIET_ICON_BUTTON`'s look over `ActionButton variant="text"`, whose own size and brand colours
 * this has to beat, hence `!`. */
const QUIET_BIN =
  "mx-0! -mr-1.5! size-8 shrink-0 p-0! [&:not(:disabled)]:text-ink-muted! [&:not(:disabled)]:hover:bg-ink/[0.05]! [&:not(:disabled)]:hover:text-ink! touch:size-11";

/** A box that reads as words until the pointer or the cursor is on it. */
const QUIET_BOX =
  "-mx-1.5 block w-[calc(100%+0.75rem)] min-w-0 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-body placeholder:text-ink-faint [&:not(:disabled)]:hover:border-line focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25 aria-[invalid=true]:border-danger touch:min-h-10";

/** What is wrong with each row, by its place; nothing for one that can be saved. */
export function nameProblems(rows: readonly SaidName[]): (string | undefined)[] {
  return rows.map((row, at) => {
    if (empty(row)) return undefined;
    if (!filled(row)) return NAMES_HALF;
    return rows.slice(0, at).some((other) => filled(other) && nameKey(other) === nameKey(row)) ? NAMES_TWICE : undefined;
  });
}

/**
 * What is typed here put onto a list that changed elsewhere since this edit began: a save replaces
 * the whole list, so a name added there goes behind the ones here, one removed there and not
 * touched here goes, and one corrected there and not here is said the new way.
 */
export function withOtherChanges(
  mine: readonly SaidName[],
  began: readonly SaidName[],
  now: readonly SaidName[],
): SaidName[] {
  const has = (rows: readonly SaidName[], row: SaidName) => rows.some((one) => nameKey(one) === nameKey(row));
  const untouched = (row: SaidName) => began.some((one) => one.word === row.word && one.say_as === row.say_as);
  const theirs = (row: SaidName) => (untouched(row) ? now.find((one) => nameKey(one) === nameKey(row)) : undefined);
  return [
    ...mine.filter((row) => has(now, row) || !untouched(row)).map((row) => theirs(row) ?? row),
    ...now.filter((row) => !has(began, row) && !has(mine, row)),
  ];
}

export function SaidNames({
  data,
  canWrite,
  refusal,
  reload,
}: {
  data: CompanyTraining;
  canWrite: boolean;
  refusal?: string;
  /** Read the training again now. Rejects when it cannot. */
  reload: () => Promise<CompanyTraining>;
}) {
  const { session } = useClientRealm();
  const save = useSaveSaidNames(session);
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Saved. Every agent says it this way now." });
  const [draft, setDraftOnly] = useState<SaidName[] | null>(null);
  // The list as it stood when this edit began.
  const [began, setBegan] = useState(data);
  const setDraft = (next: SaidName[] | null) => {
    if (draft === null) setBegan(data);
    setDraftOnly(next);
  };
  // A half-filled row is only called wrong once Save is pressed, not while it is being typed.
  const [checked, setChecked] = useState(false);
  const rows = draft ?? data.said_names;
  const kept = rows.filter((row) => !empty(row));
  const dirty = draft !== null && JSON.stringify(kept) !== JSON.stringify(data.said_names);
  useUnsavedGuard(dirty);
  const problems = nameProblems(rows);
  const shown = checked ? problems : problems.map((p) => (p === NAMES_TWICE ? p : undefined));

  const edit = (at: number, change: Partial<SaidName>) =>
    setDraft(rows.map((row, i) => (i === at ? { ...row, ...change } : row)));
  // The new one is where the cursor goes, as it stands at the end of the list.
  const add = () => {
    const at = rows.length;
    setDraft([...rows, { word: "", say_as: "" }]);
    window.requestAnimationFrame(() => document.getElementById(`said-name-${at}-word`)?.focus());
  };
  const cancel = () => {
    setDraft(null);
    setChecked(false);
    save.reset();
  };
  const submit = () => {
    setChecked(true);
    if (problems.some(Boolean)) return;
    save.mutate(
      {
        names: kept.map((row) => ({ word: row.word.trim(), say_as: row.say_as.trim() })),
        expected_digest: began.said_names_digest,
      },
      {
        // Not `cancel`: its `reset` would clear the save before it is announced.
        onSuccess: () => {
          setDraft(null);
          setChecked(false);
        },
      },
    );
  };

  const loadLatest = async () => {
    const latest = await reload();
    setDraftOnly(withOtherChanges(rows, began.said_names, latest.said_names));
    setBegan(latest);
    save.reset();
  };

  return (
    <div id="said-names" className="grid scroll-mt-24">
      <TintCard
        icon={AudioLines}
        place="sea"
        title="How to say names"
        end={
          <InfoTip label="how to say names" align="end">
            A name taught in the script of a line or campaign wins on its own calls.
          </InfoTip>
        }
      >
        <p className="mt-2 text-body text-ink-muted">{NAMES_HINT}</p>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((row, at) => {
              const problem = shown[at];
              const field = (name: string) => `said-name-${at}-${name}`;
              const control = {
                disabled: !canWrite,
                readOnly: save.isPending,
                title: refusal,
                "aria-invalid": problem ? true : undefined,
                "aria-describedby": problem ? field("err") : undefined,
              } as const;
              return (
                <li key={at} className="min-w-0 rounded-xl bg-surface px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    {/* Its name over how it sounds, each a box that reads as words until it is pressed. */}
                    <div className="min-w-0 flex-1">
                      <label className="sr-only" htmlFor={field("word")}>
                        Name
                      </label>
                      <input
                        {...control}
                        id={field("word")}
                        className={`${QUIET_BOX} font-semibold text-ink`}
                        placeholder="Name"
                        maxLength={60}
                        value={row.word}
                        onChange={(e) => edit(at, { word: e.target.value })}
                      />
                      <label className="sr-only" htmlFor={field("say")}>
                        Say it as
                      </label>
                      <input
                        {...control}
                        id={field("say")}
                        className={`${QUIET_BOX} text-ink-muted`}
                        placeholder="Say it as"
                        maxLength={80}
                        value={row.say_as}
                        onChange={(e) => edit(at, { say_as: e.target.value })}
                      />
                    </div>
                    {canWrite ? (
                      <ActionButton
                        variant="text"
                        className={QUIET_BIN}
                        disabled={save.isPending}
                        aria-label={`Remove ${row.word.trim() || `name ${at + 1}`}`}
                        onClick={() => setDraft(rows.filter((_, i) => i !== at))}
                      >
                        <Trash2 aria-hidden className="h-4 w-4" />
                      </ActionButton>
                    ) : null}
                  </div>
                  {problem ? (
                    <p id={field("err")} role="alert" className="mt-1 text-meta text-danger">
                      {problem}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {save.error != null ? (
            <div className="mt-3 space-y-3">
              <ProblemNotice what="Could not save the names." error={save.error} />
              {isChangedElsewhere(save.error) && <LoadTheLatest onLoad={loadLatest} />}
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-2 empty:hidden">
            {canWrite && rows.length < data.said_names_max ? (
              <ActionButton variant="secondary" disabled={save.isPending} onClick={add}>
                <Plus aria-hidden className="h-4 w-4" />
                Add a name
              </ActionButton>
            ) : null}
            {draft !== null ? (
              <>
                <ActionButton type="submit" status={save.isPending ? "pending" : "idle"} pendingLabel="Saving…" disabled={!canWrite || !dirty} title={refusal}>
                  Save for every agent
                </ActionButton>
                <ActionButton variant="secondary" disabled={save.isPending} onClick={cancel}>
                  Cancel
                </ActionButton>
              </>
            ) : null}
          </div>
        </form>
      </TintCard>
    </div>
  );
}
