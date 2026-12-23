"use client";

/**
 * WHICH SPREADSHEET, AND WHICH TAB: a new one made in the owner's own Google Drive, or one
 * they already have.
 *
 * The new file is made when the form is saved, not when this is filled in, so a form closed
 * half way leaves nothing behind in somebody's Drive (`useSheetFile`). The tab is chosen from
 * the file's own tabs: a typed name that did not match failed on every row, after the call.
 */

import { useEffect, useId } from "react";
import { ExternalLink } from "lucide-react";

import { AccountRow } from "@/app/c/[slug]/agents/actions/AccountRow";
import { useActionFeedback } from "@/components/arc/feedback";
import { ChoiceCards } from "@/components/console/choiceCards";
import { SettingRows } from "@/components/console/settingRow";
import { TEXT_ACTION } from "@/components/console/section";
import type { FormValidation } from "@/components/formValidation";
import { SheetChooser } from "@/components/sheetChooser";
import { FIELD, FIELD_HINT, FIELD_LABEL, Skeleton } from "@/components/ui";
import { useCreateSpreadsheet, useSheetTabs } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";

export interface SheetDraft {
  credentialId: string;
  mode: "new" | "existing";
  /** The new file's name. */
  title: string;
  /** Empty until a file is chosen or made. */
  spreadsheetId: string;
  /** The file's name, shown back to the owner. */
  name: string;
  worksheet: string;
}

/** The tab a new spreadsheet starts with. */
export const NEW_SHEET_TAB = "Calls";

export function newSheetDraft(title: string, mode: SheetDraft["mode"] = "new"): SheetDraft {
  return { credentialId: "", mode, title, spreadsheetId: "", name: "", worksheet: mode === "new" ? NEW_SHEET_TAB : "" };
}

export function sheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

/** Can this be saved? A new file needs its name; an existing one, itself and a tab. */
export function sheetReady(d: SheetDraft): boolean {
  if (!d.credentialId) return false;
  return d.mode === "new" && !d.spreadsheetId ? d.title.trim() !== "" : d.spreadsheetId !== "" && d.worksheet !== "";
}

/**
 * The file to save, making it first where it is new. Keep what this answers: a save that fails
 * after it must use the file already made, not make another.
 */
export function useSheetFile(session: Session): (d: SheetDraft) => Promise<SheetDraft> {
  const make = useCreateSpreadsheet(session);
  useActionFeedback(make, { errorDisplay: "inline" });
  return async (d) => {
    if (d.mode !== "new" || d.spreadsheetId) return d;
    const title = d.title.trim();
    const made = await make.mutateAsync({ credentialId: d.credentialId, title, worksheet: d.worksheet || NEW_SHEET_TAB });
    return { ...d, spreadsheetId: made.spreadsheet_id, name: title, worksheet: made.worksheet };
  };
}

export function SpreadsheetField({
  session,
  value,
  onChange,
  allowNew = false,
  onlyWhenChoice = false,
  valid,
}: {
  session: Session;
  value: SheetDraft;
  onChange: (next: SheetDraft) => void;
  /** Offer to make one. Not where the sheet is read from: a new one has nobody in it. */
  allowNew?: boolean;
  /** Show the Google account only when there is more than one to choose from. */
  onlyWhenChoice?: boolean;
  valid: FormValidation;
}) {
  const id = useId();
  const set = (change: Partial<SheetDraft>) => onChange({ ...value, ...change });
  const made = value.mode === "new" && value.spreadsheetId !== "";

  return (
    <div className="space-y-4">
      <SettingRows>
        <AccountRow
          label="Google account"
          kind="google_sheets"
          value={value.credentialId}
          onChange={(credentialId) =>
            // The file was opened to that account, so another account starts again.
            set(value.credentialId ? { credentialId, spreadsheetId: "", name: "" } : { credentialId })
          }
          session={session}
          onlyWhenChoice={onlyWhenChoice}
        />
      </SettingRows>
      {allowNew && !made ? (
        <ChoiceCards
          legend="Spreadsheet"
          legendClassName={FIELD_LABEL}
          name={`${id}-mode`}
          value={value.mode}
          onChange={(mode) =>
            set({ mode, spreadsheetId: "", name: "", worksheet: mode === "new" ? NEW_SHEET_TAB : "" })
          }
          columns="sm:grid-cols-2"
          options={[
            { value: "new", label: "Make a new one", hint: "In your own Google Drive." },
            { value: "existing", label: "Use one I have", hint: "Pick the file and the tab." },
          ]}
        />
      ) : null}
      {made ? (
        <p className="text-body text-ink">
          Made <SheetLink id={value.spreadsheetId} name={value.name} />
        </p>
      ) : value.mode === "new" ? (
        <div>
          <label className="block">
            <span className={FIELD_LABEL}>Name of the new spreadsheet</span>
            <input
              {...valid.field("sheet-title", "Give the spreadsheet a name.")}
              className={FIELD}
              value={value.title}
              maxLength={200}
              required
              onChange={(e) => set({ title: e.target.value })}
            />
          </label>
          {valid.error("sheet-title")}
        </div>
      ) : (
        <>
          <SheetChooser
            session={session}
            credentialId={value.credentialId}
            value={
              value.spreadsheetId
                ? { credentialId: value.credentialId, spreadsheetId: value.spreadsheetId, name: value.name || "Chosen spreadsheet" }
                : null
            }
            onChange={(chosen) =>
              set({ credentialId: chosen.credentialId, spreadsheetId: chosen.spreadsheetId, name: chosen.name, worksheet: "" })
            }
          />
          {value.spreadsheetId ? <TabField session={session} value={value} onPick={(worksheet) => set({ worksheet })} /> : null}
        </>
      )}
    </div>
  );
}

function TabField({
  session,
  value,
  onPick,
}: {
  session: Session;
  value: SheetDraft;
  onPick: (tab: string) => void;
}) {
  const tabs = useSheetTabs(session, value.credentialId, value.spreadsheetId);
  const first = tabs.data?.tabs[0];
  useEffect(() => {
    if (!value.worksheet && first) onPick(first);
    // `onPick` is a new function every render; the first tab is picked once per file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.worksheet, first]);

  if (tabs.isPending) return <Skeleton rows={1} label="Reading its tabs…" />;
  // Google could not be asked just now: the tab can still be named by hand.
  if (!tabs.data) {
    return (
      <div>
        <label className="block max-w-sm">
          <span className={FIELD_LABEL}>Tab</span>
          <input className={FIELD} value={value.worksheet} maxLength={100} onChange={(e) => onPick(e.target.value)} />
        </label>
        <p className={FIELD_HINT}>
          We could not read its tabs. Type the name as it is in the file, or{" "}
          <button type="button" className={TEXT_ACTION} onClick={() => void tabs.refetch()}>
            try again
          </button>
        </p>
      </div>
    );
  }
  const gone = value.worksheet !== "" && !tabs.data.tabs.includes(value.worksheet);
  return (
    <div>
      <label className="block max-w-sm">
        <span className={FIELD_LABEL}>Tab</span>
        <select className={FIELD} value={value.worksheet} onChange={(e) => onPick(e.target.value)}>
          {gone ? <option value={value.worksheet}>{value.worksheet}</option> : null}
          {tabs.data.tabs.map((tab) => (
            <option key={tab} value={tab}>
              {tab}
            </option>
          ))}
        </select>
      </label>
      {gone ? <p className="mt-1 text-meta text-warn">That tab is not in the file now. Choose another.</p> : null}
    </div>
  );
}

/** The file by name, opening in Google Sheets. */
export function SheetLink({ id, name }: { id: string; name: string }) {
  const words = name || "Google Sheet";
  // The last word and the sign wrap together; one too long for a phone's line may break.
  const cut = words.lastIndexOf(" ") + 1;
  return (
    <a
      // Words in a line of text and not a button's label, so a name wraps as text does.
      className="rounded-sm font-emphasis text-brand-strong outline-none [overflow-wrap:anywhere] hover:underline focus-visible:ring-2 focus-visible:ring-brand dark:text-brand-bright touch:-my-2.5 touch:inline-block touch:py-2.5"
      href={sheetUrl(id)}
      target="_blank"
      rel="noreferrer"
    >
      {words.slice(0, cut)}
      <span className={words.length - cut <= 18 ? "whitespace-nowrap" : ""}>
        {words.slice(cut)}
        <ExternalLink aria-hidden className="ml-1 inline h-3.5 w-3.5 align-[-0.125em]" />
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
