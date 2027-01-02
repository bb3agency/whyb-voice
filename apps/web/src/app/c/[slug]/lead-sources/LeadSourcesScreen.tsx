"use client";

import { useEffect, useRef, useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { useDateChoice } from "@/components/console/dateChoice";
import { LightBand } from "@/components/console/lightCards";
import { PageStack } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { ProblemNotice } from "@/components/ui";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { latestFailure } from "@/lib/api/latestOutcome";
import {
  useCreateLeadSource,
  useIngestActivity,
  useLeadSources,
  useMetaRedrive,
  useMetaSetup,
  useRotateLeadSourceSecret,
  useDeleteLeadSource,
  useSetLeadSourceActive,
  useTestWebhook,
  type LeadSource,
  type LeadSourceDryRun,
} from "@/lib/api/leadSources";
import {
  useDropHeldLead,
  useHeldLeads,
  useLeadCalling,
  useReleaseHeldLead,
  useSaveLeadCalling,
} from "@/lib/api/leadCalling";
import { useClientRealm } from "@/lib/api/session";
import { useOwnWords } from "@/lib/api/ownWords";

import { AfterNotices, answered } from "../_ui/afterNotices";

import { AddSourceDrawer } from "./AddSourceDrawer";
import { FieldsDrawer } from "./FieldsDrawer";
import { HoursDrawer, HoursTile } from "./CallingHours";
import { CallingNotices, CallingPlan } from "./CallingPlan";
import { DeleteSource } from "./DeleteSource";
import { CALLING_HOURS_ANCHOR } from "./hoursAnchors";
import { DELIVERIES_ID, DeliveryLog } from "./DeliveryLog";
import { HeldLeads } from "./HeldLeads";
import { MetaDrawer } from "./MetaDrawer";
import { RotateDrawer } from "./RotateDrawer";
import { SourceAddress } from "./SourceAddress";
import { SourceCards } from "./SourceCards";
import { SourcesTile } from "./SourcesTile";
import { SPEED_ID, SpeedDrawer, SpeedTile } from "./SpeedToLead";
import { TestLeadDrawer } from "./TestLeadDrawer";
import { useLeadSourcesCopilot } from "./copilot";
import { addedWords, readFromSheet } from "./sourceKinds";
import { sampleText } from "./testSample";
import { useCallingDraft } from "./useCallingDraft";

const SOURCES_ID = "where-leads-come-from";
/** What "How fast we called" opens on. */
const USUAL_SPEED_DAYS = 30;

const bringIntoView = (id: string) => document.getElementById(id)?.scrollIntoView?.({ block: "start" });

/** Takes what a link named out of the address once it is closed, so the same link opens it again. */
function forgetLink(id: string): void {
  if (window.location.hash === `#${id}`)
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
}

/**
 * Sources and hours: who waits for an answer, then where new people come from, when they are called
 * and how soon they were, each source, how they are called (one plan for the business, D-716), and
 * proof that they are arriving.
 *
 * PRIMARY JOB: connect a website form or Meta ads, and see that people arrive. Adding a source,
 * testing one, Meta's setup, the calling hours and the speed by source each open a drawer over the
 * page. Every test, setup and provisioning route is `org:manage`, and the screen says so once at the
 * top rather than on each control.
 *
 * No `<h1>`: the shell prints "Sources and hours".
 */
export function LeadSourcesScreen() {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const sources = useLeadSources(session);
  const activity = useIngestActivity(session);
  const create = useCreateLeadSource(session);
  const rotate = useRotateLeadSourceSecret(session);
  const setActive = useSetLeadSourceActive(session);
  const remove = useDeleteLeadSource(session);
  const test = useTestWebhook(session);
  const metaSetup = useMetaSetup(session);
  const redrive = useMetaRedrive(session);
  const write = useWriteAccess(
    session,
    "org:manage",
    "change how people are called or add a source",
  );
  const plan = useLeadCalling(session);
  const savePlan = useSaveLeadCalling(session);
  const held = useHeldLeads(session);
  const release = useReleaseHeldLead(session);
  const drop = useDropHeldLead(session);
  // The timing reads calls, so it shows only to a member who may read them.
  const me = useMe(session);
  const readsCalls = me.data?.permissions.includes("calls:read") === true;

  /*
   * Each action's state is drawn on its own button. Every one of them also has a place on
   * the screen for its refusal (a drawer's notice, the plan's notice, the held-leads card,
   * the notice above the sources), so failures stay inline rather than toasted twice. The
   * two whose result lands where the person is not looking get a toast: a held lead leaves
   * the list, and a source switched off or on can be switched back from the toast.
   */
  const createFeedback = useActionFeedback(create, { errorDisplay: "inline" });
  const rotateFeedback = useActionFeedback(rotate, { errorDisplay: "inline" });
  // A refusal is toasted: the notice's place is far above the switch that was pressed.
  const setActiveFeedback = useActionFeedback(setActive, {
    errorTitle: "Could not switch this source",
    successToast: (_out, vars) => (vars.active ? "Source switched on" : "Source switched off"),
    successDescription: (_out, vars) => {
      if (vars.active) return "New people from it are taken in again.";
      const source = items.find((item) => item.id === vars.webhookId);
      return source && readFromSheet(source) ? "Its new answers are read once you switch it on." : "New people from it are turned away for now.";
    },
    undo: (_out, vars) => setActive.mutate({ webhookId: vars.webhookId, active: !vars.active }),
  });
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline", successToast: "Source deleted" });
  const testFeedback = useActionFeedback(test, { errorDisplay: "inline" });
  // The setup is read when the drawer opens; the drawer's skeleton and notice show its state.
  useActionFeedback(metaSetup, { errorDisplay: "inline" });
  const redriveFeedback = useActionFeedback(redrive, { errorDisplay: "inline" });
  const savePlanFeedback = useActionFeedback(savePlan, { errorDisplay: "inline" });
  const releaseFeedback = useActionFeedback(release, {
    errorDisplay: "inline",
    successToast: "Call booked",
    successDescription: "Calling now, or when you next open.",
  });
  const dropFeedback = useActionFeedback(drop, {
    errorDisplay: "inline",
    successToast: "Not calling them",
    successDescription: `They are off the waiting list and stay in ${own.People}.`,
  });

  const heldError = latestFailure(release, drop);

  const calling = useCallingDraft({
    plan: plan.data,
    canWrite: write.allowed,
    refusal: write.reason,
    saveStatus: savePlanFeedback.status,
    saveError: savePlan.error,
    onSave: (next, onSaved) => savePlan.mutate(next, { onSuccess: onSaved }),
    onReload: async () => {
      const read = await plan.refetch({ throwOnError: true });
      if (!read.data) throw new Error("No answer yet.");
      savePlan.reset();
      return read.data;
    },
  });

  const panelsShown = answered(held) && answered(plan) && answered(sources);

  const [adding, setAdding] = useState(false);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [rotating, setRotating] = useState<LeadSource | null>(null);
  const [deleting, setDeleting] = useState<LeadSource | null>(null);
  const [addressing, setAddressing] = useState<LeadSource | null>(null);
  const [editingFields, setEditingFields] = useState<LeadSource | null>(null);
  const [testSourceId, setTestSourceId] = useState("");
  const [metaSourceId, setMetaSourceId] = useState("");
  const [payloadText, setPayloadText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [result, setResult] = useState<LeadSourceDryRun | null>(null);

  const items = sources.data?.items ?? [];
  const added = addedWords(items);
  /** The list stands on the page: there is a source on it, or a failed read to say so. */
  const listed = items.length > 0 || (sources.error != null && !sources.data);
  const testSource = items.find((item) => item.id === testSourceId) ?? null;
  const metaSource = items.find((item) => item.id === metaSourceId) ?? null;

  /** Runs the dry run on `text`; a sample that is not a JSON object never leaves the page. */
  const runTest = (sourceId: string, text: string) => {
    setJsonError(null);
    setResult(null);
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      setJsonError("This sample cannot be read. Check the quotes and commas.");
      return;
    }
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      setJsonError("Keep the { and } around the sample.");
      return;
    }
    test.mutate({ webhookId: sourceId, payload }, { onSuccess: setResult });
  };

  /** Opening a source's test sends its own sample at once: a test is one press. */
  const openTest = (source: LeadSource) => {
    const text = sampleText(source);
    test.reset();
    setTestSourceId(source.id);
    setPayloadText(text);
    runTest(source.id, text);
  };

  const closeTest = () => {
    setTestSourceId("");
    setResult(null);
    setJsonError(null);
    test.reset();
  };

  /** Opening Meta's setup reads it; both results reset so nothing carries across sources. */
  const openMeta = (sourceId: string) => {
    metaSetup.reset();
    redrive.reset();
    setMetaSourceId(sourceId);
    if (sourceId && write.allowed) metaSetup.mutate(sourceId);
  };

  const speedDates = useDateChoice(`speed-to-lead:${session.orgSlug}`, USUAL_SPEED_DAYS);
  useLeadSourcesCopilot({
    speedDates: readsCalls ? speedDates : null,
    sources,
    activity,
    testSourceId,
    setTestSourceId: (id) => {
      const source = items.find((item) => item.id === id);
      if (source) openTest(source);
    },
    metaSourceId,
    setMetaSourceId: openMeta,
    payloadText,
    jsonError,
    result,
    write,
  });

  // What a link from another page names: brought into view once it is drawn, and opened where it is a
  // drawer's. The browser's own jump comes before there is anything to land on.
  const land = useRef(() => {});
  land.current = () => {
    const id = window.location.hash.slice(1);
    if (id === "") return;
    bringIntoView(id);
    if (id === CALLING_HOURS_ANCHOR && calling && write.allowed) setHoursOpen(true);
    if (id === SPEED_ID && readsCalls) setSpeedOpen(true);
  };
  const landable = panelsShown && !me.isLoading && (calling !== null || plan.error != null);
  useEffect(() => {
    if (!landable) return undefined;
    land.current();
    const again = () => land.current();
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, [landable]);

  return (
    <PageStack>
      <AfterNotices ready={panelsShown} label="Loading your sources">
        {write.reason ? <p className="text-meta text-ink-muted">{write.reason}</p> : null}
        {/* A list with nobody in it draws nothing, and leaves no gap over the first card. */}
        <div className="empty:hidden">
          <HeldLeads
            held={held}
            holding={plan.data?.after_hours === "hold"}
            canWrite={write.allowed}
            statusOf={(id, action) => {
              const [mutation, feedback] = action === "release" ? [release, releaseFeedback] : [drop, dropFeedback];
              return mutation.variables === id ? feedback.status : "idle";
            }}
            failure={
              heldError == null
                ? null
                : { id: (heldError === release.error ? release.variables : drop.variables) ?? "", error: heldError }
            }
            leadHref={(leadId) => href(`/c/${session.orgSlug}/leads/${leadId}`)}
            onRelease={releaseFeedback.run}
            onDrop={dropFeedback.run}
          />
        </div>
        {plan.data ? <CallingNotices plan={plan.data} /> : null}

        <LightBand light="sea" className={readsCalls ? "md:grid-cols-3" : "md:grid-cols-2"}>
          <SourcesTile
            id={listed ? undefined : SOURCES_ID}
            items={sources.data?.items}
            failed={sources.error != null}
            refusal={write.reason}
            onAdd={() => setAdding(true)}
          />
          <HoursTile
            plan={plan.data}
            failed={plan.error != null}
            changed={calling?.hoursChanged ?? false}
            refusal={write.reason}
            onChange={() => setHoursOpen(true)}
          />
          {readsCalls ? (
            <SpeedTile
              session={session}
              dates={speedDates}
              connected={sources.data ? items.length > 0 : null}
              onMore={() => setSpeedOpen(true)}
            />
          ) : null}
        </LightBand>

        {listed ? (
          <div id={SOURCES_ID} className="mt-2 scroll-mt-24">
            <Section title="Your sources">
              {sources.data ? (
                <SourceCards
                  items={items}
                  fresh={fresh}
                  activity={activity.data}
                  canWrite={write.allowed}
                  switching={setActiveFeedback.status === "pending" ? (setActive.variables?.webhookId ?? null) : null}
                  onToggle={(item) => setActiveFeedback.run({ webhookId: item.id, active: !item.active })}
                  onTest={openTest}
                  onRotate={setRotating}
                  onDelete={setDeleting}
                  onAddress={setAddressing}
                  onFields={setEditingFields}
                  onMeta={(item) => openMeta(item.id)}
                />
              ) : (
                <ProblemNotice
                  what="Your sources did not load."
                  error={sources.error}
                  onRetry={() => void sources.refetch()}
                />
              )}
            </Section>
          </div>
        ) : null}

        <CallingPlan
          plan={calling}
          failure={plan.error != null && !plan.data ? { error: plan.error, retry: () => void plan.refetch() } : null}
          savedAgents={savePlan.data?.agents_updated ?? null}
          hoursOpen={hoursOpen}
          onHours={() => setHoursOpen(true)}
        />

        <DeliveryLog activity={activity} connected={items.length > 0} added={added} />
      </AfterNotices>

      {calling ? (
        <HoursDrawer
          plan={calling}
          open={hoursOpen}
          onClose={() => {
            setHoursOpen(false);
            forgetLink(CALLING_HOURS_ANCHOR);
          }}
        />
      ) : null}
      {readsCalls ? (
        <SpeedDrawer
          open={speedOpen}
          onClose={() => {
            setSpeedOpen(false);
            forgetLink(SPEED_ID);
          }}
          session={session}
          dates={speedDates}
          added={added}
        />
      ) : null}
      <AddSourceDrawer
        open={adding}
        onClose={(addedId) => {
          setAdding(false);
          setFresh(addedId ?? null);
        }}
        create={create}
        createStatus={createFeedback.status}
        canWrite={write.allowed}
        onFinishMeta={openMeta}
      />
      {editingFields && (
        <FieldsDrawer source={editingFields} session={session} onClose={() => setEditingFields(null)} />
      )}
      <RotateDrawer
        source={rotating}
        onClose={() => setRotating(null)}
        rotate={rotate}
        rotateStatus={rotateFeedback.status}
      />
      {addressing ? (
        <SourceAddress
          source={addressing}
          header={sources.data?.secret_header}
          canWrite={write.allowed}
          onClose={() => setAddressing(null)}
          onRotate={(source) => {
            setAddressing(null);
            setRotating(source);
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteSource
          source={deleting}
          activity={activity.data}
          status={removeFeedback.status}
          error={remove.error}
          onCancel={() => setDeleting(null)}
          onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        />
      ) : null}
      <TestLeadDrawer
        source={testSource}
        onClose={closeTest}
        test={test}
        testStatus={testFeedback.status}
        payloadText={payloadText}
        onPayloadText={(next) => {
          // An edit retracts the verdict: it was about the sample as it was.
          setPayloadText(next);
          setResult(null);
          setJsonError(null);
          test.reset();
        }}
        jsonError={jsonError}
        result={result}
        onRun={() => testSource && runTest(testSource.id, payloadText)}
      />
      <MetaDrawer
        source={metaSource}
        onClose={() => openMeta("")}
        metaSetup={metaSetup}
        redrive={redrive}
        redriveStatus={redriveFeedback.status}
        activity={activity}
        canWrite={write.allowed}
        refusal={write.reason}
        onDeliveries={() => {
          openMeta("");
          // After the drawer has gone and given the page its scroll back.
          window.setTimeout(() => bringIntoView(DELIVERIES_ID), 0);
        }}
      />
    </PageStack>
  );
}
