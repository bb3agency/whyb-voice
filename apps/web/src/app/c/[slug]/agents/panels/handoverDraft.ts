/** Who calls are put through to, while it is edited: the draft from the server's answer, what a save
 *  sends, and putting an edit onto a list somebody else changed meanwhile. */

import type { HandoffIn, HandoffOut } from "@/lib/api/agents";

/** One person of the draft. `key` is local and only ever identifies a row while editing. */
export type HandoverDraft = {
  key: string;
  contact_id: string;
  active: boolean;
  note: string;
  /** This person's own hours, set outside this panel and kept by its save. */
  hours: HandoffOut["members"][number]["hours"];
  /** Rung in their turn for a caller who asks for a person, and with the others for an urgent one.
   *  With neither they are off the list, and keep their note until it is saved. */
  calls: boolean;
  urgent: boolean;
};

export type SignDraft = { key: string; text: string; by: "ai" | "owner" };

type UrgentDraft = {
  enabled: boolean;
  hours: HandoffOut["urgent"]["hours"];
  signs: SignDraft[];
  /** "" is the platform's own number. */
  help: string;
};

export type HandoverEdit = {
  enabled: boolean;
  rows: HandoverDraft[];
  urgent: UrgentDraft;
  whatsapp: boolean;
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
            calls: member.takes_calls,
            urgent: member.takes_urgent,
          },
        ]
      : [],
  );
}

export function toEdit(saved: HandoffOut): HandoverEdit {
  return {
    enabled: saved.enabled,
    rows: toDraft(saved.members),
    urgent: {
      enabled: saved.urgent.enabled,
      hours: saved.urgent.hours,
      signs: saved.urgent.signs.map((sign, index) => ({ key: `sign-${index}`, text: sign.text, by: sign.by ?? "owner" })),
      help: saved.urgent.help_number ?? "",
    },
    whatsapp: saved.whatsapp,
  };
}

/** What a save sends: the edit, and what this panel does not change, as `began` has it. */
export function toSave(edit: HandoverEdit, began: HandoffOut): HandoffIn {
  const signs = edit.urgent.signs.flatMap(({ text, by }) => (text.trim() ? [{ text: text.trim(), by }] : []));
  return {
    enabled: edit.enabled,
    trigger: began.trigger,
    expected_digest: began.digest,
    members: edit.rows
      .filter((row) => row.calls || row.urgent)
      .map((row) => ({
        contact_id: row.contact_id,
        active: row.active,
        note: row.note.trim() || null,
        hours: row.hours,
        takes_calls: row.calls,
        takes_urgent: row.urgent,
      })),
    whatsapp: edit.whatsapp,
    // The sentence beside the switch, which this save then says of everybody listed.
    whatsapp_notice: edit.whatsapp ? began.whatsapp_notice.version : null,
    // Not on screen where it is not open to the account, so nothing is said of it.
    ...(began.urgent.available
      ? {
          urgent: {
            enabled: edit.urgent.enabled,
            hours: edit.urgent.hours,
            // Null while they are being written: an empty list would be the owner's own.
            signs: began.urgent.writing && signs.length === 0 ? null : signs,
            help_number: edit.urgent.help || null,
          },
        }
      : {}),
  };
}

export const isChanged = (edit: HandoverEdit, began: HandoffOut) =>
  JSON.stringify(toSave(edit, began)) !== JSON.stringify(toSave(toEdit(began), began));

export function move<T>(rows: readonly T[], from: number, to: number): T[] {
  const next = [...rows];
  if (to < 0 || to >= rows.length) return next;
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  return next;
}

/** One person tried one place earlier (-1) or later (1), past anybody rung only for urgent calls. */
export function moveCaller(rows: HandoverDraft[], key: string, by: -1 | 1): HandoverDraft[] {
  const tried = rows.filter((row) => row.calls);
  const next = tried[tried.findIndex((row) => row.key === key) + by];
  return next ? move(rows, rows.findIndex((row) => row.key === key), rows.indexOf(next)) : rows;
}

/** A person put on one of the two lists; the last to be tried, if it is the one that has an order. */
export function add(rows: HandoverDraft[], contact_id: string, list: "calls" | "urgent"): HandoverDraft[] {
  const held = find(rows, contact_id);
  if (held?.[list]) return rows;
  const blank = { key: `new-${contact_id}`, contact_id, active: true, note: "", hours: null, calls: false, urgent: false };
  const row = { ...(held ?? blank), [list]: true };
  return list === "urgent" && held ? rows.map((one) => (one === held ? row : one)) : [...rows.filter((one) => one !== held), row];
}

const find = (rows: HandoverDraft[], id: string) => rows.find((row) => row.contact_id === id);
const changed = (row: HandoverDraft, from: HandoverDraft) =>
  row.active !== from.active ||
  row.note !== from.note ||
  row.calls !== from.calls ||
  row.urgent !== from.urgent ||
  JSON.stringify(row.hours) !== JSON.stringify(from.hours);

const pick = <T>(before: T, here: T, there: T): T => (here !== before ? here : there);

/** Their list, without the signs taken off here and with the ones written here. */
function signsOnto(before: SignDraft[], here: SignDraft[], there: SignDraft[]): SignDraft[] {
  const texts = (signs: SignDraft[]) => new Set(signs.map((sign) => sign.text));
  const [was, mine] = [texts(before), texts(here)];
  const kept = there.filter((sign) => mine.has(sign.text) || !was.has(sign.text));
  const theirs = texts(kept);
  const written = here.filter((sign) => !was.has(sign.text) && !theirs.has(sign.text));
  return [...kept, ...written.map((sign) => ({ ...sign, key: `mine-${sign.key}` }))];
}

function rowsOnto(was: HandoverDraft[], mine: HandoverDraft[], theirs: HandoverDraft[]): HandoverDraft[] {
  const order = (rows: HandoverDraft[], within: HandoverDraft[]) =>
    rows.map((row) => row.contact_id).filter((id) => find(within, id)).join();
  const movedHere = order(mine, was) !== order(was, mine);
  const ids = (movedHere ? [...mine, ...theirs] : [...theirs, ...mine]).map((row) => row.contact_id);
  return [...new Set(ids)].flatMap((id) => {
    const [before, here, there] = [find(was, id), find(mine, id), find(theirs, id)];
    if (here && there) {
      if (!before) return [here];
      return [
        {
          ...there,
          key: here.key,
          active: pick(before.active, here.active, there.active),
          note: pick(before.note, here.note, there.note),
          calls: pick(before.calls, here.calls, there.calls),
          urgent: pick(before.urgent, here.urgent, there.urgent),
        },
      ];
    }
    const only = here ?? there;
    return only && (!before || changed(only, before)) ? [only] : [];
  });
}

/**
 * The latest answer with what was changed here put onto it. `base` is the one this edit was opened
 * on. Each thing changed here wins and everything else is the latest's. A person one side took off
 * stays off unless the other side was changing them.
 */
export function ontoLatest(base: HandoverEdit, mine: HandoverEdit, latest: HandoverEdit): HandoverEdit {
  return {
    enabled: pick(base.enabled, mine.enabled, latest.enabled),
    rows: rowsOnto(base.rows, mine.rows, latest.rows),
    urgent: {
      enabled: pick(base.urgent.enabled, mine.urgent.enabled, latest.urgent.enabled),
      hours: pick(base.urgent.hours, mine.urgent.hours, latest.urgent.hours),
      signs: signsOnto(base.urgent.signs, mine.urgent.signs, latest.urgent.signs),
      help: pick(base.urgent.help, mine.urgent.help, latest.urgent.help),
    },
    whatsapp: pick(base.whatsapp, mine.whatsapp, latest.whatsapp),
  };
}
