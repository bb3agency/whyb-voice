/** The hand-over list while it is edited: rows from the server's list, moves, and putting an edit
 *  onto a list somebody else changed meanwhile. */

import type { HandoffOut } from "@/lib/api/agents";

/** One row of the draft. `key` is local and only ever identifies a row while editing. */
export type HandoverDraft = {
  key: string;
  contact_id: string;
  active: boolean;
  note: string;
  /** This person's own hours, set outside this panel and kept by its save. */
  hours: HandoffOut["members"][number]["hours"];
};

export function toDraft(members: HandoffOut["members"]): HandoverDraft[] {
  return members.flatMap((member, index) =>
    member.contact_id
      ? [
          {
            key: `${member.id}-${index}`,
            contact_id: member.contact_id,
            active: member.active,
            note: member.note ?? "",
            hours: member.hours,
          },
        ]
      : [],
  );
}

export function move(rows: HandoverDraft[], from: number, to: number): HandoverDraft[] {
  if (to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  return next;
}

type Edit = { enabled: boolean; rows: HandoverDraft[] };
type Saved = Pick<HandoffOut, "enabled" | "members">;

const find = (rows: HandoverDraft[], id: string) => rows.find((row) => row.contact_id === id);
const changed = (row: HandoverDraft, from: HandoverDraft) =>
  row.active !== from.active ||
  row.note !== from.note ||
  JSON.stringify(row.hours) !== JSON.stringify(from.hours);

/**
 * The latest list with what was changed here put onto it. `base` is the list this edit was opened
 * on. Each thing changed here wins and everything else is the latest list's. A person one side
 * took off stays off unless the other side was changing them.
 */
export function ontoLatest(base: Saved, mine: Edit, latest: Saved): Edit {
  const was = toDraft(base.members);
  const theirs = toDraft(latest.members);
  const order = (rows: HandoverDraft[], within: HandoverDraft[]) =>
    rows.map((row) => row.contact_id).filter((id) => find(within, id)).join();
  const movedHere = order(mine.rows, was) !== order(was, mine.rows);
  const ids = (movedHere ? [...mine.rows, ...theirs] : [...theirs, ...mine.rows]).map((row) => row.contact_id);
  const rows = [...new Set(ids)].flatMap((id) => {
    const [before, here, there] = [find(was, id), find(mine.rows, id), find(theirs, id)];
    if (here && there) {
      if (!before) return [here];
      return [
        {
          ...there,
          key: here.key,
          active: here.active !== before.active ? here.active : there.active,
          note: here.note !== before.note ? here.note : there.note,
        },
      ];
    }
    const only = here ?? there;
    return only && (!before || changed(only, before)) ? [only] : [];
  });
  return { enabled: mine.enabled !== base.enabled ? mine.enabled : latest.enabled, rows };
}
