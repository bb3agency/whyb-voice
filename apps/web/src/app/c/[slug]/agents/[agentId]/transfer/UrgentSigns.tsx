"use client";

/** What is urgent for this business: written by the AI from what it does, and the owner's to change,
 *  so no example of it stands in this file. */

import { Check, Pencil, Sparkles, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Panel } from "@/components/console/panel";
import { FIELD, SECONDARY_BUTTON } from "@/components/ui";

import { CardHead } from "./parts";
import { isListed, withNext, type SignDraft, type TransferEdit } from "./transferDraft";

/** The save's own limits (`agents/handoff.MAX_URGENT_SIGNS`, `MAX_URGENT_SIGN_CHARS`). */
const MAX_SIGNS = 12;
const MAX_CHARS = 120;

const ROW_BUTTON =
  "press inline-flex size-8.5 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:text-ink-faint touch:size-11";

export function UrgentSigns({
  urgent,
  writing,
  canChange,
  onChange,
}: {
  urgent: TransferEdit["urgent"];
  /** The AI is writing the first list. */
  writing: boolean;
  canChange: boolean;
  onChange: (next: Partial<TransferEdit["urgent"]>) => void;
}) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const { signs, next } = urgent;
  const twice = next.trim() !== "" && isListed(signs, next);
  const add = () => {
    onChange({ signs: withNext(urgent), next: "" });
    box.current?.focus();
  };
  return (
    <Panel className="p-0!">
      <section aria-labelledby={id}>
        <div className="px-(--panel-x) py-4">
          <CardHead
            id={id}
            title="What counts as urgent"
            end={
              signs.some((sign) => sign.by === "ai") ? (
                <span data-place="evening" className="chip bg-(--place-tint) text-(--place)">
                  <Sparkles aria-hidden className="size-3.25" />
                  Written by AI
                </span>
              ) : null
            }
          />
        </div>
        <div role="status">
          {writing && signs.length === 0 ? (
            <p data-place="evening" className="mx-(--panel-x) mb-4 flex gap-2.5 rounded-xl bg-(--place-tint) px-3.5 py-3 text-body text-(--place)">
              <Sparkles aria-hidden className="mt-0.5 size-4.5 shrink-0" />
              <span>
                <span>AI is reading your business and writing this list.</span> <span>It takes a minute.</span>
              </span>
            </p>
          ) : signs.length === 0 ? (
            <p className="px-(--panel-x) pb-4 text-body text-ink-muted">
              <span>Nothing listed.</span> <span>Anybody clearly in danger is still connected.</span>
            </p>
          ) : null}
        </div>
        {signs.length > 0 ? (
          <ul aria-label="What counts as urgent">
            {signs.map((sign) => (
              <Sign
                key={sign.key}
                sign={sign}
                editing={editing === sign.key}
                canChange={canChange}
                onEdit={(open) => setEditing(open ? sign.key : null)}
                onChange={(text) => onChange({ signs: signs.map((one) => (one.key === sign.key ? { ...one, text, by: "owner" } : one)) })}
                onRemove={() => {
                  setEditing(null);
                  onChange({ signs: signs.filter((one) => one.key !== sign.key) });
                  box.current?.focus();
                }}
              />
            ))}
          </ul>
        ) : null}
        {canChange && signs.length < MAX_SIGNS && !(writing && signs.length === 0) ? (
          <div className="border-t border-line px-(--panel-x) py-3.5">
            <div className="flex gap-2.5">
              <input
                ref={box}
                className={`${FIELD} mt-0! min-h-11!`}
                aria-label="Add something else that is urgent"
                aria-describedby={twice ? `${id}-twice` : undefined}
                placeholder="Add something else"
                maxLength={MAX_CHARS}
                value={next}
                onChange={(event) => onChange({ next: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (next.trim() && !twice) add();
                }}
              />
              <button
                type="button"
                aria-label="Add to what counts as urgent"
                className={`${SECONDARY_BUTTON} min-h-11 shrink-0`}
                disabled={!next.trim() || twice}
                onClick={add}
              >
                Add
              </button>
            </div>
            {twice ? (
              <p id={`${id}-twice`} role="status" className="mt-1.5 text-meta text-ink-muted">
                That is on the list already.
              </p>
            ) : null}
          </div>
        ) : null}
      </section>
    </Panel>
  );
}

function Sign({
  sign,
  editing,
  canChange,
  onEdit,
  onChange,
  onRemove,
}: {
  sign: SignDraft;
  editing: boolean;
  canChange: boolean;
  onEdit: (open: boolean) => void;
  onChange: (text: string) => void;
  onRemove: () => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (editing) box.current?.focus();
  }, [editing]);
  const done = () => {
    if (!sign.text.trim()) return onRemove();
    onEdit(false);
    requestAnimationFrame(() => pencil.current?.focus());
  };
  return (
    <li className="flex items-center gap-2.5 border-t border-line py-2 pr-2.5 pl-(--panel-x)">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger" />
      {editing ? (
        <input
          ref={box}
          className={`${FIELD} mt-0! flex-1`}
          aria-label="What is urgent, in a few words"
          value={sign.text}
          maxLength={MAX_CHARS}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            done();
          }}
        />
      ) : (
        <span className="min-w-0 flex-1 text-body text-ink [overflow-wrap:anywhere] first-letter:uppercase">{sign.text}</span>
      )}
      {canChange ? (
        <span className="flex shrink-0">
          {editing ? (
            <button type="button" className={ROW_BUTTON} aria-label="Done" onClick={done}>
              <Check aria-hidden className="size-4.25" />
            </button>
          ) : (
            <button ref={pencil} type="button" className={ROW_BUTTON} aria-label={`Change ${sign.text}`} onClick={() => onEdit(true)}>
              <Pencil aria-hidden className="size-4" />
            </button>
          )}
          <button type="button" className={ROW_BUTTON} aria-label={`Remove ${sign.text}`} onClick={onRemove}>
            <X aria-hidden className="size-4.25" />
          </button>
        </span>
      ) : null}
    </li>
  );
}
