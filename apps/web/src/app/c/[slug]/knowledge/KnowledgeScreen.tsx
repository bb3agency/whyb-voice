"use client";

import { useSearchParams } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";

import { TabCount } from "@/components/console/tabCount";
import { useDraftHold } from "@/components/draftHold";
import { PageTop } from "@/components/console/pageTop";
import { PageStack } from "@/components/console/panel";
import { QuestionsPage } from "@/components/improvement/QuestionsPage";
import { PLACE_TAB_ON, Tabs } from "@/components/interior/tabs";
import { PRIMARY_BUTTON } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { isTeachingBusy, useOpenTeaching } from "@/lib/api/teach";
import { QUESTION_PARAM, useTeachQuestions } from "@/lib/api/teachQuestions";
import { useOwnWords } from "@/lib/api/ownWords";
import { clientNavigation, inAccountWords } from "@/lib/clientNav";
import { placeLinks } from "@/lib/placeTabs";
import { UnsavedRegistry } from "@/lib/useUnsavedGuard";

import { CampaignTop } from "../campaigns/CampaignTop";
import { AddArea } from "./AddArea";
import type { TeachWay } from "./FirstDay";
import { HowTheySpeak } from "./HowTheySpeak";
import { WhatItKnows } from "./WhatItKnows";
import { ANCHORS } from "./tally";

/**
 * "Knowledge" (D-874): the business's knowledge (FLOWS §7), shared by every
 * agent of the business (D-689). The route keeps its old path, `/c/{slug}/knowledge`, so
 * every link, bookmark and copilot route that names it still lands here.
 *
 * One button to teach (write it, send a file, give a website), over three views: everything
 * the agents were given; the questions they need answered (D-893); and the training every agent is given
 * (D-996), which Pip writes from the owner's words and everything on this page. One file or website opens
 * on a page of its own (`[sourceId]`). Business details is
 * a page of its own and stands among them as a link. `?question=pricing` opens the questions on
 * that question; `?tab=training` opens Training.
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
/** `?teach=1`: the teaching card is open ("New" in the top bar). Gone from the address once the card
 *  is closed, so that the same link opens it again. */
const TEACH_PARAM = "teach";
const asksToTeach = (params: URLSearchParams) => params.get(TEACH_PARAM) === "1";

/** The view an address names. */
function tabIn(params: URLSearchParams): string {
  const tab = params.get("tab");
  if (params.get(QUESTION_PARAM) !== null || tab === "questions") return "questions";
  return tab === TRAINING_TAB || tab === SPEAK_TAB ? TRAINING_TAB : "knows";
}

export function KnowledgeScreen() {
  const { session, href } = useClientRealm();
  const questions = useTeachQuestions(session);
  const address = useSearchParams().toString();
  const [focus, setFocus] = useState(() => new URLSearchParams(address).get(QUESTION_PARAM));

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

  const [tab, show] = useState(() => tabIn(new URLSearchParams(address)));
  // In the address too, so a reload, and Back from a call or a file, open the same tab.
  const setTab = (next: string) => {
    show(next);
    writeAddress(next);
  };
  const writeAddress = (next: string) => {
    const query = new URLSearchParams(window.location.search);
    query.delete(QUESTION_PARAM);
    if (next === "knows") query.delete("tab");
    else query.set("tab", next);
    const search = query.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
  };

  // The card is a screen tall on a phone and half of one on a computer, so it is one button until it is
  // wanted; a teaching waiting to be checked opens it. It stays on the page while it is closed: what
  // was typed is kept, and Pip can still write in it.
  const teaching = useOpenTeaching(session).data?.status;
  const [teachPressed, setTeachPressed] = useState(() => asksToTeach(new URLSearchParams(address)));
  const [way, setWay] = useState<TeachWay>("say");
  // On the day nothing has been given, the ways in stand on the page itself (`WhatItKnows` says so).
  const [firstDay, setFirstDay] = useState(false);
  const mustOpen = teaching === "ready" || isTeachingBusy(teaching) || write.reason !== null;
  const teachOpen = teachPressed || mustOpen;
  const opener = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  /** The first box of the way that is open; "say it" presses the microphone, as the button it came from was. */
  const focusCard = (on: TeachWay = "say") => {
    card.current?.scrollIntoView?.({ block: "nearest" });
    if (on === "speak") return card.current?.querySelector<HTMLElement>("[data-voice] button")?.click();
    const boxes = [...(card.current?.querySelectorAll<HTMLElement>("input:not([type=radio]), textarea") ?? [])];
    return boxes.find((box) => box.closest("[hidden]") === null)?.focus();
  };
  useEffect(() => {
    if (!teachPressed && closed.current) opener.current?.focus();
  }, [teachPressed]);
  const [asked, setAsked] = useState(() => (teachPressed ? 1 : 0));
  useEffect(() => {
    if (asked > 0) focusCard(way);
    // Each ask, for the way it asked for; choosing another way on the card moves no focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const teach = (on: TeachWay) => {
    setWay(on);
    setTeachPressed(true);
    setAsked((n) => n + 1);
  };
  const closeCard = () => {
    closed.current = true;
    setTeachPressed(false);
    const query = new URLSearchParams(window.location.search);
    if (!query.has(TEACH_PARAM)) return;
    query.delete(TEACH_PARAM);
    const search = query.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
  };

  // Who is told of unsaved words outside the tabs: the teaching card reports there alone.
  const around = useContext(UnsavedRegistry);
  const { registry, hold, question } = useDraftHold();
  // A link to another view of this page (Pip's, the bell's) changes the address and mounts nothing.
  // The view follows it, asking first when a half-written answer would go with the one it leaves;
  // while that is being asked, and if the reader stays, the address is put back to the view on show.
  const followed = useRef(address);
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (followed.current === address) return;
    followed.current = address;
    const wanted = new URLSearchParams(address);
    const key = wanted.get(QUESTION_PARAM);
    if (asksToTeach(wanted)) {
      teach("say");
      // It names no view, so the one on show stays.
      if (key === null && !wanted.has("tab")) {
        writeAddress(tab);
        return;
      }
    }
    const next = tabIn(wanted);
    if (next === tab && key === null) return;
    writeAddress(tab);
    hold(() => {
      setFocus(key);
      // The list opens the question it is given as it is drawn, so another one draws it again.
      setOpened((n) => n + 1);
      setTab(next);
    });
    // Only a new address is followed; `tab` and `hold` are read as they are when one comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);
  // A file sent from the card lands in What they know, whichever tab is open.
  const showFiles = () => {
    const open = () => {
      setTab("knows");
      requestAnimationFrame(() => document.getElementById(ANCHORS.files)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    if (tab === "knows") open();
    else hold(open);
  };

  // A count only from a read that answered: while it is out or after it failed, the tab
  // says nothing about how many there are, and its panel says why.
  const open =
    questions.isSuccess && questions.data.open_count > 0 ? questions.data.open_count : null;

  const groups = inAccountWords(clientNavigation(session.orgSlug), session.orgSlug, useOwnWords());
  const neighbours = placeLinks(groups, `/c/${session.orgSlug}/knowledge`).map((link) => ({ ...link, href: href(link.href) }));

  return (
    <>
      <CampaignTop list />
      <PageTop
        actions={
          teachOpen || (firstDay && tab === "knows") ? undefined : (
            <button
              ref={opener}
              type="button"
              aria-label="Teach your agents"
              className={PRIMARY_BUTTON}
              onClick={() => teach("say")}
            >
              <Plus aria-hidden className="h-4 w-4" />
              <span className="max-sm:hidden">Teach your agents</span>
              {/* Beside the page's name on a phone, where the whole of it does not fit. */}
              <span aria-hidden className="sm:hidden">
                Teach
              </span>
            </button>
          )
        }
      />
      <PageStack>
        <div data-place="garden">
          <UnsavedRegistry.Provider value={registry}>
            <Tabs
              variant="pills"
              label="Knowledge"
              items={[
                { value: "knows", label: "What they know", accent: PLACE_TAB_ON },
                {
                  value: "questions",
                  label: "Questions",
                  accent: PLACE_TAB_ON,
                  after: open ? <TabCount value={open} /> : undefined,
                },
                { value: TRAINING_TAB, label: "Training", accent: PLACE_TAB_ON },
              ]}
              links={{ at: 2, items: neighbours }}
              value={tab}
              onValueChange={setTab}
              // Under the tabs, and the same card whichever of them is open: what is typed in it stays, and
              // no tab asks about it.
              lead={
                <UnsavedRegistry.Provider value={around}>
                  <div ref={card} hidden={!teachOpen} className="pt-4">
                    <AddArea
                      allowed={write.allowed}
                      reason={write.reason}
                      way={way}
                      onWay={setWay}
                      onShowList={showFiles}
                      onClose={mustOpen ? undefined : closeCard}
                    />
                  </div>
                </UnsavedRegistry.Provider>
              }
              panelClassName="pt-4"
              renderPanel={(current) =>
                current === "questions" ? (
                  <QuestionsPage key={opened} focus={focus} />
                ) : current === TRAINING_TAB ? (
                  <HowTheySpeak onAddFile={write.allowed ? () => teach("file") : undefined} />
                ) : (
                  <WhatItKnows
                    canWrite={write.allowed}
                    curation={curationWrite}
                    teaching={teachOpen}
                    onTeach={teach}
                    onFirstDay={setFirstDay}
                    onAnswer={() => {
                      setFocus(null);
                      setTab("questions");
                    }}
                  />
                )
              }
            />
          </UnsavedRegistry.Provider>
          {question}
        </div>
      </PageStack>
    </>
  );
}
