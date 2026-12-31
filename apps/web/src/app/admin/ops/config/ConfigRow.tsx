"use client";

import { useEffect, useId, useRef, useState, type Ref } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Lock } from "lucide-react";

import { MonoValue } from "@/app/admin/ops/opsLanguage";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ExpandableText } from "@/components/arc/expandable-text";
import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Drawer } from "@/components/console/drawer";
import { SavedTick } from "@/components/console/savedTick";
import { TEXT_ACTION } from "@/components/console/section";
import { CopyButton } from "@/components/interior/copy-button";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import { NoticeBox, QUIET_ICON_BUTTON } from "@/components/ui";
import {
  OPS_CONFIG_QUERY_KEY,
  useRevertConfig,
  type ConfigField,
  type ConfigValue,
  type ConfigWrite,
} from "@/lib/api/opsConfig";

import { AppliesLine } from "./AppliesLine";
import { ConfigForm } from "./ConfigForm";
import { appliesCopy, confirmPhrase, engineOnlyLabel, lockedReason, settingState } from "./configControl";
import { canReset, etagOf, resetLabel, storedIsIgnored } from "./configField";
import { settingAnchor } from "./configSections";
import { useDisplayValue } from "./useDisplayValue";

type Access = { allowed: boolean; reason: string | null };

/**
 * One setting as one row: the name, the value in force and its actions on one line, the
 * description under them, and a small arrow at the row's end that opens Details in place. Where
 * the value came from is said on the row only when it is not simply the default; when a change
 * takes effect is a fixed property of the setting, so it lives in Details and in the change
 * drawer (on the row it read as a pending task that never cleared).
 *
 * Details holds the key, the environment variable, the reason given and the timing: an engineer
 * reads them, the operator decides on the row. The form is in a drawer and closed until asked
 * for, because sixty open inputs is a screen where a stray keystroke edits the platform.
 *
 * A setting the current engine does not read is drawn quieter, naming the engine it is for. It
 * stays editable: an operator prepares an engine switch here.
 */
export function ConfigRow({
  field,
  access,
  suggested,
}: {
  field: ConfigField;
  access: Access;
  /** What this setting should hold for the choice being set up: the form opens with it filled in. */
  suggested?: ConfigValue;
}) {
  const recessive = !field.used_by_current_engine;
  const [open, setOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [detailed, setDetailed] = useState(false);
  const [receipt, setReceipt] = useState<{ write: ConfigWrite; at: number } | null>(null);
  const detailsId = useId();
  const tag = etagOf(field);
  const shown = useDisplayValue(field);
  const notSet = shown(field.value) === "Not set";
  // Closing the drawer hands focus back to Change; dismissing a notice has no trap to do it.
  const change = useRef<HTMLButtonElement>(null);
  const write = open ? undefined : receipt?.write;
  const settling = useSettling(write, field);
  // A save the read behind the row has not caught up with is still the value that was stored.
  const value = write && settling === "waiting" ? write.field.value : field.value;
  const written = (saved: ConfigWrite) => {
    setReceipt({ write: saved, at: Date.now() });
    setOpen(false);
    setResetting(false);
  };

  return (
    // The id is what a `?setting=` deep link scrolls to and outlines (`settingAnchor`).
    <div id={settingAnchor(field.key)} className="@container scroll-mt-4 py-3.5 data-[search-hit]:rounded-md">
      {/* Measured on the row, not the window: beside the section menu a wide window leaves a
          narrow row, and one line there prints the value over the name. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 @lg:grid-cols-[minmax(0,1fr)_fit-content(60%)_auto] @lg:gap-x-4">
        <p
          className={`col-start-1 row-start-1 min-w-0 text-body font-semibold [overflow-wrap:anywhere] ${recessive ? "text-ink-muted" : "text-ink"}`}
        >
          {field.label}{" "}
          {/* After the name, where it takes no room from the value and its actions. */}
          <span className="*:align-middle">
            <SavedTick at={write && write.recorded !== false ? (receipt?.at ?? 0) : 0} />
          </span>
        </p>
        <div className="col-span-full row-start-2 flex min-w-0 items-baseline justify-between gap-x-4 @lg:col-span-1 @lg:col-start-2 @lg:row-start-1 @lg:justify-end">
          <div className="min-w-0">
            {/* The wrapper is a `div`: the text it clamps is one. */}
            <ExpandableText
              lines={3}
              moreLabel="Show all"
              textClassName={`text-body tabular-nums [overflow-wrap:anywhere] @lg:text-right ${notSet || recessive ? "text-ink-muted" : "text-ink"}`}
              className="@lg:text-right"
            >
              {shown(value)}
            </ExpandableText>
          </div>
          <RowAction
            field={field}
            tag={tag}
            access={access}
            changeRef={change}
            onOpen={() => {
              // A receipt for the last write above the next form is how two changes
              // become one remembered change, so opening the form retires it.
              setReceipt(null);
              setOpen(true);
            }}
            onReset={() => {
              setReceipt(null);
              setResetting(true);
            }}
          />
        </div>
        <button
          type="button"
          aria-expanded={detailed}
          aria-controls={detailsId}
          aria-label={`Details: ${field.label}`}
          onClick={() => setDetailed((was) => !was)}
          className={`${QUIET_ICON_BUTTON} col-start-2 row-start-1 -my-1.5 -mr-2 self-start @lg:col-start-3 touch:-my-3 touch:-mr-3.5`}
        >
          <ChevronDown
            aria-hidden
            className={`h-4 w-4 transition-transform duration-(--duration-fast) motion-reduce:transition-none ${detailed ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      <p className="mt-0.5 max-w-prose text-meta text-ink-muted">{field.description}</p>
      <MetaLine field={field} recessive={recessive} />
      {field.editable && tag === null && (
        <p className="mt-1 max-w-prose text-meta text-ink-muted">
          Can&apos;t edit: this screen and the platform are on different versions. Reload once
          both are updated.
        </p>
      )}
      <div id={detailsId} hidden={!detailed} className="mt-2">
        <TechnicalDetails field={field} recessive={recessive} />
      </div>

      {storedIsIgnored(field) && (
        <p className="mt-1 max-w-prose text-meta text-warn">
          The saved choice no longer works, so the default is used. Change it, or reset it.
        </p>
      )}

      {suggested !== undefined && suggested !== field.value && (
        <p className="mt-1 max-w-prose text-meta text-warn [overflow-wrap:anywhere]">
          This choice needs {shown(suggested)}. Change has it filled in.
        </p>
      )}

      {write && (
        <WriteReceipt
          write={write}
          field={field}
          late={settling === "late"}
          onDismiss={() => {
            setReceipt(null);
            change.current?.focus();
          }}
        />
      )}

      {resetting && tag !== null && (
        <ResetDialog field={field} basis={tag} onClose={() => setResetting(false)} onWritten={written} />
      )}

      {/* Re-read on EVERY render: a refetch that turns the key env-pinned takes the form
          away, because the write it would send is one the API now refuses. */}
      <Drawer
        open={open && field.editable && tag !== null}
        onClose={() => setOpen(false)}
        title={field.label}
        description={field.description}
        width="md"
      >
        {tag !== null && (
          <ConfigForm
            field={field}
            basis={tag}
            start={suggested}
            onDone={() => setOpen(false)}
            onWritten={written}
          />
        )}
      </Drawer>
    </div>
  );
}

/**
 * Who last changed it, what locks it, or which engine it is for, as one line of plain text.
 * Nothing for a setting on its default: that is most of them, and Details says it.
 */
function MetaLine({ field, recessive }: { field: ConfigField; recessive: boolean }) {
  const only = recessive ? engineOnlyLabel(field.engine_scope) : null;
  const locked = !field.editable;
  const state = field.source === "default" && !locked ? null : settingState(field).label;
  if (only === null && state === null) return null;
  return (
    <p className="mt-0.5 max-w-prose text-meta text-ink-muted [overflow-wrap:anywhere]">
      {/* In the line of text, so it moves the words along and never up or down. */}
      {locked && <Lock aria-hidden className="mr-1 inline-block h-3 w-3 align-[-0.125em]" />}
      {[only, locked ? lockedReason(field) : state].filter(Boolean).join(" · ")}
    </p>
  );
}

function RowAction({
  field,
  tag,
  access,
  changeRef,
  onOpen,
  onReset,
}: {
  field: ConfigField;
  tag: string | null;
  access: Access;
  changeRef: Ref<HTMLButtonElement>;
  onOpen: () => void;
  onReset: () => void;
}) {
  if (!field.editable || tag === null) return null;
  // The engine in use is changed on its own screen, which checks the new one and moves every
  // agent; the server refuses it here.
  if (field.key === "engine") {
    return (
      <Link href="/admin/ops/engine" className={`${TEXT_ACTION} -my-[5px] shrink-0 touch:-my-[11px]`}>
        Switch engine
      </Link>
    );
  }
  return (
    // As tall as the value beside them: the hit areas overlap the lines around instead of taking room.
    <div className="-my-[5px] flex shrink-0 items-baseline gap-4 touch:-my-[11px]">
      {canReset(field) && (
        <button
          type="button"
          onClick={onReset}
          disabled={!access.allowed}
          title={access.reason ?? undefined}
          aria-label={`${resetLabel(field)}: ${field.label}`}
          className={`${TEXT_ACTION} text-ink-muted! hover:text-ink!`}
        >
          {/* "Reset" alone in a narrow row, where the whole words push the value onto two lines. */}
          <span className="@lg:hidden">{resetLabel(field).split(" ")[0]}</span>
          <span className="hidden @lg:inline">{resetLabel(field)}</span>
        </button>
      )}
      <button
        ref={changeRef}
        type="button"
        onClick={onOpen}
        disabled={!access.allowed}
        title={access.reason ?? undefined}
        aria-label={`Change ${field.label}`}
        className={TEXT_ACTION}
      >
        Change
      </button>
    </div>
  );
}

/**
 * Removing the stored value so the default applies again. Conditional on the version tag
 * the row was read at, like every write here, and a high-risk setting asks for the value
 * it returns to, as the form does.
 */
function ResetDialog({
  field,
  basis,
  onClose,
  onWritten,
}: {
  field: ConfigField;
  basis: string;
  onClose: () => void;
  onWritten: (write: ConfigWrite) => void;
}) {
  const revert = useRevertConfig();
  const revertFeedback = useActionFeedback(revert, { errorDisplay: "inline" });
  const [confirm, setConfirm] = useState("");
  const high = field.control.risk === "high";
  const phrase = confirmPhrase(field, field.default);
  const ready = !high || confirmationMatches(confirm, phrase);
  const applies = appliesCopy(field);
  const label = resetLabel(field);
  const shown = useDisplayValue(field);

  return (
    <ConfirmDialog
      title={field.default === null ? `Clear ${field.label}?` : `Reset ${field.label} to its default?`}
      confirmLabel={label}
      tone={high ? "danger" : "primary"}
      pendingLabel="Saving…"
      status={revertFeedback.status}
      successLabel="Reset"
      confirmDisabled={!ready}
      error={null}
      onCancel={onClose}
      onConfirm={() => {
        if (!ready || revert.isPending) return;
        revert.mutate({ key: field.key, ifMatch: basis }, { onSuccess: onWritten });
      }}
    >
      <p className="text-ink [overflow-wrap:anywhere]">
        {storedIsIgnored(field) ? (
          <>
            The saved choice is taken away. <span className="font-semibold">{shown(field.default)}</span>{" "}
            stays in use.
          </>
        ) : (
          <>
            It goes from {shown(field.value)} to{" "}
            <span className="font-semibold">{shown(field.default)}</span>.
          </>
        )}
        {applies.applies !== "live" && <> {applies.sentence}</>}
      </p>
      {high && field.control.risk_reason && <p>{field.control.risk_reason}</p>}
      {revert.error && <WriteFailure error={revert.error} actionLabel={label} />}
      {high && (
        <TypedConfirmation
          id={`reset-config-${field.key}`}
          phrase={phrase}
          value={confirm}
          onChange={setConfirm}
        />
      )}
    </ConfirmDialog>
  );
}


/** A value in the form the store holds it: `0.3` for 30%, `bolna` for Bolna. */
function storedForm(value: ConfigValue): string {
  return typeof value === "string" ? value : String(value);
}

/**
 * What an engineer needs and the operator does not decide on: the key and the variable
 * (each copyable), the stored form when it reads differently from the row, the default
 * when the row is not on it, and the timing explanation in full, once.
 */
function TechnicalDetails({ field, recessive }: { field: ConfigField; recessive: boolean }) {
  const shown = useDisplayValue(field);
  const stored = field.value === null ? null : storedForm(field.value);
  const showStored = stored !== null && stored !== shown(field.value);
  const offDefault = field.source !== "default" || !field.has_default;
  const risky = field.control.risk === "high" && field.control.risk_reason;
  return (
    <div className="space-y-1 text-meta text-ink-muted">
      {field.details && <p className="max-w-prose break-words">{field.details}</p>}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
        <CodeWithCopy term="Setting key" value={field.key} />
        <CodeWithCopy term="Environment variable" value={field.env_var} />
      </p>
      {showStored && (
        <p className="[overflow-wrap:anywhere]">
          Stored as <MonoValue className="text-ink">{stored}</MonoValue>
        </p>
      )}
      {offDefault && (
        <p>
          {field.has_default
            ? <>Default: {shown(field.default)}</>
            : "No default: it must be set on the server."}
        </p>
      )}
      {!offDefault && <p>On its default.</p>}
      {field.source === "db" && field.note && (
        <p className="max-w-prose break-words">Reason given: &ldquo;{field.note}&rdquo;</p>
      )}
      {field.editable && <AppliesLine field={field} full />}
      {field.engine_scope && !recessive && <p>{field.engine_scope}</p>}
      {risky && (
        <p className="max-w-prose">
          <span className="font-semibold text-ink">Needs care: </span>
          {field.control.risk_reason}
        </p>
      )}
    </div>
  );
}

function CodeWithCopy({ term, value }: { term: string; value: string }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-0.5">
      <span className="sr-only">{term}: </span>
      <MonoValue className="min-w-0 text-ink [overflow-wrap:anywhere]">{value}</MonoValue>
      <CopyButton value={value} label={`Copy the ${term.toLowerCase()} ${value}`} />
    </span>
  );
}

/** Longer than a saved setting takes to reach every process. */
const LATE_AFTER_MS = 12_000;

/**
 * Where a save stands on this screen. The write answers before it commits and this process
 * refreshes its snapshot after, so the read that follows a save can still show the old value, and
 * the list itself polls once a minute. It is read again every two seconds until the new value is
 * in force, for at most half a minute; a wait longer than every save has is `late`.
 */
export function useSettling(write: ConfigWrite | undefined, field: ConfigField): "settled" | "waiting" | "late" {
  const client = useQueryClient();
  const waiting =
    write !== undefined &&
    write.recorded !== false &&
    JSON.stringify(field.value) !== JSON.stringify(write.field.value);
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!waiting) return;
    const slow = window.setTimeout(() => setLate(true), LATE_AFTER_MS);
    const every = window.setInterval(() => void client.invalidateQueries({ queryKey: OPS_CONFIG_QUERY_KEY }), 2000);
    const stop = window.setTimeout(() => window.clearInterval(every), 30_000);
    return () => {
      window.clearInterval(every);
      window.clearTimeout(stop);
      window.clearTimeout(slow);
    };
  }, [waiting, client]);
  return waiting ? (late ? "late" : "waiting") : "settled";
}

/**
 * What a save still needs, or why nothing was saved. The row above shows the new value with a
 * short "Saved", and for most settings that is all there is to say, so this draws nothing.
 * Every value is the server's own (`ConfigWriteOut`), never the draft.
 */
export function WriteReceipt({
  write,
  field,
  late,
  onDismiss,
}: {
  write: ConfigWrite;
  field: ConfigField;
  late: boolean;
  onDismiss: () => void;
}) {
  const applies = appliesCopy(write.field);
  const shown = useDisplayValue(field);
  // `recorded === false`: the submitted value was ALREADY stored, so nothing moved and no
  // audit entry exists.
  const already = write.recorded === false;
  const owed = applies.tone !== "ok";
  if (!already && !late && !owed) return null;
  return (
    <NoticeBox
      // Polite: the write already succeeded, so it must not interrupt.
      role="status"
      className="mt-2"
      tone={already ? "neutral" : "warn"}
      title={
        already
          ? `No change: ${field.label} was already ${shown(write.field.value)}`
          : late
            ? "Saved, but this screen has not picked up the change yet"
            : `${field.label} is now ${shown(write.field.value)}. ${applies.label}`
      }
      action={
        <button type="button" onClick={onDismiss} className={TEXT_ACTION}>
          Dismiss
        </button>
      }
    >
      {already ? null : late ? (
        <p>
          It still shows {shown(field.value)}. Reload; if it stays, the settings store is not reachable.
        </p>
      ) : (
        <p>{applies.sentence}</p>
      )}
    </NoticeBox>
  );
}
