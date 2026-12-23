"use client";

import { useCallback, useEffect, useState } from "react";

import type { BlankValues } from "@/lib/noticeDraft/blanks";

/** The words this browser holds, or null. Unreadable storage is the same as empty storage. */
function readStored(storageKey: string): BlankValues | null {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return null;
  }
}

/**
 * What the owner has typed into the draft's blanks, kept in THIS BROWSER only.
 *
 * Nothing here reaches our servers: the notice is the client's document and its filled
 * version is theirs to copy, download or print. Local storage only spares them retyping
 * after a reload. It is a convenience, so every access is in try/catch (a private window
 * or blocked site data throws) and the screen works the same without it.
 *
 * Not persisted in a support "view as" session (`persist` false): those words are the
 * client's, and an operator's browser is not where they should be left behind.
 */
export function useBlankValues(orgSlug: string, persist: boolean) {
  const storageKey = `whyb:caller-notice:${orgSlug}`;
  const [values, setValues] = useState<BlankValues>({});

  // Read after mount, not during render: the server render has no storage, and reading
  // it in the initialiser would hydrate a different tree from the one the server sent.
  useEffect(() => {
    const stored = persist ? readStored(storageKey) : null;
    if (stored) setValues(stored);
  }, [storageKey, persist]);

  const write = useCallback(
    (next: BlankValues) => {
      if (!persist) return;
      try {
        if (Object.values(next).some((value) => value.trim())) {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } else {
          window.localStorage.removeItem(storageKey);
        }
      } catch {
        // A full or blocked store loses the convenience, never the typing.
      }
    },
    [storageKey, persist],
  );

  const set = useCallback(
    (key: string, value: string) => {
      setValues((current) => {
        // What another tab filled in since is kept, not written over with this tab's older copy.
        const next = { ...current, ...(persist ? readStored(storageKey) : null), [key]: value };
        write(next);
        return next;
      });
    },
    [write, storageKey, persist],
  );

  const clear = useCallback(() => {
    setValues({});
    write({});
  }, [write]);

  /** Undo for `clear`: the values it emptied, put back as they were. */
  const restore = useCallback(
    (before: BlankValues) => {
      setValues(before);
      write(before);
    },
    [write],
  );

  return { values, set, clear, restore };
}
