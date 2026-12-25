/**
 * Putting an edit onto a newer copy of what it edits, once a save was refused because somebody
 * else changed it (`components/changedElsewhere`). `base` is the copy the edit began from: what
 * differs from it was changed here and wins, everything else is the latest copy's.
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function fieldsOntoLatest<T extends object>(base: T, mine: T, latest: T): T {
  const next = { ...latest };
  for (const field of Object.keys(mine) as (keyof T)[]) {
    if (!same(mine[field], base[field])) next[field] = mine[field];
  }
  return next;
}

/** Each row under its key; the second row of one key is its own row, not the first again. */
function keyed<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of rows) {
    const key = keyOf(row);
    let own = key;
    for (let nth = 2; out.has(own); nth += 1) own = `${key} #${nth}`;
    out.set(own, row);
  }
  return out;
}

/**
 * The same for a list. A row added on either side is kept, and one removed on either side goes
 * unless the other side was changing it. `merge` settles a row both sides still have and this
 * one changed. A row whose key is its own words (a language, a line of text) is only ever added
 * or removed.
 */
export function rowsOntoLatest<T>(
  base: readonly T[],
  mine: readonly T[],
  latest: readonly T[],
  keyOf: (row: T) => string,
  merge: (base: T, mine: T, latest: T) => T = (_base, here) => here,
): T[] {
  const [was, here, there] = [keyed(base, keyOf), keyed(mine, keyOf), keyed(latest, keyOf)];
  const out: { key: string; row: T }[] = [];
  for (const [key, row] of there) {
    const before = was.get(key);
    const typed = here.get(key);
    if (typed === undefined) {
      if (before === undefined || !same(row, before)) out.push({ key, row });
    } else if (before === undefined) out.push({ key, row: typed });
    else out.push({ key, row: same(typed, before) ? row : merge(before, typed, row) });
  }
  // A row only this side has goes back where it stood: after the one above it here.
  let at = 0;
  for (const [key, row] of here) {
    const index = out.findIndex((each) => each.key === key);
    if (index >= 0) at = index + 1;
    else if (!same(row, was.get(key))) {
      out.splice(at, 0, { key, row });
      at += 1;
    }
  }
  return out.map((each) => each.row);
}
