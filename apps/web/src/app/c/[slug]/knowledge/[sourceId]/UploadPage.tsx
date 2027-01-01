"use client";

import { BookOpen, Check, ChevronDown, ExternalLink, FileX, ListChecks, Pencil, Phone, RefreshCw, ScrollText, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { IconTile } from "@/components/console/iconTile";
import { CardName, LightBand, LightTile, TintCard } from "@/components/console/lightCards";
import { PageTop } from "@/components/console/pageTop";
import { PageStack } from "@/components/console/panel";
import { PressPill } from "@/components/console/pressPill";
import { SavedTick } from "@/components/console/savedTick";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { TaskSteps } from "@/components/interior/task-steps";
import { FIELD, FIELD_LABEL, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton, formatCount, formatIST } from "@/components/ui";
import { useActAccess, type WriteAccess } from "@/lib/api/hooks";
import {
  drawnPhoto,
  useConfirmUpload,
  useDeleteUpload,
  useKbChunks,
  useKbUpload,
  useKbUploadText,
  useRenameUpload,
  useUploadPhoto,
  type KbUpload,
} from "@/lib/api/kb";
import { useCallsUse } from "@/lib/api/knowledgeReading";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import type { Place } from "@/lib/places";

import { CARD_END, Figure, GoOn, PartHead, TINT_ROWS, WhiteCard } from "../cards";
import { LearnedList } from "../LearnedList";
import { kindWord, sourceLook } from "../SourceCards";
import { CallsAnswer, DigestAbout, DigestCards, FULL_TEXT_BELOW, shownDigest, writtenForLine } from "../SourceDigest";
import { ReadAgain, ReplaceFile, useSourceActions } from "../sourceActions";
import { asksAboutCalls, awaitsConfirmation, fileSize, isMachineRead, isReadCopy, sourceBadge, uploadState, uploadSteps, uploadTone } from "../uploadCopy";

type Back = { href: string; label: string };

export function UploadPage({
  upload,
  back,
  write,
  stale,
  onRemoved,
  onReplaced,
}: {
  upload: KbUpload;
  back: Back;
  write: WriteAccess;
  /** Over the page when a later read of it failed. */
  stale?: ReactNode;
  onRemoved: () => void;
  onReplaced: (next: KbUpload) => void;
}) {
  // Watches itself while it is being read, as its card does.
  const shown = useKbUpload(useClientSession(), upload).data ?? upload;
  const actions = useSourceActions(shown, write.allowed, onRemoved);
  const badge = sourceBadge(shown);
  const look = sourceLook(shown);
  const isLink = shown.source_kind === "url";
  const checking = awaitsConfirmation(shown);
  const steps = uploadSteps(shown);
  return (
    <>
      <PageTop
        back={back}
        title={shown.name}
        mark={<IconTile {...look} className="size-12! rounded-xl!" />}
        status={<StatusPill tone={badge.tone}>{badge.label}</StatusPill>}
        actions={
          <button type="button" className={SECONDARY_BUTTON} disabled={actions.opening} onClick={actions.open}>
            <ExternalLink aria-hidden className="h-4 w-4" />
            {isLink ? "Open the page" : actions.opening ? "Opening…" : "Open the file you sent"}
          </button>
        }
      />
      <PageStack>
        {stale}
        <RestrictionNote reason={write.reason} />
        {checking ? (
          <CheckWords upload={shown} canWrite={write.allowed} onThrown={onRemoved} onOpen={actions.open} />
        ) : (
          <Standing upload={shown} write={write} onReplaced={onReplaced} />
        )}
        {steps ? (
          <TaskSteps
            inline
            size="md"
            steps={steps.steps}
            current={steps.current}
            // Waiting for the owner's look is not work of ours, so nothing turns.
            hold={checking ? "waiting" : undefined}
            label={`Progress of ${shown.name}`}
          />
        ) : null}
        {checking ? null : <WhatItSays upload={shown} />}
        {write.allowed ? <Foot upload={shown} onRemove={actions.askRemove} /> : null}
        {actions.question}
      </PageStack>
    </>
  );
}

/* ------------------------------------------------------------- how it stands, in three tiles */

function Standing({ upload, write, onReplaced }: { upload: KbUpload; write: WriteAccess; onReplaced: (next: KbUpload) => void }) {
  const state = uploadState(upload);
  const isLink = upload.source_kind === "url";
  const learned = upload.facts_count;
  const archived = upload.review_state === "archived";
  const size = fileSize(upload.byte_size);
  const digest = shownDigest(upload);
  const moving = state.working || upload.read_state === "reading";
  return (
    <LightBand light={isLink ? "garden" : "sea"} className="md:grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr]">
      <LightTile className="md:max-lg:col-span-2">
        <CardName icon={sourceLook(upload).icon} place={isLink ? "garden" : "sea"} heading="h2">
          {digest ? "In short" : kindWord(upload)}
        </CardName>
        <div className="mt-3">
          <DigestAbout of={upload} full={FULL_TEXT_BELOW} className={digest ? "text-heading" : undefined} />
          {digest || upload.digest_state ? null : <p className="text-body text-ink-muted">{moving ? state.meaning : "Its words are below."}</p>}
        </div>
        <div data-place={isLink ? "garden" : "sea"} className={`${CARD_END} gap-2!`}>
          {learned > 0 && !moving ? (
            // Every one of them is listed under it.
            <a href={`#${LEARNED_ID}`} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:py-2">
              <Figure tinted count={formatCount(learned)}>
                {isLink ? (learned === 1 ? "part read" : "parts read") : learned === 1 ? "thing learned" : "things learned"}
              </Figure>
            </a>
          ) : null}
          {upload.page_count ? <Figure count={formatCount(upload.page_count)}>{upload.page_count === 1 ? "page" : "pages"}</Figure> : null}
          {size ? <Figure>{size}</Figure> : null}
          {upload.change_detected_at ? <Figure>{`Page changed ${formatIST(upload.change_detected_at)}`}</Figure> : null}
        </div>
      </LightTile>
      {archived ? null : <MissingTile upload={upload} canWrite={write.allowed} onReplaced={onReplaced} />}
      <OnCallsTile upload={upload} canWrite={write.allowed && !archived} />
    </LightBand>
  );
}

/** What we could not read of it, or what to do when it changes, with the two ways to put it right. */
function MissingTile({ upload, canWrite, onReplaced }: { upload: KbUpload; canWrite: boolean; onReplaced: (next: KbUpload) => void }) {
  const state = uploadState(upload);
  const isLink = upload.source_kind === "url";
  const reading = upload.read_state === "reading";
  const broken = state.tone === "stop" || (state.tone === "warn" && upload.is_live);
  // Read in part: the server's own sentence says how much ("We read 18 of 20 pages").
  const partial = !broken && !reading ? upload.read_detail : null;
  const said = broken ? state.meaning : partial;
  const detail = upload.ingest_detail && upload.ingest_detail !== said ? upload.ingest_detail : null;
  const title = broken ? "What went wrong" : partial ? "What is missing" : "If it changes";
  return (
    <LightTile>
      <CardName icon={broken || partial ? FileX : RefreshCw} place="sunrise" heading="h2">
        {title}
      </CardName>
      <p className="mt-3 text-body text-ink [overflow-wrap:anywhere]">
        {said ?? (isLink ? "Read it again, and agents get the new words." : "Send the new one. It takes the place of this one.")}
      </p>
      {detail ? <p className="mt-1 text-body text-ink-muted [overflow-wrap:anywhere]">{detail}</p> : null}
      {canWrite ? (
        <div className={`${CARD_END} gap-2!`}>
          {isReadCopy(upload) && !reading ? <ReadAgain upload={upload} /> : null}
          {isLink ? null : <ReplaceFile upload={upload} onSent={onReplaced} />}
        </div>
      ) : null}
    </LightTile>
  );
}

/** Whether agents may use it on calls, and whether they have it. */
function OnCallsTile({ upload, canWrite }: { upload: KbUpload; canWrite: boolean }) {
  const answer = useCallsUse(useClientSession());
  useActionFeedback(answer, {
    errorTitle: "Your answer was not saved",
    successToast: (_upload, { use }) => (use ? "Agents can use it on calls" : "Kept off calls"),
  });
  const name = useId();
  const state = uploadState(upload);
  const asks = asksAboutCalls(upload) && uploadTone(upload) === "warn";
  // Asked only of what agents have, or would have but for the answer.
  const choosable = upload.calls_use === "no" || (upload.review_state === "approved" && state.tone !== "stop");
  const used = answer.isPending ? answer.variables.use : upload.calls_use !== "no";
  const choice = (use: boolean, words: string) => (
    <PressPill type="radio" name={name} pressed={used === use} disabled={!canWrite || answer.isPending} onPress={() => answer.mutate({ uploadId: upload.id, use })}>
      {words}
    </PressPill>
  );
  return (
    <LightTile>
      <CardName icon={Phone} place="green" heading="h2">
        On calls
      </CardName>
      {asks ? (
        <>
          <p className="mt-3 text-body text-ink">
            {writtenForLine(upload.digest)} <span className="font-semibold">Should agents use it on calls?</span>
          </p>
          {canWrite ? (
            <div className={CARD_END}>
              <CallsAnswer upload={upload} />
            </div>
          ) : null}
        </>
      ) : (
        <>
          {choosable ? (
            <fieldset data-place="green" className="mt-3 flex flex-wrap gap-2 [&_label:not(:has(:checked))]:ring-1 [&_label:not(:has(:checked))]:ring-line">
              <legend className="sr-only">Whether agents use it on calls</legend>
              {choice(true, "Agents use it")}
              {choice(false, "Keep it off calls")}
            </fieldset>
          ) : null}
          <p className={`${choosable ? "mt-auto pt-4" : "mt-3"} text-body text-ink-muted`}>
            {state.tone === "ok" ? "Every agent has it now." : state.tone === "stop" ? "Agents do not have this one." : state.meaning}
          </p>
        </>
      )}
    </LightTile>
  );
}

/* -------------------------------------------------------------------- what we hold of it */

const LEARNED_ID = "what-agents-learned";

function WhatItSays({ upload }: { upload: KbUpload }) {
  const digest = shownDigest(upload);
  const points = digest !== null && digest.points.length > 0;
  const instructions = upload.call_instructions ?? [];
  // A link from the figure over them opens the list as well as landing on it.
  const [learnedOpen, setLearnedOpen] = useState(false);
  useEffect(() => {
    const landed = () => {
      if (window.location.hash === `#${LEARNED_ID}`) setLearnedOpen(true);
    };
    landed();
    window.addEventListener("hashchange", landed);
    return () => window.removeEventListener("hashchange", landed);
  }, []);
  return (
    <section aria-label="What it says">
      <PartHead title="What it says" />
      <div className="space-y-3">
        {digest && points ? <DigestCards digest={digest} /> : null}
        <div className={`grid grid-cols-1 items-start gap-3 ${instructions.length > 0 ? "lg:grid-cols-[1.5fr_1fr]" : ""}`}>
          <div className="min-w-0 space-y-3">
            <EveryWord upload={upload} startOpen={!points} />
            {upload.facts_count > 0 ? (
              <Folding
                id={LEARNED_ID}
                icon={ListChecks}
                place="sea"
                title={upload.source_kind === "url" ? "What we read" : "What agents learned"}
                open={learnedOpen}
                onOpen={setLearnedOpen}
              >
                {upload.source_kind === "url" ? <p className="mb-2 text-meta text-ink-muted">Our copy. Your agents read the page itself.</p> : null}
                <LearnedList sourceId={upload.source_id} total={upload.facts_count} />
              </Folding>
            ) : null}
          </div>
          {instructions.length > 0 ? <ForScripts upload={upload} /> : null}
        </div>
      </div>
    </section>
  );
}

/** A white card whose contents wait behind Show. */
function Folding({
  id,
  icon,
  place,
  title,
  open,
  onOpen,
  children,
}: {
  id?: string;
  icon: LucideIcon;
  place: Place;
  title: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    <WhiteCard
      id={id}
      icon={icon}
      place={place}
      title={title}
      end={
        <button type="button" className={TEXT_ACTION} aria-expanded={open} aria-controls={bodyId} aria-label={`${open ? "Hide" : "Show"}: ${title}`} onClick={() => onOpen(!open)}>
          {open ? "Hide" : "Show"}
          <ChevronDown aria-hidden className={`size-4 shrink-0 ${open ? "rotate-180" : ""}`} />
        </button>
      }
    >
      <div id={bodyId} hidden={!open} className="mt-3">
        {open ? children : null}
      </div>
    </WhiteCard>
  );
}

/** The words we hold, one page or a few paragraphs at a time, so a long menu never arrives as one wall. */
function EveryWord({ upload, startOpen }: { upload: KbUpload; startOpen: boolean }) {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(startOpen);
  const words = useKbUploadText(useClientSession(), open ? upload.id : null, page);
  // Once a reading settles, the new words are fetched in place of the "still reading" it opened on.
  const { refetch } = words;
  const readState = upload.read_state;
  const [seenState, setSeenState] = useState(readState);
  useEffect(() => {
    if (readState === seenState) return;
    setSeenState(readState);
    if (open) void refetch();
  }, [readState, seenState, refetch, open]);
  return (
    <Folding icon={BookOpen} place="garden" title="Every word on it" open={open} onOpen={setOpen}>
      {words.isLoading ? (
        <Skeleton rows={6} label={`Loading the words of ${upload.name}`} />
      ) : words.error || !words.data ? (
        <ProblemNotice what="The words we hold did not load." error={words.error ?? new Error("No answer yet.")} onRetry={() => void words.refetch()} />
      ) : (
        <div className="space-y-4">
          {words.data.note ? <p className="text-meta text-ink-muted">{words.data.note}</p> : null}
          {words.data.sections.length === 0 ? (
            <p className="text-body text-ink-muted">
              {upload.read_state === "reading" ? "Still reading. Words show here in a minute." : "We hold no words for this yet."}
            </p>
          ) : (
            words.data.sections.map((section, index) => (
              <section key={`${words.data.page}-${index}`} aria-label={section.label || undefined}>
                {section.label ? <h4 className="mb-1 text-meta font-semibold text-ink-muted">{section.label}</h4> : null}
                <p className="whitespace-pre-wrap text-body text-ink [overflow-wrap:anywhere]">{section.content}</p>
              </section>
            ))
          )}
          {words.data.pages > 1 ? (
            <nav aria-label="Pages" className="flex items-center justify-between gap-2 border-t border-line pt-3">
              <button type="button" className={SECONDARY_BUTTON} disabled={words.data.page <= 1} onClick={() => setPage(words.data.page - 1)}>
                Back
              </button>
              <span className="text-body tabular-nums text-ink-muted">
                Page {formatCount(words.data.page)} of {formatCount(words.data.pages)}
              </span>
              <button type="button" className={SECONDARY_BUTTON} disabled={words.data.page >= words.data.pages} onClick={() => setPage(words.data.page + 1)}>
                Next
              </button>
            </nav>
          ) : null}
        </div>
      )}
    </Folding>
  );
}

/** Pick the file on a line or a campaign, and Pip follows them when it writes that script. */
export const USED_WHERE = "Pick this file on a line or campaign to use them.";

/**
 * WHAT A FILE TELLS THE AGENT TO DO ON A CALL ("ask whether now is a good time"). Kept out of what the
 * agents look up, because an instruction found only when a caller's question happens to match it is not
 * followed. An agent has no script of its own (D-997): an Inbound line or a campaign does, and Pip reads
 * a picked file's instructions when it writes that one (`first_run/documents.document_words`).
 */
function ForScripts({ upload }: { upload: KbUpload }) {
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const items = upload.call_instructions ?? [];
  return (
    <TintCard icon={ScrollText} place="evening" title="For your scripts">
      <p className="mt-2.5 text-body text-ink-muted">It tells an agent what to do, so it is not kept as facts.</p>
      <ul className={TINT_ROWS} aria-label={`Call instructions in ${upload.name}`}>
        {items.map((item, index) => (
          <li key={`${index}-${item.section ?? ""}`} className="py-2">
            {item.section ? <p className="text-meta font-semibold text-ink-muted">{item.section}</p> : null}
            <p className="whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">{item.text}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-body text-ink">{USED_WHERE}</p>
      <div className={CARD_END}>
        <GoOn href={href(`/c/${slug}/inbound`)}>Open Inbound</GoOn>
        <GoOn href={href(`/c/${slug}/campaigns`)}>Open Campaigns</GoOn>
      </div>
    </TintCard>
  );
}

/* ------------------------------------------------------------- words waiting for the owner */

/**
 * WHAT WE MADE OF THEIR PHOTO OR FILE, FOR THEM TO AGREE WITH OR THROW AWAY. A model that reads a photo
 * returns no confidence, so nothing in the machinery tells a good reading from a fluent one that says
 * ₹260 where the menu says ₹280 (`apps/workers/document_ocr.py`): the only instrument is the person who
 * owns the menu. So the two stand side by side, and no agent says any of it until they have agreed.
 *
 * The words are the same ones the agents are given (`GET /v1/kb/sources/{id}/preview`).
 */
function CheckWords({ upload, canWrite, onThrown, onOpen }: { upload: KbUpload; canWrite: boolean; onThrown: () => void; onOpen: () => void }) {
  const session = useClientSession();
  const chunks = useKbChunks(session, upload.source_id);
  const confirm = useConfirmUpload(session);
  /**
   * Confirming publishes under the client's own name, which a view-as session may not do
   * (`apps/api/kb/uploads.confirm_upload`, `kb.self_approve`); adding, which goes to review, it may.
   */
  const approve = useActAccess(session, "kb:write", "kb.self_approve", "publish what we read under this account's name");
  const confirmFeedback = useActionFeedback(confirm, {
    errorDisplay: "inline",
    successToast: "Confirmed. Your agents get it in a minute.",
  });
  const discard = useDeleteUpload(session, { wasInUse: false });
  const discardFeedback = useActionFeedback(discard, {
    errorDisplay: "inline",
    successToast: `Threw away what we read from ${upload.name}`,
  });
  const [asking, setAsking] = useState(false);
  const photo = upload.source_kind === "image";
  // One line of the board is one line to check.
  const lines = chunks.data?.flatMap((chunk) => chunk.content.split("\n").filter((line) => line.trim() !== "")) ?? [];
  return (
    <>
      <LightBand light="festival" className="md:grid-cols-2">
        <LightTile>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-body font-semibold text-ink">{photo ? "Your photo" : upload.source_kind === "url" ? "Your page" : "Your file"}</h2>
            <button type="button" className={TEXT_ACTION} onClick={onOpen}>
              Open it
              <ExternalLink aria-hidden className="size-4 shrink-0" />
            </button>
          </div>
          <OriginalPicture upload={upload} />
        </LightTile>
        <LightTile>
          <h2 className="text-body font-semibold text-ink">What we read</h2>
          <p className="text-body text-ink-muted">
            {isMachineRead(upload) ? "Check the numbers and the spellings." : "Check it first. Agents wait for your yes."}
          </p>
          <div className="mt-2">
            {chunks.isLoading ? (
              <Skeleton rows={3} />
            ) : chunks.error || !chunks.data ? (
              <ProblemNotice what="What we read did not load." error={chunks.error ?? new Error("No answer yet.")} onRetry={() => void chunks.refetch()} />
            ) : lines.length > 0 ? (
              <ul aria-label="What we read" className="divide-y divide-line">
                {lines.map((line, index) => (
                  <li key={index} className="whitespace-pre-wrap py-2 text-body text-ink [overflow-wrap:anywhere]">
                    {line}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body text-ink-muted">Nothing readable. Send a clearer photo.</p>
            )}
          </div>
          {confirm.error ? (
            <div className="mt-3">
              <ProblemNotice what="That was not confirmed." error={confirm.error} />
            </div>
          ) : null}
          {canWrite ? <RestrictionNote reason={approve.reason} /> : null}
          <div className={`${CARD_END} gap-2.5!`}>
            <ActionButton
              status={confirmFeedback.status}
              pendingLabel="Saving…"
              successLabel="Confirmed"
              // Nothing to agree with until it is on the screen.
              disabled={!approve.allowed || discard.isPending || lines.length === 0}
              title={approve.reason ?? undefined}
              onClick={() => confirm.mutate(upload.id)}
            >
              <Check aria-hidden className="h-4 w-4" />
              Yes, this is right
            </ActionButton>
            {canWrite ? (
              <ActionButton
                variant="secondary"
                disabled={confirm.isPending}
                onClick={() => {
                  discard.reset();
                  setAsking(true);
                }}
              >
                <Trash2 aria-hidden className="h-4 w-4" />
                Throw this away
              </ActionButton>
            ) : null}
          </div>
        </LightTile>
      </LightBand>
      {asking ? (
        <ConfirmDialog
          title={`Throw away what we read from ${upload.name}?`}
          confirmLabel="Throw it away"
          pendingLabel="Removing…"
          status={discardFeedback.status}
          successLabel="Thrown away"
          error={discard.error}
          onCancel={() => setAsking(false)}
          onConfirm={() =>
            discard.mutate(upload.id, {
              onSuccess: () => {
                setAsking(false);
                onThrown();
              },
            })
          }
        >
          <p>We delete it and its file. Agents never see it.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** The photo itself beside the words; where the browser cannot draw it, the file's own card. */
function OriginalPicture({ upload }: { upload: KbUpload }) {
  const drawable = drawnPhoto(upload);
  const photo = useUploadPhoto(useClientSession(), upload.id, drawable);
  const [address, setAddress] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const bytes = photo.data;
  useEffect(() => {
    if (!bytes) return undefined;
    const url = URL.createObjectURL(bytes);
    setAddress(url);
    return () => URL.revokeObjectURL(url);
  }, [bytes]);
  if (drawable && !photo.error && !broken) {
    return (
      <div className="mt-3 grid min-h-52 flex-1 place-items-center overflow-hidden rounded-xl bg-surface-muted">
        {address ? (
          // eslint-disable-next-line @next/next/no-img-element -- bytes already in this page's memory; there is nothing for the image service to fetch
          <img src={address} alt={`What you sent: ${upload.name}`} className="max-h-[34rem] w-full object-contain" onError={() => setBroken(true)} />
        ) : (
          <span role="status" className="text-body text-ink-muted">
            <span className="text-shimmer">Opening your photo…</span>
          </span>
        )}
      </div>
    );
  }
  const { icon, place } = sourceLook(upload);
  return (
    <div className="mt-3 flex items-center gap-3 rounded-xl bg-surface-muted p-4">
      <IconTile icon={icon} place={place} />
      <div className="min-w-0">
        <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{upload.filename ?? upload.name}</p>
        <p className="text-body text-ink-muted">Open it to compare the two.</p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- its name, and the end of it */

function Foot({ upload, onRemove }: { upload: KbUpload; onRemove: () => void }) {
  const session = useClientSession();
  const rename = useRenameUpload(session);
  const feedback = useActionFeedback(rename, { errorDisplay: "inline" });
  const [renaming, setRenaming] = useState(false);
  const [renamedAt, setRenamedAt] = useState(0);
  const opener = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !renaming) opener.current?.focus();
    was.current = renaming;
  }, [renaming]);
  if (renaming) {
    return (
      <RenameForm
        upload={upload}
        rename={rename}
        status={feedback.status}
        onDone={(saved) => {
          if (saved) setRenamedAt(Date.now());
          setRenaming(false);
        }}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <button
        ref={opener}
        type="button"
        className={SECONDARY_BUTTON}
        onClick={() => {
          rename.reset();
          setRenaming(true);
        }}
      >
        <Pencil aria-hidden className="h-4 w-4" />
        Rename
      </button>
      <button type="button" className={`${SECONDARY_BUTTON} text-danger!`} onClick={onRemove}>
        <Trash2 aria-hidden className="h-4 w-4" />
        Remove
      </button>
      <SavedTick at={renamedAt} label="Renamed" />
      <p className="text-body text-ink-muted">If removed, agents stop using it and we delete our copy.</p>
    </div>
  );
}

function RenameForm({
  upload,
  rename,
  status,
  onDone,
}: {
  upload: KbUpload;
  rename: ReturnType<typeof useRenameUpload>;
  status: ReturnType<typeof useActionFeedback>["status"];
  onDone: (saved: boolean) => void;
}) {
  const [name, setName] = useState(upload.name);
  const box = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => box.current?.select(), []);
  const cleaned = name.trim();
  const valid = cleaned.length >= 2 && cleaned.length <= 120;
  useUnsavedGuard(cleaned !== upload.name);
  return (
    <form
      className="max-w-xl space-y-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && cleaned !== upload.name && !rename.isPending) {
          rename.mutate({ uploadId: upload.id, name: cleaned }, { onSuccess: () => onDone(true) });
        }
      }}
    >
      <label htmlFor={id} className={FIELD_LABEL}>
        New name
      </label>
      <input ref={box} id={id} readOnly={rename.isPending} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} className={FIELD} />
      {rename.error ? <ProblemNotice what="Could not save that name." error={rename.error} /> : null}
      <div className="flex gap-2">
        <ActionButton type="submit" status={status} pendingLabel="Saving…" successLabel="Saved" disabled={!valid || cleaned === upload.name}>
          Save name
        </ActionButton>
        <ActionButton variant="secondary" disabled={rename.isPending} onClick={() => onDone(false)}>
          Cancel
        </ActionButton>
      </div>
    </form>
  );
}
