"use client";

import { useState } from "react";
import { PhoneOff } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowOpener, SentenceRow } from "@/components/callSentence";
import { ProblemNotice, RestrictionNote, Skeleton, formatIST, formatPhone } from "@/components/ui";
import { useAnswerNumberAgain, useBlockedCallers, type BlockedCaller } from "@/lib/api/blockedCallers";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { say } from "@/lib/words/say";

const TITLE = "Numbers you stopped answering";

/** Whose calls the account no longer answers (D-1288). A number is stopped from its call or its page. */
export function StoppedNumbersRow({ session }: { session: Session }) {
  const list = useBlockedCallers(session);
  const write = useWriteAccess(session, "leads:write", "answer a number again");
  const [open, setOpen] = useState(false);
  if (!list.data) {
    return (
      <SentenceRow icon={PhoneOff} place="rose" plain>
        {list.error ? (
          <ProblemNotice what="The numbers you stopped answering did not load." error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <Skeleton rows={1} label="Loading the numbers you stopped answering" />
        )}
      </SentenceRow>
    );
  }
  const rows = list.data;
  return (
    <SentenceRow
      icon={PhoneOff}
      place="rose"
      plain
      end={rows.length > 0 || open ? <RowOpener label="See them" about={TITLE} open={open} onPress={() => setOpen(!open)} /> : undefined}
    >
      <b className="font-semibold">{TITLE}</b>{" "}
      <span className="text-ink-muted tabular-nums">{rows.length > 0 ? rows.length : "None. You can stop one from its call or its page."}</span>
      <OpenUnder open={open}>
        <div className="text-body text-ink">
          <RestrictionNote reason={write.reason} />
          <ul aria-label={TITLE} className="divide-y divide-line">
            {rows.map((row) => (
              <StoppedNumber key={row.id} session={session} row={row} mayWrite={write.allowed} />
            ))}
          </ul>
          {rows.length === 0 ? <p className="text-ink-muted">You answer every number.</p> : null}
        </div>
      </OpenUnder>
    </SentenceRow>
  );
}

/** "Stopped by Ravi, 27 Dec, 4:10 pm. Rang 3 times since, last 28 Dec, 9:05 am." */
export function stoppedWords(row: BlockedCaller): string {
  const who = row.by_whyb_voice ? "WHYB Voice" : (row.blocked_by ?? "someone no longer on your team");
  const since =
    row.rang === 0 || !row.last_rang_at
      ? "Has not rung since."
      : `Rang ${row.rang === 1 ? "once" : `${row.rang} times`} since, last ${formatIST(row.last_rang_at)}.`;
  return `Stopped by ${who}, ${formatIST(row.blocked_at)}. ${since}`;
}

function StoppedNumber({ session, row, mayWrite }: { session: Session; row: BlockedCaller; mayWrite: boolean }) {
  const again = useAnswerNumberAgain(session);
  const feedback = useActionFeedback(again, {
    errorTitle: "This number is still not answered",
    successToast: "Their calls are answered again.",
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-semibold tabular-nums">{formatPhone(row.phone_e164)}</p>
        <p className="text-meta text-ink-muted [text-wrap:pretty]">{stoppedWords(row)}</p>
      </div>
      <ActionButton variant="secondary-sm" status={feedback.status} disabled={!mayWrite} onClick={() => feedback.run(row.id)}>
        {say("Answer again")}<span className="sr-only"> {formatPhone(row.phone_e164)}</span>
      </ActionButton>
    </li>
  );
}
