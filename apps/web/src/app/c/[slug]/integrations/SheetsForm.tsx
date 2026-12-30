"use client";

import { AskUs } from "@/components/askUs/AskUs";
import { useClientSession } from "@/lib/api/session";
import { useId, useState } from "react";

import { ActionButton, useAsyncAction, useActionFeedback } from "@/components/arc/feedback";
import { NoticeBox, ProblemNotice } from "@/components/ui";
import { useFormValidation } from "@/components/formValidation";
import { SheetLink, SpreadsheetField, newSheetDraft, sheetReady, useSheetFile, type SheetDraft } from "@/components/spreadsheetField";
import { ApiProblem, type Session } from "@/lib/api/client";
import type { WriteAccess } from "@/lib/api/hooks";
import {
  SHEETS_UNAVAILABLE_CODE,
  WEBHOOK_ONLY_EVENTS,
  useCreateSheetsEndpoint,
  type OutboundEvent,
} from "@/lib/api/integrations";

import type { AddedDestination } from "./DestinationAdded";
import { EventChoices } from "./EventChoices";
import { EveryCallChoice } from "./EveryCallChoice";
import { FormFoot } from "@/components/formFoot";

/** What a new file is called until the owner renames it. */
const NEW_FILE_NAME = "Call results";

/**
 * "You cannot send to a Google Sheet from this account" — rendered ONCE, for the two
 * different moments the screen can learn it.
 *
 * One component, because two copies of this card is how the pre-emptive state and the
 * post-refusal state start telling a client two different stories about one fact. The
 * words differ, and only the words: when the server has spoken they are the SERVER's
 * (`title`/`detail` and `remediation` verbatim), and when it has only sent a boolean they
 * are ours, saying the same thing.
 *
 * Deliberately NOT an error: `tone="neutral"`, no `role="alert"`, no retry. This is a
 * founder/ops decision, and "try again" is not the remediation for a capability the
 * deployment does not have. Deliberately NOT a disabled button either — a dead control
 * costs a client a support ticket to learn what one sentence tells them, which is the
 * argument the verification screen's "Where your calling number comes from" card already
 * makes.
 */
export function SheetsUnavailable({
  headline,
  remediation,
  footnote,
}: {
  headline: string;
  remediation: string;
  footnote: string;
}) {
  const session = useClientSession();
  return (
    <div className="space-y-3">
      <NoticeBox tone="neutral" title={headline}>
        <p className="mt-1">{remediation}</p>
        <p className="mt-2">
          <AskUs session={session} kind="connect_service" subject="google_sheets">
            Ask us to switch it on
          </AskUs>
        </p>
        <p className="mt-2 text-meta opacity-80">{footnote}</p>
      </NoticeBox>
    </div>
  );
}

/**
 * Deliver events to a Google Sheet — D-23's second transport, reachable from a screen at
 * last.
 *
 * THE REFUSAL IS STILL THE INTERESTING PART. `create_sheets_endpoint` checks
 * `sheets_delivery_available()` before it writes anything, and on a deployment whose Google
 * app is not set up it refuses with `sheets_delivery_unavailable`: a checkbox for a
 * transport that cannot deliver would recreate the "silently never delivers" defect.
 *
 * Three ways to render it were on the table:
 *
 * 1. Hide the form until a capability flag says otherwise.
 * 2. Disable the button with a locally-written reason. That is a second copy of a server
 *    rule, and the copy is what drifts.
 * 3. Offer it, and when the server refuses, REPLACE the form with the server's own words.
 *
 * This screen used to do (3) alone, because (1) had nothing to read: no endpoint published
 * `sheets_delivery_available`, so hiding would have been a guess. It now does (1) AND (3),
 * and they are not two answers to one question — they are the answers to two:
 *
 * - (1) decides whether to OFFER the form, from the server's own selector on
 *   `EndpointOptions`. Where the capability is false this component is not rendered at
 *   all; the page puts `SheetsUnavailable` in its place.
 * - (3) below stays because the capability is a HINT and never the check. It is read once
 *   and cached for half an hour, so an operator turning Sheets off mid-session leaves this
 *   screen optimistic and wrong — and the server refuses anyway, which is what the branch
 *   below renders. Deleting it would make the screen's optimism the check.
 *
 * (2) is still refused. Every OTHER refusal this route can produce — an unparseable sheet
 * reference, an event with no column layout — keeps the form on screen and renders through
 * `ProblemNotice`, because those the client can fix in the field they are looking at.
 */
export function SheetsForm({
  session,
  catalogue,
  write,
  onAdded,
  onClose,
}: {
  session: Session;
  catalogue: string[];
  write: WriteAccess;
  /** The sheet is added: the drawer shows its ending in place of this form. */
  onAdded: (added: AddedDestination) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const create = useCreateSheetsEndpoint(session);
  useActionFeedback(create, { errorDisplay: "inline" });
  const makeFile = useSheetFile(session);
  const [sheet, setSheet] = useState<SheetDraft>(() => newSheetDraft(NEW_FILE_NAME));
  const valid = useFormValidation();
  const [events, setEvents] = useState<OutboundEvent[]>(["lead.created"]);
  const [everyCall, setEveryCall] = useState(true);
  const save = useAsyncAction(
    async () => {
      const file = await makeFile(sheet);
      // Kept before the next step can fail, so trying again never makes a second file.
      setSheet(file);
      const made = await create.mutateAsync({
        spreadsheet: file.spreadsheetId,
        credential_id: file.credentialId,
        worksheet: file.worksheet,
        name: file.name,
        events,
        every_call: everyCall,
      });
      onAdded({
        id: made.id,
        title: "Sheet added",
        now: (
          <>
            <p>
              New events will be added to the <strong>{made.worksheet}</strong> tab.
            </p>
            <p className="mt-1">
              <SheetLink id={made.spreadsheet_id} name="Open the sheet" />
            </p>
          </>
        ),
      });
    },
    { errorDisplay: "inline" },
  );

  // The one refusal that is a statement about the DEPLOYMENT rather than about this
  // request, read off the problem's stable machine code rather than off its prose.
  //
  // Reachable only when the published capability said `true` and the server disagreed —
  // a capability read before an operator switched Sheets off, or a console talking to a
  // deployment that changed under it. Rare, and kept precisely because it is the seam
  // where the server, not this screen, is proved to be the authority.
  const unavailable =
    save.error instanceof ApiProblem && save.error.code === SHEETS_UNAVAILABLE_CODE
      ? save.error
      : null;

  if (unavailable) {
    return (
      <SheetsUnavailable
        headline={unavailable.message}
        remediation={
          unavailable.remediation ??
          "Send to your own system for now."
        }
        footnote="Nothing was created, so there is nothing to undo."
      />
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-meta text-ink-faint">One row per event.</p>
      <form
        id={formId}
        className="mt-3 space-y-3"
        noValidate
        onSubmit={valid.onSubmit(() => {
          if (sheetReady(sheet) && save.status !== "pending") save.run();
        })}
      >
        <SpreadsheetField session={session} value={sheet} onChange={setSheet} allowNew valid={valid} />
        <EventChoices
          catalogue={catalogue.filter((name) => !WEBHOOK_ONLY_EVENTS.includes(name))}
          selected={events}
          disabled={!write.allowed}
          onToggle={(event, on) =>
            setEvents((current) =>
              on ? [...current, event] : current.filter((x) => x !== event),
            )
          }
        />
        <EveryCallChoice value={everyCall} onChange={setEveryCall} disabled={!write.allowed} />
        <FormFoot busy={save.status === "pending"} problem={save.error != null && <ProblemNotice error={save.error} />}>
          <ActionButton variant="secondary" onClick={onClose} disabled={save.status === "pending"}>
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            form={formId}
            status={save.status}
            disabled={!write.allowed}
            waitingFor={
              events.length === 0
                ? "Choose what to send first."
                : !sheet.credentialId
                  ? "Connect Google Sheets first."
                  : !sheetReady(sheet) && sheet.mode === "existing" && save.status === "idle"
                    ? "Choose a spreadsheet first."
                    : null
            }
            pendingLabel="Adding…"
            successLabel="Added"
          >
            Add sheet
          </ActionButton>
        </FormFoot>
      </form>
    </div>
  );
}
