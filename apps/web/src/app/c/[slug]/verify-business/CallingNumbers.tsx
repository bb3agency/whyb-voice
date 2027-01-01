"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { Check, Phone } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { TintCard } from "@/components/console/lightCards";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  FIELD_HINT,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatPhone,
} from "@/components/ui";
import { isAcceptanceStale } from "@/lib/api/agreements";
import {
  useCallingNumbers,
  useDeclareCallingNumbers,
  type CallingNumberDeclaration,
} from "@/lib/api/autodialerNotice";
import { useOwnNumbersStatus } from "@/lib/api/ownNumbers";
import type { Session } from "@/lib/api/client";
import { useWriteAccess, type WriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill, type CopilotFact } from "@/lib/copilot/types";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { formatDayShort } from "@/lib/istTime";

/** The anchor the announcement, the readiness rows and the launch screen link to. */
export const CALLING_NUMBERS_ANCHOR = "calling-numbers";

/** Behind the card's (i): who registers the numbers. No provider is named (D-679). */
export const WE_REGISTER = "We register them with the telephone company for you.";

/**
 * Calling numbers (D-941, amended 30 Oct 2026): the client confirms the numbers its agents
 * call from and authorises WHYB Voice to register them. The client files nothing itself, so
 * the form asks for no date and no reference.
 *
 * Every verdict here is the server's: `effective`, `blocker` and `enforced` come from the
 * dial gate's own predicate. Shown to an account whose agents place calls, or that has
 * confirmed before; an answering-only account has nothing to confirm.
 */
export function CallingNumbers({
  pageFacts,
  leads = false,
  sayWhy = true,
}: {
  pageFacts: CopilotFact[];
  /** Calls wait on this, so its button is the page's filled one. */
  leads?: boolean;
  /** False where the page has already said who may change these. */
  sayWhy?: boolean;
}) {
  const { session } = useClientRealm();
  const declaration = useCallingNumbers(session);
  const write = useWriteAccess(session, "org:manage", "confirm calling numbers");
  // Confirming is the business's own act; the server refuses it from a view-as session.
  const access: WriteAccess = session.impersonateOrg
    ? { allowed: false, reason: "Only your business can confirm its calling numbers.", unknown: false }
    : write;

  if (declaration.isLoading)
    return (
      <Panel>
        <Skeleton rows={3} />
      </Panel>
    );
  // A later read that fails keeps the form, and with it what was ticked.
  if (!declaration.data) {
    return (
      <div id={CALLING_NUMBERS_ANCHOR} className="scroll-mt-5">
        <Panel>
          <ProblemNotice
            what="Your calling numbers did not load."
            error={declaration.error ?? new Error("Try again in a moment.")}
            onRetry={() => void declaration.refetch()}
          />
        </Panel>
      </div>
    );
  }
  const data = declaration.data;
  if (!data.applies && !data.recorded) return null;
  return (
    <div id={CALLING_NUMBERS_ANCHOR} className="grid min-w-0 scroll-mt-24">
      <DeclarationBody
        session={session}
        data={data}
        access={access}
        pageFacts={pageFacts}
        leads={leads}
        sayWhy={sayWhy || session.impersonateOrg !== undefined}
      />
    </div>
  );
}

function DeclarationBody({
  session,
  data,
  access,
  pageFacts,
  leads,
  sayWhy,
}: {
  session: Session;
  data: CallingNumberDeclaration;
  access: WriteAccess;
  pageFacts: CopilotFact[];
  leads: boolean;
  sayWhy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const { ref: numbers, arrive } = useArrivalFocus<HTMLUListElement>();
  const confirmed = data.effective && data.blocker === null;
  if (confirmed && !editing) {
    return (
      <NumbersCard
        end={
          access.allowed ? (
            <button type="button" className={`${TEXT_ACTION} mx-0`} onClick={() => setEditing(true)}>
              Change
              <span className="sr-only">: calling numbers</span>
            </button>
          ) : null
        }
      >
        <ul ref={numbers} tabIndex={-1} aria-label="Confirmed calling numbers" className="flex scroll-mt-24 flex-wrap gap-2 focus:outline-none">
          {data.declared_clis.map((number) => (
            <li key={number} className={`${NUMBER_CHIP} bg-surface font-emphasis text-brand-strong`}>
              <Check aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
              {formatPhone(number)}
            </li>
          ))}
        </ul>
        {data.notified_on && <p className={FIELD_HINT}>Confirmed on {formatDayShort(data.notified_on)}.</p>}
      </NumbersCard>
    );
  }
  if (candidateNumbers(data).length === 0)
    return (
      <NumbersCard>
        <NoNumberYet session={session} />
      </NumbersCard>
    );
  return (
    <NumbersCard>
      <DeclarationStatus data={data} />
      <DeclarationForm
        session={session}
        data={data}
        access={access}
        pageFacts={pageFacts}
        leads={leads}
        sayWhy={sayWhy}
        onConfirmed={arrive}
        // Change reopens a confirmed list, so a confirmation (or leaving it) closes it again.
        onClose={editing ? () => setEditing(false) : undefined}
      />
    </NumbersCard>
  );
}

/** A number as a chip: ticked, or not. */
const NUMBER_CHIP =
  "inline-flex min-h-9 items-center gap-1.5 rounded-[0.625rem] px-3 text-body whitespace-nowrap tabular-nums touch:min-h-11";

function NumbersCard({ end, children }: { end?: ReactNode; children: ReactNode }) {
  return (
    <TintCard
      icon={Phone}
      place="garden"
      title="Calling numbers"
      end={
        <span className="flex shrink-0 items-center gap-2">
          {end}
          <InfoTip label="calling numbers" align="end">
            <p>{WE_REGISTER}</p>
          </InfoTip>
        </span>
      }
    >
      <div className="mt-3 flex flex-1 flex-col gap-4">{children}</div>
    </TintCard>
  );
}

/** Nothing to confirm before the account has a number: one button to get one. The statement
 * and Confirm only appear once there is a number to tick, so nothing waits on a press that
 * cannot succeed. Incoming calls are never gated. */
function NoNumberYet({ session }: { session: Session }) {
  const { href } = useClientRealm();
  const from = useFromHere();
  // The card under this one leads to the same page (`PhoneNumbersNext`), and says what comes first.
  const led = useOwnNumbersStatus(session).data?.available === true;
  return (
    <div className="flex flex-1 flex-col items-start gap-3">
      <p className="text-body text-ink">No calling number yet. Confirm it here once you have one.</p>
      {led ? null : (
        <Link href={from(href(`/c/${session.orgSlug}/phone-number`))} className={`${SECONDARY_BUTTON} mt-auto max-sm:w-full`}>
          Get a number
        </Link>
      )}
    </div>
  );
}

/** Where the account stands, in one notice: due by a date, paused, or a later start date. */
function DeclarationStatus({ data }: { data: CallingNumberDeclaration }) {
  const day = formatDayShort(data.enforced_from);
  // A row confirmed on an older wording covers nothing; the account confirms once more.
  const again = data.recorded && data.state === "notified" && !data.attested;
  if (data.blocker?.rule === "a2p_declaration_not_yet_effective") {
    return (
      <NoticeBox tone="neutral" title="Confirmed from a later date">
        {data.blocker.reason}
      </NoticeBox>
    );
  }
  if (data.enforced && data.blocker) {
    return (
      <NoticeBox tone="stop" title="Outgoing calls are paused. Confirm your numbers.">
        {data.blocker.reason}
      </NoticeBox>
    );
  }
  if (data.blocker) {
    return (
      <NoticeBox
        tone="warn"
        title={again ? `Confirm your calling numbers again before ${day}` : `Confirm your calling numbers before ${day}`}
      >
        <p>From {day}, only confirmed numbers can place calls.</p>
        <p>Incoming calls still work.</p>
      </NoticeBox>
    );
  }
  return null;
}

/** Every number the account rents, then any confirmed number it no longer rents. */
function candidateNumbers(data: CallingNumberDeclaration): string[] {
  const all = [...data.rented_numbers];
  for (const number of data.declared_clis) if (!all.includes(number)) all.push(number);
  return all;
}

const NUMBERS_FIELD = "calling-numbers-list";

function DeclarationForm({
  session,
  data,
  access,
  pageFacts,
  leads,
  sayWhy,
  onConfirmed,
  onClose,
}: {
  session: Session;
  data: CallingNumberDeclaration;
  access: WriteAccess;
  pageFacts: CopilotFact[];
  leads: boolean;
  sayWhy: boolean;
  onConfirmed: () => void;
  /** Set when the form was opened from a confirmed list by Change. */
  onClose?: () => void;
}) {
  const declare = useDeclareCallingNumbers(session);
  const feedback = useActionFeedback(declare, { errorDisplay: "inline" });
  const candidates = candidateNumbers(data);
  // Prefilled: a rented number is ticked unless an earlier confirmation left it out.
  const [ticked, setTicked] = useState<string[]>(() =>
    data.recorded && data.declared_clis.length > 0
      ? candidates.filter((number) => data.declared_clis.includes(number) || data.undeclared_clis.includes(number))
      : candidates,
  );
  const [confirmed, setConfirmed] = useState(false);
  const { refetch } = useCallingNumbers(session);
  const changed = isAcceptanceStale(declare.error);
  const numbersId = useId();

  // While the form is open it is the innermost surface, so it carries the page's facts.
  // The numbers are read so Pip can name them; the authorisation and the press stay the
  // person's, so nothing here is writable.
  useCopilotSurface({
    route: "/c/{slug}/verify-business",
    title: "Verify your business",
    realm: "client",
    fields: [
      {
        id: NUMBERS_FIELD,
        label: "Calling numbers ticked to confirm",
        type: "textarea",
        value: ticked.join("\n"),
        writable: false,
        personal: "phone",
      },
    ],
    facts: pageFacts,
    apply: noFill,
  });

  const toggle = (number: string, on: boolean) =>
    setTicked((current) => (on ? [...current, number] : current.filter((n) => n !== number)));
  const missing = data.undeclared_clis.filter((number) => !ticked.includes(number));

  return (
    <div className="space-y-4">
      {sayWhy ? <RestrictionNote reason={access.reason} /> : null}
      <fieldset className="space-y-2.5" aria-describedby={numbersId}>
        <legend className="sr-only">Numbers your calls come from</legend>
        <div className="flex flex-wrap gap-2">
          {candidates.map((number) => {
            const on = ticked.includes(number);
            return (
              <label
                key={number}
                className={`${NUMBER_CHIP} cursor-pointer has-disabled:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${
                  on ? "bg-surface font-emphasis text-brand-strong" : "text-ink ring-1 ring-line ring-inset hover:bg-ink/[0.04]"
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  disabled={!access.allowed}
                  onChange={(event) => toggle(number, event.target.checked)}
                />
                {on ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} /> : null}
                {formatPhone(number)}
              </label>
            );
          })}
        </div>
        <p id={numbersId} className={FIELD_HINT}>
          {candidates.length === 0
            ? "No numbers yet. Get a number first, then confirm it here."
            : "Press a number that never places calls to leave it out."}
        </p>
        {missing.length > 0 && (
          <NoticeBox tone="warn">
            {missing.length === 1
              ? "An agent's number is unticked. Its calls will be refused."
              : `${missing.length} agent numbers are unticked. Their calls stop.`}
          </NoticeBox>
        )}
      </fieldset>
      <label className="flex items-start gap-3 border-t border-line pt-4 text-body text-ink touch:min-h-11">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={confirmed}
          disabled={!access.allowed}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        <span className="max-w-prose">{data.attestation_text}</span>
      </label>
      {changed ? (
        <NoticeBox tone="stop" title="The statement changed">
          <p role="alert">Read it and tick again.</p>
        </NoticeBox>
      ) : (
        <ProblemNotice error={declare.error} />
      )}
      <div className="space-y-2">
        {/* What it waits for stands under the row, as in the steps beside it. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-3 sm:[&>p]:order-last sm:[&>p]:basis-full">
        <ActionButton
          variant={leads ? "primary" : "secondary"}
          status={changed ? "idle" : feedback.status}
          disabled={!access.allowed}
          waitingFor={
            !access.allowed
              ? null
              : ticked.length === 0
                ? "Tick at least one number."
                : !confirmed
                  ? "Tick the statement above first."
                  : null
          }
          onClick={() =>
            declare.mutate(
              {
                numbers: ticked,
                attestationVersion: data.attestation_version,
                attestationSha256: data.attestation_sha256,
              },
              {
                onSuccess: () => {
                  onConfirmed();
                  onClose?.();
                },
                onError: (error) => {
                  if (!isAcceptanceStale(error)) return;
                  // The tick was for the old words.
                  setConfirmed(false);
                  void refetch();
                },
              },
            )
          }
          className="w-full justify-center sm:w-auto"
          pendingLabel="Confirming…"
          successLabel="Confirmed"
        >
          Confirm numbers
        </ActionButton>
        {onClose && (
          <button
            type="button"
            className={`${SECONDARY_BUTTON} w-full justify-center sm:w-auto`}
            onClick={onClose}
          >
            Cancel
          </button>
        )}
        </div>
      </div>
    </div>
  );
}
