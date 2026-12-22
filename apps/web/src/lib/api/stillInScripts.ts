/**
 * What removing something could not change (D-1142): the Inbound lines and campaigns whose own
 * script still says a price or number only the removed words held. Kept in the query cache, since
 * the row that was removed is gone by the time the answer lands, and only until the owner has
 * seen it: it is about what was just done, not a state the server holds.
 */

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { components } from "./schema";

export type Removed = components["schemas"]["RemovedOut"];
export type ScriptStillSays = components["schemas"]["ScriptStillSaysOut"];

const key = (slug: string) => ["still-in-scripts", slug] as const;

/** Kept by what was removed, so putting that one thing back takes only its own scripts away. */
type Held = Record<string, ScriptStillSays[]>;

export function noteStillInScripts(
  client: QueryClient,
  slug: string,
  removed: string,
  found: readonly ScriptStillSays[],
): void {
  if (found.length === 0) return;
  client.setQueryData<Held>(key(slug), (held = {}) => ({ ...held, [removed]: [...found] }));
}

/** The removed thing is back, so what its scripts say is right again. */
export function clearStillInScripts(client: QueryClient, slug: string, removed: string): void {
  client.setQueryData<Held>(key(slug), (held = {}) =>
    Object.fromEntries(Object.entries(held).filter(([id]) => id !== removed)),
  );
}

export function useStillInScripts(slug: string): {
  scripts: ScriptStillSays[];
  dismiss: () => void;
} {
  const client = useQueryClient();
  const held = useQuery<Held>({
    queryKey: key(slug),
    queryFn: () => ({}),
    enabled: false,
    initialData: {},
    gcTime: Infinity,
  });
  const scripts = [...new Map(Object.values(held.data).flat().map((one) => [one.id, one])).values()];
  return { scripts, dismiss: () => client.setQueryData<Held>(key(slug), {}) };
}
