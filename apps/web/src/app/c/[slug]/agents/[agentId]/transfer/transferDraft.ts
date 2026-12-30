/** Who calls are put through to, while it is edited: the draft from the server's answer, what a save
 *  sends, and putting an edit onto a list somebody else changed meanwhile. */

import type { HandoffIn, HandoffOut } from "@/lib/api/agents";

/** The two kinds of caller a person can be rung for. */
export type Kind = "urgent" | "calls";

/** One person of the draft. */
export type PersonDraft = {
  contact_id: string;
  active: boolean;
  note: string;
  /** This person's own hours, set outside this page and kept by its save. */
  hours: HandoffOut["members"][number]["hours"];
  /** Rung in their turn for a caller who asks for a person, and with the others for an urgent one. */
  calls: boolean;
  urgent: boolean;
};

export type SignDraft = { key: string; text: string; by: "ai" | "owner" };

type UrgentDraft = {
  enabled: boolean;
  hours: HandoffOut["urgent"]["hours"];
  signs: SignDraft[];
  /** What stands in the box for one more, not yet added. A save adds it. */
  next: string;
  help: string;
};

export type TransferEdit = {
  enabled: boolean;
  people: PersonDraft[];
  urgent: UrgentDraft;
  whatsapp: boolean;
  /** The box for "everybody listed has agreed": pressed here, or null as it was found. */
  agreed: boolean | null;
};

function toPeople(members: HandoffOut["members"]): PersonDraft[] {
  return members.flatMap((member) =>
    member.contact_id
      ? [
          {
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

export function toEdit(saved: HandoffOut): TransferEdit {
  return {
    enabled: saved.enabled,
    people: toPeople(saved.members),
    urgent: {
      enabled: saved.urgent.enabled,
      hours: saved.urgent.hours,
      signs: saved.urgent.signs.map((sign, index) => ({ key: `sign-${index}`, text: sign.text, by: sign.by ?? "owner" })),
      next: "",
      help: saved.urgent.help_number ?? saved.urgent.default_help_number,
    },
    whatsapp: saved.whatsapp,
    agreed: null,
  };
}

const same = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase();

export const isListed = (signs: readonly SignDraft[], text: string) => signs.some((sign) => same(sign.text, text));

/** The list with what stands in the box put onto it. */
export function withNext({ signs, next }: Pick<UrgentDraft, "signs" | "next">): SignDraft[] {
  const text = next.trim();
  const at = 1 + Math.max(-1, ...signs.map((sign) => Number(/^own-(\d+)$/.exec(sign.key)?.[1] ?? -1)));
  return !text || isListed(signs, text) ? signs : [...signs, { key: `own-${at}`, text, by: "owner" }];
}

/** What a save sends: the edit, and what this page does not change, as `began` has it. */
export function toSave(edit: TransferEdit, began: HandoffOut): HandoffIn {
  const signs = withNext(edit.urgent).flatMap(({ text, by }) => (text.trim() ? [{ text: text.trim(), by }] : []));
  return {
    enabled: edit.enabled,
    trigger: began.trigger,
    expected_digest: began.digest,
    members: edit.people.map((person) => ({
      contact_id: person.contact_id,
      active: person.active,
      note: person.note.trim() || null,
      hours: person.hours,
      takes_calls: person.calls,
      takes_urgent: person.urgent,
    })),
    whatsapp: edit.whatsapp,
    whatsapp_agreed: edit.agreed,
    whatsapp_notice: edit.agreed ? began.whatsapp_notice.version : null,
    // Not on screen where it is not open to the account, so nothing is said of it.
    ...(began.urgent.available
      ? {
          urgent: {
            enabled: edit.urgent.enabled,
            hours: edit.urgent.hours,
            // Null while they are being written: an empty list would be the owner's own.
            signs: began.urgent.writing && signs.length === 0 ? null : signs,
            // The platform's own number is not stored as the owner's, so it follows the platform's.
            help_number: ["", began.urgent.default_help_number].includes(edit.urgent.help) ? null : edit.urgent.help,
          },
        }
      : {}),
  };
}

export const isChanged = (edit: TransferEdit, began: HandoffOut) =>
  JSON.stringify(toSave(edit, began)) !== JSON.stringify(toSave(toEdit(began), began));

/** Everybody listed whom the business has not yet said agreed. */
export function notAgreed(people: readonly PersonDraft[], began: HandoffOut): PersonDraft[] {
  const agreed = new Set(began.members.flatMap((member) => (member.whatsapp_agreed ? [member.contact_id] : [])));
  return people.filter((person) => !agreed.has(person.contact_id));
}

/** In what turn each person is rung for a caller who asks: 1, 2… Nobody who is away has one. */
export function turns(people: readonly PersonDraft[]): ReadonlyMap<string, number> {
  return new Map(people.filter((person) => person.calls && person.active).map((person, index) => [person.contact_id, index + 1]));
}

/** One person moved one place up (-1) or down (1) the list, which is the order they are rung in. */
export function move(people: readonly PersonDraft[], id: string, by: -1 | 1): PersonDraft[] {
  const from = people.findIndex((person) => person.contact_id === id);
  const next = [...people];
  if (from < 0 || from + by < 0 || from + by >= people.length) return next;
  const [person] = next.splice(from, 1);
  next.splice(from + by, 0, person!);
  return next;
}

const find = (people: PersonDraft[], id: string) => people.find((person) => person.contact_id === id);
const changed = (person: PersonDraft, from: PersonDraft) => JSON.stringify(person) !== JSON.stringify(from);
const pick = <T>(before: T, here: T, there: T): T => (here !== before ? here : there);

/** Their list, without the signs taken off here and with the ones written here. */
function signsOnto(before: SignDraft[], here: SignDraft[], there: SignDraft[]): SignDraft[] {
  const texts = (signs: SignDraft[]) => new Set(signs.map((sign) => sign.text));
  const [was, mine] = [texts(before), texts(here)];
  const kept = there.filter((sign) => mine.has(sign.text) || !was.has(sign.text));
  const theirs = texts(kept);
  const written = here.filter((sign) => !was.has(sign.text) && !theirs.has(sign.text));
  return [...kept, ...written.map((sign, index) => ({ ...sign, key: `own-${index}` }))];
}

function peopleOnto(was: PersonDraft[], mine: PersonDraft[], theirs: PersonDraft[]): PersonDraft[] {
  const order = (people: PersonDraft[], within: PersonDraft[]) =>
    people.map((person) => person.contact_id).filter((id) => find(within, id)).join();
  const movedHere = order(mine, was) !== order(was, mine);
  const ids = (movedHere ? [...mine, ...theirs] : [...theirs, ...mine]).map((person) => person.contact_id);
  return [...new Set(ids)].flatMap((id) => {
    const [before, here, there] = [find(was, id), find(mine, id), find(theirs, id)];
    if (here && there) {
      if (!before) return [here];
      return [
        {
          ...there,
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
export function ontoLatest(base: TransferEdit, mine: TransferEdit, latest: TransferEdit): TransferEdit {
  return {
    enabled: pick(base.enabled, mine.enabled, latest.enabled),
    people: peopleOnto(base.people, mine.people, latest.people),
    urgent: {
      enabled: pick(base.urgent.enabled, mine.urgent.enabled, latest.urgent.enabled),
      hours: pick(base.urgent.hours, mine.urgent.hours, latest.urgent.hours),
      signs: signsOnto(base.urgent.signs, mine.urgent.signs, latest.urgent.signs),
      next: mine.urgent.next,
      help: pick(base.urgent.help, mine.urgent.help, latest.urgent.help),
    },
    whatsapp: pick(base.whatsapp, mine.whatsapp, latest.whatsapp),
    agreed: mine.agreed,
  };
}
