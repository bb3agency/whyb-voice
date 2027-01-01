"use client";

/**
 * ONE OF PIP'S FIXES, OPENED: what the script said and says, where, the calls that showed the
 * mistake, and putting it back. A put-back takes this fix's lines alone, so what changed since stays;
 * when other fixes changed the same lines, the confirm names them (`improve_fixes.put_back`).
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowDown, ChevronDown, ChevronRight, PhoneCall, Undo2 } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton, formatCount, formatIST } from "@/components/ui";
import { holderVersionsHref, useFix, usePutFixBack, type FixDetail, type FixPlace } from "@/lib/api/accountImprove";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { scriptLang } from "@/lib/languageNames";

import { BeforeSince } from "./PipFixed";

export function FixDrawer({ slug, kind, onClose }: { slug: string; kind: string; onClose: () => void }) {
  const { session } = useClientRealm();
  const fix = useFix(session, kind);
  const [asking, setAsking] = useState<FixPlace | null>(null);
  const places = fix.data?.places ?? [];
  const only = places.length === 1 && canGoBack(places[0]!) ? places[0]! : null;
  return (
    <>
      <Drawer
        open
        onClose={onClose}
        dirty={false}
        initialFocus="container"
        title={fix.data?.fix.title ?? `${ASSISTANT_NAME}'s fix`}
        description={fix.data?.fix.label}
        footer={
          <>
            {only ? (
              <button type="button" className={`${SECONDARY_BUTTON} sm:mr-auto`} onClick={() => setAsking(only)}>
                <Undo2 aria-hidden className="size-4" />
                Put it back
              </button>
            ) : null}
            <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        {fix.isLoading ? (
          <Skeleton rows={4} label="Opening the fix" />
        ) : !fix.data ? (
          <ProblemNotice what="This fix did not load." error={fix.error} onRetry={() => void fix.refetch()} />
        ) : (
          <div className="space-y-5">
            <div data-place="evening" className="rounded-[1.125rem] bg-(--place-tint) p-4">
              <BeforeSince fix={fix.data.fix} />
            </div>
            {places.map((place) => (
              <PlaceOfFix key={`${place.kind}-${place.id}`} slug={slug} place={place} onPutBack={only ? null : () => setAsking(place)} />
            ))}
            <CallsToHear slug={slug} calls={fix.data.calls} />
          </div>
        )}
      </Drawer>
      {asking ? <PutBackDialog kind={kind} place={asking} onClose={() => setAsking(null)} onDone={onClose} /> : null}
    </>
  );
}

const canGoBack = (place: FixPlace): boolean => place.put_back !== null && place.may_put_back;

function PlaceOfFix({ slug, place, onPutBack }: { slug: string; place: FixPlace; onPutBack: (() => void) | null }) {
  const { href } = useClientRealm();
  return (
    <section aria-label={place.name} className="space-y-3">
      {place.rule !== null ? <Said heading="Now it follows this" words={place.rule} now /> : null}
      {place.lines.map((line) => (
        <div key={`${line.where}-${line.before}-${line.after}`} className="space-y-2">
          {line.before !== null ? <Said heading="It used to say" words={line.before} /> : null}
          {line.before !== null && line.after !== null ? <ArrowDown aria-hidden className="mx-auto size-4 text-ink-faint" /> : null}
          {line.after !== null ? <Said heading="Now it says" words={line.after} now /> : null}
          <p className="text-meta text-ink-muted">
            {place.name}, {line.where}
          </p>
        </div>
      ))}
      {place.lines.length === 0 ? (
        <p className="text-meta text-ink-muted">
          {place.name}, {formatIST(place.at)}
        </p>
      ) : null}
      {onPutBack && canGoBack(place) ? (
        <button type="button" className={SECONDARY_BUTTON} aria-label={`Put it back: ${place.name}`} onClick={onPutBack}>
          <Undo2 aria-hidden className="size-4" />
          Put it back
        </button>
      ) : null}
      {place.put_back === null && place.kind !== "agent" ? (
        <Link href={href(holderVersionsHref(slug, { kind: place.kind, id: place.id }))} className={`${TEXT_ACTION} -mx-2`}>
          Open its earlier versions
        </Link>
      ) : null}
    </section>
  );
}

function Said({ heading, words, now = false }: { heading: string; words: string; now?: boolean }) {
  return now ? (
    <div data-place="green" className="rounded-[0.9375rem] bg-(--place-tint) p-4">
      <p className="text-meta font-semibold text-(--place)">{heading}</p>
      <p lang={scriptLang(words)} className="mt-1 text-body text-ink [overflow-wrap:anywhere]">
        {words}
      </p>
    </div>
  ) : (
    <div className="rounded-[0.9375rem] bg-app p-4">
      <p className="text-meta text-ink-muted">{heading}</p>
      <del lang={scriptLang(words)} className="mt-1 block text-body text-ink-muted decoration-ink-faint [overflow-wrap:anywhere]">
        {words}
      </del>
    </div>
  );
}

function CallsToHear({ slug, calls }: { slug: string; calls: FixDetail["calls"] }) {
  const { session, href } = useClientRealm();
  const [open, setOpen] = useState(false);
  const mayHear = useMe(session).data?.permissions.includes("calls:read");
  if (calls.length === 0 || !mayHear) return null;
  const Turn = open ? ChevronDown : ChevronRight;
  return (
    <div className="rounded-[0.9375rem] border border-line">
      <button
        type="button"
        aria-expanded={open}
        className="press flex w-full items-center gap-3 px-4 py-3 text-left text-body font-semibold text-ink touch:min-h-11"
        onClick={() => setOpen(!open)}
      >
        <PhoneCall aria-hidden className="size-4.5 text-brand-strong" />
        <span className="flex-1">{calls.length === 1 ? "Hear the call" : `Hear the ${formatCount(calls.length)} calls`}</span>
        <Turn aria-hidden className="size-4 text-ink-faint" />
      </button>
      {open ? (
        <ul className="divide-y divide-line border-t border-line" aria-label="Calls that showed it">
          {calls.map((call) => (
            <li key={call.id}>
              <Link href={href(`/c/${slug}/calls/${encodeURIComponent(call.id)}`)} className="press flex items-center gap-3 px-4 py-2.5 text-body text-ink hover:bg-app touch:min-h-11">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {call.name ?? "A caller"}
                  {call.since_fix ? <span className="block text-meta text-ink-muted">After the fix</span> : null}
                </span>
                <span className="shrink-0 text-meta text-ink-muted tabular-nums">{formatIST(call.at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function PutBackDialog({ kind, place, onClose, onDone }: { kind: string; place: FixPlace; onClose: () => void; onDone: () => void }) {
  const { session } = useClientRealm();
  const putBack = usePutFixBack(session, kind);
  const feedback = useActionFeedback(putBack, { errorDisplay: "inline", successToast: "Put back" });
  const back = place.put_back;
  const { isSuccess } = putBack;
  // Nothing is left of the fix to show once it is back.
  useEffect(() => {
    if (isSuccess) onDone();
  }, [isSuccess, onDone]);
  if (!back) return null;
  return (
    <ConfirmDialog
      title={`Put it back in ${place.name}?`}
      confirmLabel="Put it back"
      pendingLabel="Putting it back…"
      tone="primary"
      status={feedback.status}
      error={putBack.error}
      onCancel={onClose}
      onConfirm={() => feedback.run({ kind: place.kind, id: place.id, expects: back.expects })}
    >
      {place.rule !== null ? (
        <p>The agent stops following this rule. Nothing else changes.</p>
      ) : (
        <p>Only the lines of this fix go back. Everything changed since stays.</p>
      )}
      {back.also.length > 0 ? <p>This goes back too: {back.also.join(", ")}.</p> : null}
    </ConfirmDialog>
  );
}
