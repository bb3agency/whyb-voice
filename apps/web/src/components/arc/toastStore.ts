/**
 * THE toast stack's store and how a control reaches it. Apart from `toast.tsx`, which draws the
 * stack with the motion library: a button must be able to raise a toast on a page that shows none
 * (the sign-in and failure pages) without that library arriving with it.
 */

import { createContext, useContext, useRef, useSyncExternalStore } from "react";

export type ToastKind = "success" | "info" | "warning" | "error" | "loading";

export type ToastAction = {
  /** Say what it does: "Undo", "View lead", "Retry". */
  label: string;
  onClick: () => void;
};

export type ToastOptions = {
  /** Reuse an id to replace a toast in place (its timer restarts) instead of stacking one. */
  id?: string;
  kind?: ToastKind;
  /** One short line: what happened, in the client's words. */
  title: string;
  /** At most one more sentence. For an error, the problem's own plain message. */
  description?: string;
  /** The machine code of a failure (`ApiProblem.code`), shown small so support can find it. */
  code?: string;
  action?: ToastAction;
  /** Milliseconds before it leaves. Default `timeToRead`; errors and `loading` stay (`toast.tsx`). */
  duration?: number;
};

export type ToastApi = {
  toast: (options: ToastOptions) => string;
  update: (id: string, patch: Partial<Omit<ToastOptions, "id">>) => void;
  dismiss: (id?: string) => void;
};

export type ToastRecord = Required<Pick<ToastOptions, "title">> &
  Omit<ToastOptions, "id" | "kind" | "duration"> & {
    id: string;
    kind: ToastKind;
    duration: number;
    /** Bumped on every update so the item's timer restarts. */
    version: number;
    /** When it last said something new. */
    raisedAt: number;
  };

export type Store = ToastApi & {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => ToastRecord[];
};

const SHORTEST = 5000;
/** A chance to press Undo, and not only to read that there is one. */
const WITH_ACTION = 10000;
/** A slow reader's pace: about 12 letters a second, after finding the message. */
const TO_FIND = 1500;
const PER_LETTER = 80;
const QUEUE_LIMIT = 12;

type Said = Pick<ToastOptions, "title" | "description" | "action">;

export function timeToRead({ title, description = "", action }: Said): number {
  return Math.max(action ? WITH_ACTION : SHORTEST, TO_FIND + PER_LETTER * (title.length + description.length));
}

function durationFor(kind: ToastKind, requested: number | undefined, said: Said): number {
  if (requested !== undefined) return requested;
  return kind === "error" || kind === "loading" ? Infinity : timeToRead(said);
}

export function createStore(): Store {
  let toasts: ToastRecord[] = [];
  let seq = 0;
  const listeners = new Set<() => void>();
  const commit = (next: ToastRecord[]) => {
    toasts = next;
    for (const listener of listeners) listener();
  };
  const update: ToastApi["update"] = (id, patch) => {
    const found = toasts.find((t) => t.id === id);
    if (!found) return;
    const kind = patch.kind ?? found.kind;
    const next: ToastRecord = {
      ...found,
      ...patch,
      kind,
      // A changed kind takes its own default lifetime unless the patch names one.
      duration: patch.duration ?? (patch.kind ? durationFor(kind, undefined, { ...found, ...patch }) : found.duration),
      version: found.version + 1,
      raisedAt: Date.now(),
    };
    commit(toasts.map((t) => (t.id === id ? next : t)));
  };
  const toast: ToastApi["toast"] = ({ id, kind = "info", duration, ...rest }) => {
    const found = id ? toasts.find((t) => t.id === id) : undefined;
    if (found) {
      // A whole new statement in the same place, not a patch (`update` is the patch): a
      // success replacing a failure must not keep the failure's code, sentence or Try again.
      const next: ToastRecord = { ...rest, id: found.id, kind, duration: durationFor(kind, duration, rest), version: found.version + 1, raisedAt: Date.now() };
      commit(toasts.map((t) => (t.id === found.id ? next : t)));
      return found.id;
    }
    seq += 1;
    const record: ToastRecord = {
      ...rest,
      id: id ?? `toast-${seq}`,
      kind,
      duration: durationFor(kind, duration, rest),
      version: 0,
      raisedAt: Date.now(),
    };
    commit([record, ...toasts].slice(0, QUEUE_LIMIT));
    return record.id;
  };
  const dismiss: ToastApi["dismiss"] = (id) => {
    if (id === undefined) commit([]);
    else if (toasts.some((t) => t.id === id)) commit(toasts.filter((t) => t.id !== id));
  };
  return {
    toast,
    update,
    dismiss,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => toasts,
  };
}

/*
 * The default is a working no-op rather than `null`, so a screen rendered outside a realm
 * shell (a unit test, the a11y sweep's page-only render) can call `useToast()` without a
 * provider. The provider is mounted in both shells, so in the product a toast always shows.
 */
const NO_OP: ToastApi = { toast: () => "", update: () => {}, dismiss: () => {} };
export const ToastContext = createContext<Store | null>(null);

export function useToast(): ToastApi {
  const store = useContext(ToastContext);
  return store ?? NO_OP;
}

/** How far apart a button's outcome and the message about it may be drawn. */
const SAME_MOMENT_MS = 500;

/**
 * True once a message has said the outcome a button reached at `since` (null while there is none),
 * so that the button need not say it to a screen reader too. It stays true until the next outcome,
 * or a closed message would make the button speak up seconds later.
 */
export function useSaidByToast(since: number | null, failed: boolean): boolean {
  const store = useContext(ToastContext);
  const said = useRef<number | null>(null);
  const read = () => {
    if (since === null) return false;
    const newest = store?.snapshot()[0];
    if (
      newest &&
      Math.abs(newest.raisedAt - since) < SAME_MOMENT_MS &&
      (failed ? newest.kind === "error" || newest.kind === "warning" : newest.kind === "success")
    ) {
      said.current = since;
    }
    return said.current === since;
  };
  return useSyncExternalStore(store?.subscribe ?? noSubscription, read, () => false);
}

const noSubscription = () => () => {};
