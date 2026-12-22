"use client";

/**
 * THE FORM FOR ANY INTEGRATION, over what is stored now: booking's own form, or the guided one.
 * The shared set-up on Integrations and one campaign's or line's own version both open it
 * (D-1178), so the two can never ask different questions about one thing.
 */

import type { ActionToolInput } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";

import { ActionForm } from "./ActionForm";
import { BookingSetup } from "./BookingSetup";
import { KINDS, type CapturedField, type Kind } from "./params";
import { bookingHalves, type StoredAction } from "./rows";

/** One half to write: `id` is null for one that is not stored yet. */
export interface SavedHalf {
  id: string | null;
  body: ActionToolInput;
}

/** Whether this build has a form for it. A kind it does not know is listed, never edited. */
export function hasForm(kind: string): kind is Kind {
  return (KINDS as readonly string[]).includes(kind);
}

export function IntegrationForm({
  kind,
  parts = [],
  session,
  route,
  takenNames,
  fields,
  saveLabel,
  onlyHere = false,
  onSave,
  onDone,
}: {
  kind: Kind;
  parts?: readonly (StoredAction & { id: string })[];
  session: Session;
  /** The page it is open on, for the assistant. */
  route: string;
  takenNames?: readonly string[];
  fields: readonly CapturedField[] | null;
  saveLabel: string;
  onlyHere?: boolean;
  onSave: (halves: SavedHalf[]) => Promise<unknown>;
  onDone: () => void;
}) {
  if (kind === "calendar") {
    const { check, book } = bookingHalves(parts);
    return (
      <BookingSetup
        session={session}
        route={route}
        takenNames={takenNames}
        check={check}
        book={book}
        saveLabel={saveLabel}
        onlyHere={onlyHere}
        onDone={onDone}
        onSave={(bodies) =>
          onSave(
            [
              { id: check?.id ?? null, body: bodies.check },
              { id: book?.id ?? null, body: bodies.book },
              // A campaign or line changes what its agent holds; it cannot add the other half.
            ].filter((half) => !onlyHere || half.id !== null),
          )
        }
      />
    );
  }
  const [existing] = parts;
  return (
    <ActionForm
      kind={kind}
      session={session}
      existing={existing}
      takenNames={takenNames}
      fields={fields}
      saveLabel={saveLabel}
      onlyHere={onlyHere}
      onDone={onDone}
      onSave={(body) => onSave([{ id: existing?.id ?? null, body }])}
    />
  );
}
