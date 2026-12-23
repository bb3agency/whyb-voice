"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useDraftHold } from "@/components/draftHold";
import { PageTop } from "@/components/console/pageTop";
import { InOrder, PageColumns, PageStack, Panel } from "@/components/console/panel";
import { QuestionsToAnswer } from "@/components/improvement/QuestionsToAnswer";
import { Tabs } from "@/components/interior/tabs";
import { PRIMARY_BUTTON, ProblemNotice, formatCount, formatCountOf } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { useKbNotes } from "@/lib/api/kb";
import { isTeachingBusy, useOpenTeaching } from "@/lib/api/teach";
import { QUESTION_PARAM, useTeachQuestions } from "@/lib/api/teachQuestions";
import { UnsavedRegistry } from "@/lib/useUnsavedGuard";

import { AddArea } from "./AddArea";
import { HowTheySpeak } from "./HowTheySpeak";
import { ANCHORS, WhatItKnows } from "./WhatItKnows";
import { StaffCurationSwitch } from "./permissions";

/**
 * "What your agents know" (D-874): the business's knowledge (FLOWS §7), shared by every
 * agent of the business (D-689). The route keeps its old path, `/c/{slug}/knowledge`, so
 * every link, bookmark and copilot route that names it still lands here.
 *
 * One place to teach (write it, send a file, save a link), beside three views: everything
 * the agents were given, grouped by kind with each item's plain status; the questions they
 * need answered (D-893), the same list as an agent's Training tab, account-wide; and How they
 * speak (D-996), the training every agent is given, which Pip writes from the owner's words
 * and everything on this page. A link with `?question=pricing` opens the questions on that
 * question; `?tab=training` opens Company training.
 *
 * The screen renders no `<h1>`: the shell prints the page title from the nav list.
 *
 * Adding is `kb:write`: the owner, `staff` whose owner switched curation on
 * (`apps/api/kb/curation.py`; `/v1/me` reports the effective set), and a view-as operator,
 * whose additions wait for review. Anyone else gets the reason in place of the form.
 */
/** `?tab=training`: Company training, the training every agent is given (D-996). Named for
 * what it holds, the business and how its agents speak (founder, 24 Nov 2026). */
export const TRAINING_TAB = "training";
/** The tab's earlier name, still opened by links made before the rename. */
const SPEAK_TAB = "speak";

export function KnowledgeScreen() {
  const session = useClientSession();
  const notes = useKbNotes(session);
  const questions = useTeachQuestions(session);
  const params = useSearchParams();
  const [focus, setFocus] = useState(params.get(QUESTION_PARAM));

  /**
   * TEACHING IS `kb:write` AND NOTHING ELSE. Reading what an agent knows is `agents:read`
   * and stays open, which is the other half of "view as client": support can see what the
   * agents were given while they are asked about it.
   */
  const write = useWriteAccess(session, "kb:write", "teach your agents on this account");

  /**
   * THE OWNER'S SWITCH: may this account's `staff` members add things here at all.
   * Reading it is `org:read`; changing it is `org:manage`, so this disables the control for
   * everyone else, including a view-as operator (D-22).
   */
  const curationWrite = useWriteAccess(session, "org:manage", "change who may add things here");

  const [tab, show] = useState(
    focus !== null || params.get("tab") === "questions"
      ? "questions"
      : params.get("tab") === TRAINING_TAB || params.get("tab") === SPEAK_TAB
        ? TRAINING_TAB
        : "knows",
  );
  // In the address too, so a reload, and Back from a call or a file, open the same tab.
  const setTab = (next: string) => {
    show(next);
    const query = new URLSearchParams(window.location.search);
    query.delete(QUESTION_PARAM);
    if (next === "knows") query.delete("tab");
    else query.set("tab", next);
    const search = query.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
  };

  // On a phone the card is a screen tall and stands before the tabs, so there it is one button
  // until it is wanted; a teaching waiting to be checked opens it.
  const teaching = useOpenTeaching(session).data?.status;
  const [teachPressed, setTeachPressed] = useState(false);
  const mustOpen = teaching === "ready" || isTeachingBusy(teaching) || write.reason !== null;
  const teachOpen = teachPressed || mustOpen;
  const opener = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (teachPressed) card.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    else if (closed.current) opener.current?.focus();
  }, [teachPressed]);

  const { registry, hold, question } = useDraftHold();
  // A file sent from the card lands in What they know, whichever tab is open.
  const showFiles = () => {
    const open = () => {
      setTab("knows");
      requestAnimationFrame(() =>
        document.getElementById(ANCHORS.files)?.scrollIntoView({ block: "start", behavior: "smooth" }),
      );
    };
    if (tab === "knows") open();
    else hold(open);
  };

  // A count only from a read that answered: while it is out or after it failed, the tab
  // says nothing about how many there are, and its panel says why.
  const open =
    questions.isSuccess && questions.data.open_count > 0 ? questions.data.open_count : null;

  return (
    <>
      <PageTop
        summary={
          <>
            What your agents tell callers. All agents share it.
            {open ? (
              <>
                {" "}
                <b>{formatCountOf(open, "question")}</b> {open === 1 ? "needs" : "need"} an answer.
              </>
            ) : null}
          </>
        }
      />
      <PageStack>
        {notes.error ? (
          <Panel>
            <ProblemNotice
              what="Your notes did not load."
              error={notes.error}
              onRetry={() => notes.refetch()}
            />
          </Panel>
        ) : null}

        {/* The way to teach stays beside what is known on a wide screen and comes first on a phone. */}
        <PageColumns
          mixed
          stickySide
          side={
            <>
              <InOrder place={1}>
                {teachOpen ? null : (
                  <button
                    ref={opener}
                    type="button"
                    className={`${PRIMARY_BUTTON} w-full @4xl:hidden`}
                    onClick={() => setTeachPressed(true)}
                  >
                    Add something they should know
                  </button>
                )}
                <div ref={card} className={teachOpen ? "[--fold:inline-flex] @4xl:[--fold:none]" : "@max-4xl:hidden"}>
                  <AddArea
                    allowed={write.allowed}
                    reason={write.reason}
                    onShowList={showFiles}
                    onClose={
                      mustOpen
                        ? undefined
                        : () => {
                            closed.current = true;
                            setTeachPressed(false);
                          }
                    }
                  />
                </div>
              </InOrder>
              <InOrder place={3}>
                <Panel>
                  <StaffCurationSwitch write={curationWrite} />
                </Panel>
              </InOrder>
            </>
          }
        >
          <InOrder place={2}>
            <UnsavedRegistry.Provider value={registry}>
              <Tabs
                label="What your agents know"
                items={[
                  { value: "knows", label: "What they know" },
                  {
                    value: "questions",
                    label: open
                      ? `Questions to answer · ${formatCount(open)}`
                      : "Questions to answer",
                  },
                  { value: TRAINING_TAB, label: "Company training" },
                ]}
                value={tab}
                onValueChange={setTab}
                panelClassName="pt-5"
                renderPanel={(current) =>
                  current === "questions" ? (
                    <QuestionsToAnswer focus={focus} counted={false} />
                  ) : current === TRAINING_TAB ? (
                    <HowTheySpeak />
                  ) : (
                    <>
                    {/* The panels below are headed one level down. */}
                    <h2 className="sr-only">What they know</h2>
                    <WhatItKnows
                      canWrite={write.allowed}
                      notes={notes}
                      onAnswerQuestions={(key) => {
                        // A key the list does not hold read "That question is already answered" on a
                        // list nobody had answered: open the first question instead. While the list
                        // is unread the key stands; the questions view says why it is not shown.
                        if (questions.isSuccess && !questions.data.items.some((q) => q.key === key)) {
                          setFocus(questions.data.items[0]?.key ?? null);
                        } else {
                          setFocus(key);
                        }
                        setTab("questions");
                      }}
                    />
                    </>
                  )
                }
              />
            </UnsavedRegistry.Provider>
            {question}
          </InOrder>
        </PageColumns>
      </PageStack>
    </>
  );
}
