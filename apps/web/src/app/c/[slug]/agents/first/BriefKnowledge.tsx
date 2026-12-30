"use client";

import { useEffect, useId, useRef, useState, type ComponentType } from "react";
import { FileUp, Globe, PencilLine, RotateCcw } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { FieldMessage } from "@/components/formValidation";
import { PART, STAGE_FIELD } from "@/components/onboarding/stage";
import { FIELD, FIELD_LABEL, ProblemNotice } from "@/components/ui";
import { Why } from "@/components/why";
import type { FirstRun } from "@/lib/api/firstRun";
import { useAddSite, useReadSite, useRemoveSite, webAddress, type SiteOut } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import { useAddFact, useKnows, useRemoveFact, type Fact } from "@/lib/api/teach";
import { siteLine, stillReadingLine } from "@/lib/firstAgent";
import { FACT_MAX_CHARS } from "@/lib/textLimits";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import {
  BriefFileDrop,
  CHIP,
  ChipRemove,
  DocumentChips,
  DocumentNotices,
  FILES_FULL,
  RemovedLine,
  StateIcon,
  useBriefDocuments,
} from "./BriefDocuments";
import { ANSWER_BOX } from "./QuestionAnswers";

type Way = "site" | "file" | "note";

/** What was typed here and not yet sent. */
export interface KnowledgeDraft {
  address: string;
  note: string;
}
export const NO_DRAFT: KnowledgeDraft = { address: "", note: "" };
/** The screen's own copy, changed whole or from what it holds. */
export type HoldKnowledgeDraft = (next: KnowledgeDraft | ((held: KnowledgeDraft) => KnowledgeDraft)) => void;

const WAYS: readonly { way: Way; label: string; icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }> }[] = [
  { way: "site", label: "Website", icon: Globe },
  { way: "file", label: "File or photo", icon: FileUp },
  { way: "note", label: "Type it", icon: PencilLine },
];

/** Notes shown as chips; an account that has many reads the rest on its own page. */
const NOTES_SHOWN = 4;

/**
 * WHAT IT SHOULD KNOW, on the first card (D-1351): a website, files and a typed note, all of them
 * ordinary knowledge every agent of the business uses. A note is a fact, by the route the Knowledge
 * page types them with.
 *
 * Nothing here holds Continue, so what is typed and not sent is sent by it (`sendTyped`), and what
 * cannot be sent as it stands waits in the draft the screen keeps.
 */
export function useBriefKnowledge(run: FirstRun, draft: KnowledgeDraft, onDraft?: HoldKnowledgeDraft) {
  const session = useClientSession();
  const [way, setWay] = useState<Way | null>(draft.address ? "site" : draft.note ? "note" : null);
  const [address, setAddress] = useState(draft.address);
  const [note, setNote] = useState(draft.note);
  const [addressRefused, setAddressRefused] = useState(false);
  /** A way was opened by a press here, so its box takes the cursor; one open on arrival does not. */
  const pressed = useRef(false);
  const files = useBriefDocuments(run, { open: way === "file", show: () => setWay("file") });
  const knows = useKnows(session);

  // Each is drawn beside its own control; once the step has gone its refusal is a toast.
  const addSite = useAddSite(session);
  const addSiteFeedback = useActionFeedback(addSite, { errorDisplay: "inline", errorTitle: "Your website was not added" });
  const readSite = useReadSite(session);
  useActionFeedback(readSite, { errorDisplay: "inline" });
  const removeSite = useRemoveSite(session);
  useActionFeedback(removeSite, { errorDisplay: "inline" });
  const addNote = useAddFact(session);
  const addNoteFeedback = useActionFeedback(addNote, { errorDisplay: "inline", errorTitle: "Could not save your note" });
  const removeNote = useRemoveFact(session);
  useActionFeedback(removeNote, { errorDisplay: "inline" });

  const leaving = useRef(NO_DRAFT);
  // One on its way is kept too, and let go of once it has landed: Continue leaves before that, and
  // a refusal would otherwise take the owner's words with it.
  leaving.current = { address, note };
  useEffect(() => () => onDraft?.(leaving.current), [onDraft]);
  useUnsavedGuard(address.trim() !== "" || note.trim() !== "");

  const [removed, setRemoved] = useState<{ name: string; back: () => void } | null>(null);
  const { ref: removedLine, arrive } = useArrivalFocus<HTMLParagraphElement>();
  const gone = (name: string, back: () => void) => {
    setRemoved({ name, back });
    arrive();
  };

  const readAddress = () => {
    const url = webAddress(address);
    setAddressRefused(url === null);
    if (url === null || addSite.isPending) return;
    setRemoved(null);
    addSite.mutateAsync({ url }).then(
      () => {
        setAddress("");
        onDraft?.((held) => (held.address === address ? { ...held, address: "" } : held));
      },
      // Said by its feedback.
      () => undefined,
    );
  };
  const saveNote = () => {
    const text = note.trim();
    if (text === "" || addNote.isPending) return;
    setRemoved(null);
    addNote.mutateAsync({ text, question: null, pinned: false }).then(
      () => {
        setNote("");
        onDraft?.((held) => (held.note === note ? { ...held, note: "" } : held));
      },
      () => undefined,
    );
  };

  return {
    run,
    files,
    way,
    pressed,
    pick: (next: Way) => {
      pressed.current = true;
      setWay((now) => (now === next ? null : next));
    },
    address,
    setAddress: (typed: string) => {
      setAddress(typed);
      setAddressRefused(false);
      // The refusal was about the address before this one.
      if (addSite.error) addSite.reset();
    },
    addressRefused,
    readAddress,
    addSite,
    addSiteFeedback,
    note,
    setNote: (typed: string) => {
      setNote(typed);
      if (addNote.error) addNote.reset();
    },
    saveNote,
    addNote,
    addNoteFeedback,
    readSite,
    removeSite,
    removeNote,
    knows,
    removed,
    removedLine,
    dropSite: (site: SiteOut) =>
      removeSite.mutate(site.id, {
        onSuccess: () =>
          gone(site.host, () => addSite.mutate({ url: site.home_url }, { onSuccess: () => setRemoved(null) })),
      }),
    dropNote: (fact: Fact) =>
      removeNote.mutate(fact.id, {
        onSuccess: () =>
          gone("your note", () =>
            addNote.mutate({ text: fact.text, question: null, pinned: false }, { onSuccess: () => setRemoved(null) }),
          ),
      }),
    /** Continue was pressed: what is typed here goes with it. */
    sendTyped: () => {
      if (address.trim() !== "" && webAddress(address) !== null) readAddress();
      saveNote();
    },
  };
}

type Knowledge = ReturnType<typeof useBriefKnowledge>;

/** A way in: its icon over its name, the three as wide as each other. */
const WAY =
  "press flex min-h-[4.25rem] min-w-0 flex-col items-start gap-1.5 rounded-2xl bg-app p-3 text-left text-sm leading-5 font-emphasis text-ink ring-1 ring-line transition-[background-color,box-shadow] duration-(--duration-fast) not-disabled:hover:ring-ink-faint aria-expanded:bg-brand-soft aria-expanded:ring-brand focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-brand disabled:cursor-default disabled:text-ink-muted sm:min-h-12 sm:flex-row sm:items-center sm:gap-2.5 sm:px-4";

export function BriefKnowledge({ knowledge }: { knowledge: Knowledge }) {
  const { run, files, way } = knowledge;
  const titleId = useId();
  const panelId = useId();
  const sites = run.websites ?? [];
  const reading = stillReadingLine({
    websites: sites.filter((site) => site.state === "reading").length,
    files: run.documents.filter((document) => document.state === "reading").length,
  });
  return (
    <section aria-labelledby={titleId}>
      <div className="mb-3">
        <div className="flex items-baseline gap-2">
          <h3 id={titleId} className={PART}>
            Tell it more about your business
          </h3>
          <span className="text-meta text-ink-muted">Optional</span>
        </div>
        <p className="mt-0.5 text-meta text-pretty text-ink-muted">Its answers and script are written from what you add.</p>
      </div>
      <div role="group" aria-labelledby={titleId} className="grid grid-cols-3 gap-2">
        {WAYS.map(({ way: one, label, icon: Icon }) => (
          <button
            key={one}
            type="button"
            className={WAY}
            aria-expanded={way === one}
            aria-controls={panelId}
            // Why is said under the files.
            disabled={one === "file" && files.full}
            onClick={() => knowledge.pick(one)}
          >
            <Icon aria-hidden className="size-4.5 shrink-0 text-brand-strong" />
            {label}
          </button>
        ))}
      </div>
      <div id={panelId} className="mt-3 empty:hidden">
        {way === "site" ? <WebsiteForm knowledge={knowledge} /> : null}
        <BriefFileDrop files={files} />
        {way === "note" ? <NoteForm knowledge={knowledge} /> : null}
      </div>
      <Given knowledge={knowledge} />
      {reading ? (
        <p role="status" className="mt-2 text-meta text-ink-muted">
          {reading}
        </p>
      ) : null}
    </section>
  );
}

/** The step is a form of its own, so a way in it cannot be one: Enter is read here. */
function WebsiteForm({ knowledge }: { knowledge: Knowledge }) {
  const { address, addressRefused, addSite, addSiteFeedback, pressed } = knowledge;
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (pressed.current) box.current?.focus();
  }, [pressed]);
  const read = () => {
    knowledge.readAddress();
    if (webAddress(address) === null) box.current?.focus();
  };
  return (
    <div className="stage-in">
      <label htmlFor={id} className={FIELD_LABEL}>
        Your website address
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          ref={box}
          id={id}
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="url"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="yourshop.in"
          value={address}
          readOnly={addSite.isPending}
          aria-invalid={addressRefused || undefined}
          aria-describedby={addressRefused ? `${id}-problem` : undefined}
          onChange={(event) => knowledge.setAddress(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            read();
          }}
          className={`${FIELD} mt-0! min-w-0 flex-1 ${STAGE_FIELD}`}
        />
        <ActionButton
          variant="secondary"
          className="min-h-12 shrink-0"
          status={addSiteFeedback.status === "success" ? "idle" : addSiteFeedback.status}
          pendingLabel="Starting…"
          onClick={read}
        >
          Read it
        </ActionButton>
      </div>
      {addressRefused ? <FieldMessage id={`${id}-problem`}>Enter a web address, like yourshop.in.</FieldMessage> : null}
      {addSite.error ? (
        <div className="mt-2">
          <ProblemNotice what="Could not read that website." error={addSite.error} />
        </div>
      ) : null}
      <p className="mt-1 text-meta text-ink-muted">
        <Why inline label="Which pages?">
          The main ones: services, prices, contact, questions and rules. They also go into Knowledge, so every agent can
          use them.
        </Why>
      </p>
    </div>
  );
}

function NoteForm({ knowledge }: { knowledge: Knowledge }) {
  const { note, addNote, addNoteFeedback, pressed } = knowledge;
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (pressed.current) box.current?.focus();
  }, [pressed]);
  return (
    <div className="stage-in">
      <label htmlFor={id} className={FIELD_LABEL}>
        Your note
      </label>
      <textarea
        ref={box}
        id={id}
        rows={3}
        maxLength={FACT_MAX_CHARS}
        placeholder="Parking is free. We close at 6 on Saturday."
        value={note}
        readOnly={addNote.isPending}
        onChange={(event) => knowledge.setNote(event.target.value)}
        className={`${ANSWER_BOX} mt-1.5! min-h-26!`}
      />
      <div className="mt-2">
        <ActionButton
          variant="secondary"
          className="min-h-11"
          status={addNoteFeedback.status}
          pendingLabel="Saving…"
          successLabel="Saved"
          disabled={note.trim() === "" && addNoteFeedback.status === "idle"}
          onClick={knowledge.saveNote}
        >
          Save note
        </ActionButton>
      </div>
      {addNote.error ? (
        <div className="mt-2">
          <ProblemNotice what="Your note was not saved." error={addNote.error} />
        </div>
      ) : null}
    </div>
  );
}

/** Everything given so far, one chip each, and what is said of it. */
function Given({ knowledge }: { knowledge: Knowledge }) {
  const { run, files, knows, removed, readSite, removeSite, removeNote, addSite, addNote } = knowledge;
  const sites = run.websites ?? [];
  // A pinned fact, a rule or an answer to a question was not typed here.
  const notes = knows.data?.facts.filter((fact) => !fact.pinned && !fact.is_rule && !fact.question) ?? [];
  const chips = sites.length + run.documents.length + notes.length > 0 || files.sending !== null;
  return (
    // The scroll margin is the height of the bar a phone pins over the foot of the step.
    <div ref={files.list} className="mt-3 scroll-mb-44 space-y-2 empty:hidden lg:scroll-mb-28">
      {chips ? (
        <ul aria-label="Added so far" className="flex flex-wrap items-start gap-1.5">
          {sites.map((site) => (
            <SiteChip
              key={site.id}
              site={site}
              busy={removeSite.isPending || readSite.isPending}
              onRemove={() => knowledge.dropSite(site)}
              onReadAgain={() => readSite.mutate({ id: site.id, more: false })}
            />
          ))}
          <DocumentChips files={files} />
          {notes.slice(0, NOTES_SHOWN).map((fact) => (
            <li key={fact.id} className={`${CHIP} bg-app pr-1`}>
              <StateIcon state="read" />
              <div className="min-w-0">
                <p title={fact.text} className="max-w-42 truncate text-meta font-emphasis text-ink">
                  {fact.text}
                </p>
                <p className="text-meta text-ink-muted">Your note. Saved.</p>
              </div>
              <ChipRemove
                name={`note: ${fact.text.slice(0, 40)}`}
                busy={removeNote.isPending}
                onRemove={() => knowledge.dropNote(fact)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {notes.length > NOTES_SHOWN ? (
        <p className="px-1 text-meta text-ink-muted">{notes.length - NOTES_SHOWN} more under Knowledge.</p>
      ) : null}
      {files.full ? <p className="px-1 text-meta text-ink-muted">{FILES_FULL}</p> : null}
      <DocumentNotices files={files} />
      {removed ? (
        <RemovedLine
          name={removed.name}
          line={knowledge.removedLine}
          pending={addSite.isPending || addNote.isPending}
          onUndo={removed.back}
        />
      ) : null}
      {knows.error && !knows.data ? (
        <ProblemNotice what="Your notes did not load." error={knows.error} onRetry={() => void knows.refetch()} />
      ) : null}
      {readSite.error ? <ProblemNotice what="It was not read again." error={readSite.error} /> : null}
      {removeSite.error ? <ProblemNotice what="It was not removed." error={removeSite.error} /> : null}
      {removeNote.error ? <ProblemNotice what="Your note was not removed." error={removeNote.error} /> : null}
    </div>
  );
}

function SiteChip({
  site,
  busy,
  onRemove,
  onReadAgain,
}: {
  site: SiteOut;
  busy: boolean;
  onRemove: () => void;
  onReadAgain: () => void;
}) {
  const failed = site.state === "failed";
  return (
    <li className={`${CHIP} pr-1 ${failed ? "bg-warn-soft" : "bg-app"}`}>
      <StateIcon state={site.state === "ready" ? "read" : site.state} />
      <div className="min-w-0">
        <p title={site.host} className="max-w-42 truncate text-meta font-emphasis text-ink">
          {site.host}
        </p>
        <p role={failed ? "alert" : "status"} className={`text-meta tabular-nums ${failed ? "text-ink" : "text-ink-muted"}`}>
          {siteLine(site)}
        </p>
        {failed && site.detail ? <Why label="Details">{site.detail}</Why> : null}
        {failed ? (
          <button
            type="button"
            className={`${TEXT_ACTION_SM} -ml-2 aria-disabled:cursor-progress`}
            aria-disabled={busy || undefined}
            onClick={() => (busy ? undefined : onReadAgain())}
          >
            <RotateCcw aria-hidden className="h-3.5 w-3.5" />
            Read again
          </button>
        ) : null}
      </div>
      <ChipRemove name={site.host} busy={busy} onRemove={onRemove} />
    </li>
  );
}
