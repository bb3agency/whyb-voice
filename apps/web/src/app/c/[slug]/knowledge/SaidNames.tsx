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
import { FIELD, FIELD_LABEL, ProblemNotice } from "@/components/ui";
import { useSaveSaidNames, type CompanyTraining, type SaidName } from "@/lib/api/companyTraining";
import { useClientRealm } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection } from "../campaigns/FoldSection";

export const NAMES_HINT = "Names agents get wrong, and how to say them.";
export const NAMES_HALF = "Fill in both, or remove this name.";
export const NAMES_TWICE = "This name is there twice.";

const filled = (row: SaidName) => row.word.trim() !== "" && row.say_as.trim() !== "";
const empty = (row: SaidName) => row.word.trim() === "" && row.say_as.trim() === "";

const nameKey = (row: SaidName) => row.word.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** `QUIET_ICON_BUTTON`'s look over `ActionButton variant="text"`, whose own size and brand colours
 * this has to beat, hence `!`. */
const QUIET_BIN =
  "mx-0! size-8 shrink-0 p-0! [&:not(:disabled)]:text-ink-muted! [&:not(:disabled)]:hover:bg-ink/[0.05]! [&:not(:disabled)]:hover:text-ink! touch:size-11";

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
    <FoldSection
      id="said-names"
      title="How to say names"
      tone="script"
      icon={AudioLines}
      hint={NAMES_HINT}
      info="Write it the way it sounds, in any letters. A name taught in an agent's own script wins for that agent."
      done={data.said_names.length > 0 && !dirty}
      value={
        <RowValue chip={dirty ? "Not saved" : null}>
          {data.said_names.map((row) => row.word).join(", ") || "None yet"}
        </RowValue>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <ul className="space-y-3">
          {rows.map((row, at) => {
            const problem = shown[at];
            const field = (name: string) => `said-name-${at}-${name}`;
            const control = {
              className: FIELD,
              disabled: !canWrite,
              readOnly: save.isPending,
              title: refusal,
              "aria-invalid": problem ? true : undefined,
              "aria-describedby": problem ? field("err") : undefined,
            } as const;
            return (
              <li key={at}>
                {/* On a phone the bin stands on the Name line and "Say it as" takes the next one. */}
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <label className="block min-w-0" htmlFor={field("word")}>
                    <span className={FIELD_LABEL}>Name</span>
                    <input
                      {...control}
                      id={field("word")}
                      maxLength={60}
                      value={row.word}
                      onChange={(e) => edit(at, { word: e.target.value })}
                    />
                  </label>
                  <label className="block min-w-0 max-sm:col-span-2 max-sm:row-start-2" htmlFor={field("say")}>
                    <span className={FIELD_LABEL}>Say it as</span>
                    <input
                      {...control}
                      id={field("say")}
                      maxLength={80}
                      value={row.say_as}
                      onChange={(e) => edit(at, { say_as: e.target.value })}
                    />
                  </label>
                  <ActionButton
                    variant="text"
                    className={`${QUIET_BIN} mb-1 max-sm:col-start-2 max-sm:row-start-1 touch:mb-0`}
                    disabled={!canWrite || save.isPending}
                    title={refusal}
                    aria-label={`Remove ${row.word.trim() || `name ${at + 1}`}`}
                    onClick={() => setDraft(rows.filter((_, i) => i !== at))}
                  >
                    <Trash2 aria-hidden className="h-3.5 w-3.5" />
                  </ActionButton>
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
        {rows.length < data.said_names_max ? (
          <ActionButton
            variant="text"
            className={rows.length > 0 ? "mt-3" : undefined}
            disabled={!canWrite || save.isPending}
            title={refusal}
            onClick={() => setDraft([...rows, { word: "", say_as: "" }])}
          >
            <Plus aria-hidden className="h-3.5 w-3.5" />
            Add a name
          </ActionButton>
        ) : null}
        {save.error != null ? (
          <div className="mt-3 space-y-3">
            <ProblemNotice what="Could not save the names." error={save.error} />
            {isChangedElsewhere(save.error) && <LoadTheLatest onLoad={loadLatest} />}
          </div>
        ) : null}
        {draft !== null ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <ActionButton
              type="submit"
              variant="primary-sm"
              status={save.isPending ? "pending" : "idle"}
              pendingLabel="Saving…"
              disabled={!canWrite || !dirty}
              title={refusal}
            >
              Save for every agent
            </ActionButton>
            <ActionButton variant="secondary-sm" disabled={save.isPending} onClick={cancel}>
              Cancel
            </ActionButton>
          </div>
        ) : null}
      </form>
    </FoldSection>
  );
}
