import { useRef } from "react";

/**
 * One `Idempotency-Key` per attempt, held until the server answers it.
 *
 * A fresh key per press makes the press after a lost answer (a dropped connection, a timeout) a
 * request the server has never seen, so it makes a second one. An attempt is the whole of what is
 * asked, because the server refuses one key for two different requests.
 */
export function useHeldKeys() {
  const held = useRef(new Map<string, string>());
  return {
    keyFor(attempt: string): string {
      const key = held.current.get(attempt) ?? crypto.randomUUID();
      held.current.set(attempt, key);
      return key;
    },
    done(attempt: string) {
      held.current.delete(attempt);
    },
  };
}
