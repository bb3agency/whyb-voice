"use client";

import { useState, type Ref } from "react";
import { Snail } from "lucide-react";

import { useLanded } from "@/app/admin/useLanded";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SavedTick } from "@/components/console/savedTick";
import { FIELD, FIELD_HINT, FIELD_LABEL, NoticeBox } from "@/components/ui";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { useFormValidation } from "@/components/formValidation";
import {
  useSetPlatformState,
  type LoadShedMode,
  type PlatformState,
} from "@/lib/api/admin";
import { hasKey, lookup } from "@/lib/lookup";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormFoot } from "./FormFoot";
import { Consequence, LockedReason, loadShedModeCopy } from "./opsLanguage";
import type { OpsAccess } from "./opsAccess";
import { ToolFold, Wrong } from "./ToolFold";
import { useInlineForm } from "./useInlineForm";

/** Two sentences per mode: what it is doing now, and what choosing it would do. */
interface LoadShedNote {
  /** Printed for the mode the platform IS in. Present tense, a statement of fact. */
  now: string;
  /** Printed above the button for the mode being CHOSEN, before the click. */
  blast: string;
}

/**
 * What each load-shed mode actually sheds, in one place — and the copy was rewritten
 * against `core/loadshed.py` rather than carried over, because the old wording was wrong
 * in the direction that matters when someone is choosing a mode mid-incident.
 *
 * `is_shed()` is four lines: never shed the always-allowed prefixes; shed EVERYTHING in
 * `maintenance`; otherwise shed non-GET in `reduced`, `emergency` and `maintenance`. So
 * `emergency` does NOT stop reads (the old copy said "Reads only"), `reduced` does not
 * shed only "expensive" writes (it sheds all of them), and — the fact an operator most
 * needs before picking one — **`reduced` and `emergency` shed exactly the same set
 * today.** Saying that out loud is the point: an operator who picks `emergency` believing
 * it does more has spent the escalation and bought nothing.
 *
 * `lookup()` rather than `LOAD_SHED[mode]` at the READ site: `load_shed_mode` is a bare
 * `string` on the wire, so a mode named after an `Object.prototype` member would resolve
 * to the `Object` FUNCTION and render as `function Object() { [native code] }` under a
 * heading an operator is reading mid-incident. Missing fails VISIBLE — the mode is still
 * printed, because a mode this build has no copy for is exactly the one worth reading.
 *
 * `Record<LoadShedMode, …>` over the GENERATED union (not `Record<string, …>`) so that a
 * fifth mode added server-side fails `tsc` here instead of arriving as a mode the console
 * can display but never offer.
 */
const LOAD_SHED: Record<LoadShedMode, LoadShedNote> = {
  normal: {
    now: "Everything is working normally.",
    blast:
      "Clients can make changes again. Self sign-up reopens.",
  },
  reduced: {
    now: "Clients can view, but not change, anything.",
    blast:
      "Clients can view but not change anything. Self sign-up closes.",
  },
  emergency: {
    now: "Clients can view, but not change, anything.",
    blast:
      "Same pause as Reduced, with a louder label. It stops nothing more.",
  },
  maintenance: {
    now: "Planned downtime. Only calls, sign-in and this console work.",
    blast:
      "Client screens go dark and show “temporarily unavailable”. Live calls and this console keep working.",
  },
};

/** Offered in this order on purpose: least to most shed. */
const LOAD_SHED_MODES = Object.keys(LOAD_SHED) as LoadShedMode[];

/**
 * The load-shed mode — the second switch on the global row, and until now the one this
 * console could READ and not move.
 *
 * That gap is why `runbooks/calls-stopped.md` §2 sent an operator to a hand-written curl
 * with a step-up header in it, mid-incident, against production. Everything that makes the
 * halt switch safe applies here unchanged and for the same reasons, so none of it is
 * re-argued below — but two properties are this control's own:
 *
 * 1. **The form opens on NO CHANGE.** `target` is seeded from the mode the platform is
 *    actually in, so the button is dead until the operator has chosen a different one.
 *    A screen that preselected `normal` would make "click the obvious button" a release
 *    of a shed somebody imposed twenty minutes ago for a reason nobody has read yet.
 * 2. **The confirmation carries the TARGET MODE**, in the typed word and in the header
 *    (`set_load_shed:<mode>`, `platformConfirmation`). The API binds it that way because
 *    consent to `reduced` is not consent to `maintenance`; the typed word says the same
 *    thing to the human, so the two cannot drift apart in an operator's habits.
 *
 * The mode the platform is IN is printed from the server's string even when this build
 * has no copy for it — see `LOAD_SHED` on why that fails visible rather than silent.
 */
export function LoadShedPanel({
  state,
  known,
  access,
}: {
  state: PlatformState;
  /** False while a later read has failed: `state` is then from before, and is not said. */
  known: boolean;
  access: OpsAccess;
}) {
  const form = useInlineForm();
  const current = state.load_shed_mode;
  const note = lookup(LOAD_SHED, current);

  return (
    <ToolFold
      id="slowdown"
      title="Slowdown"
      tone="task"
      icon={Snail}
      value={!known ? "Not known" : current === "normal" ? "Off" : <Wrong>{loadShedModeCopy(current).label}</Wrong>}
      chip={!known || !note ? "Look" : current === "normal" ? null : "On"}
      done={known && current === "normal"}
      alarm={known && current !== "normal"}
      info={
        <p>
          Never shed, in any mode: health checks, engine webhooks (a dropped callback is a
          call whose lead never appears), and this operations console, so an operator cannot
          lock themselves out.
        </p>
      }
    >
      <div className="space-y-4">
        {known && (
          <NoticeBox tone={current === "normal" ? "ok" : "warn"} title={loadShedModeCopy(current).label}>
            <p className="mt-1">
              {note?.now ?? "This console has no description for that mode. Treat it as unknown."}
            </p>
            {current !== "normal" && (
              <p className="mt-1">
                <span className="font-semibold text-ink">Reason on the record:</span>{" "}
                {state.load_shed_reason ?? "none was recorded with this change."}
              </p>
            )}
          </NoticeBox>
        )}

        {form.open ? (
          <SlowdownForm current={current} form={form.form} onCancel={form.cancel} onSaved={form.saved} />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton
              ref={form.opener}
              variant="secondary"
              title={access.reason ?? undefined}
              disabled={!access.allowed}
              onClick={form.show}
            >
              Change the mode
            </ActionButton>
            <SavedTick at={form.savedAt} label="Switched" />
          </div>
        )}
        {!access.allowed && <LockedReason reason={access.reason} />}
      </div>
    </ToolFold>
  );
}

function SlowdownForm({
  current,
  form,
  onCancel,
  onSaved,
}: {
  current: string;
  form: Ref<HTMLFormElement>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const setState = useSetPlatformState();
  const feedback = useActionFeedback(setState, { errorDisplay: "inline" });
  // The mode this form was opened in: the one behind it changes the moment the server says yes.
  const [from] = useState(current);
  // A mode this build cannot name seeds `normal`: it is the only direction that is
  // meaningful to offer out of a state this console cannot describe, and it is still a
  // deliberate choice the operator has to type a word for.
  const [target, setTarget] = useState<LoadShedMode>(hasKey(LOAD_SHED, from) ? from : "normal");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const confirmWord = target.toUpperCase();
  // The server would accept a request that re-asserts the current mode and would write an
  // audit row for it: a recorded platform change nobody made. `platform_confirmation`
  // refuses the empty transition for that exact reason; this is the same objection one
  // step earlier, where the operator can still see it.
  const unchanged = target === from;
  useLanded(setState.error, current === setState.variables?.loadShedMode, onSaved);
  const valid = useFormValidation();
  useUnsavedGuard(!unchanged || reason.trim() !== "");
  const action = unchanged ? "Switch the mode" : `Switch to ${loadShedModeCopy(target).name}`;
  return (
    <form
      ref={form}
      className="space-y-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (setState.isPending) return;
        setState.mutate({ loadShedMode: target, reason: reason.trim() }, { onSuccess: onSaved });
      })}
    >
      <label className="block">
        <span className={FIELD_LABEL}>Change the mode to</span>
        <select
          value={target}
          onChange={(e) => {
            setTarget(e.target.value as LoadShedMode);
            // The confirmation word IS the target mode, so a word typed for a
            // different target must not survive the change and submit silently.
            setConfirm("");
          }}
          className={FIELD}
        >
          {LOAD_SHED_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {mode === from ? `${loadShedModeCopy(mode).name} (now)` : loadShedModeCopy(mode).label}
            </option>
          ))}
        </select>
      </label>

      {!unchanged && (
        <Consequence title={`${loadShedModeCopy(target).name} applies to every client at once`}>
          <p className="text-ink-muted">{LOAD_SHED[target].blast}</p>
          <p className="text-meta text-ink-muted">Running campaigns and incoming calls are not affected.</p>
        </Consequence>
      )}

      <label className="block">
        <span className={FIELD_LABEL}>Why</span>
        <input
          {...valid.field("reason", "Say why you are making this change.")}
          required
          minLength={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={target === "normal" ? "The load has passed" : "Database under heavy load"}
          className={FIELD}
        />
        {valid.error("reason")}
        <span className={FIELD_HINT}>Shown here, so others can tell whether it still holds.</span>
      </label>
      {!unchanged && (
        <TypedConfirmation match="exact" phrase={confirmWord} value={confirm} onChange={setConfirm} />
      )}
      <FormFoot
        problem={setState.error ? <WriteFailure error={setState.error} actionLabel={action} /> : null}
        note={
          unchanged ? "Choose another mode." : confirm === confirmWord ? null : `Type ${confirmWord} to go on.`
        }
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          disabled={unchanged || confirm !== confirmWord}
          variant={target === "normal" ? "primary" : "danger"}
          status={feedback.status}
          pendingLabel="Sending…"
          successLabel="Switched"
        >
          {action}
        </ActionButton>
      </FormFoot>
    </form>
  );
}
