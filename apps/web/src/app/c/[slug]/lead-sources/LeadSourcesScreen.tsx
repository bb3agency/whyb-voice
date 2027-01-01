"use client";

import { GitMerge, Plus } from "lucide-react";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { PageStack } from "@/components/console/panel";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { latestFailure } from "@/lib/api/latestOutcome";
import {
  useCreateLeadSource,
  useIngestActivity,
  useLeadSources,
  useMetaRedrive,
  useMetaSetup,
  useRotateLeadSourceSecret,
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

import { FoldGroup, FoldSection, NOT_LOADED, openFold } from "../campaigns/FoldSection";
import { AfterNotices, answered } from "../_ui/afterNotices";

import { AddSourceDrawer } from "./AddSourceDrawer";
import { FieldsDrawer } from "./FieldsDrawer";
import { CallingPlan } from "./CallingPlan";
import { openCallingHours } from "./callingHours";
import { DELIVERIES_ID, DeliveryLog } from "./DeliveryLog";
import { useDateChoice } from "@/components/console/dateChoice";
import { HeldLeads } from "./HeldLeads";
import { MetaDrawer } from "./MetaDrawer";
import { RotateDrawer } from "./RotateDrawer";
import { SpeedToLead } from "./SpeedToLead";
import { SourcesList, arrivesUncalled } from "./SourcesList";
import { TestLeadDrawer } from "./TestLeadDrawer";
import { useLeadSourcesCopilot } from "./copilot";
import { addedWords } from "./sourceKinds";
import { sampleText } from "./testSample";

const SOURCES_ID = "where-leads-come-from";
/** What "How fast we called" opens on. */
const USUAL_SPEED_DAYS = 30;

function sourcesWords(items: LeadSource[]): string {
  if (items.length === 0) return "None yet";
  const on = items.filter((item) => item.active).length;
  return `${items.length} ${items.length === 1 ? "source" : "sources"}, ${on === items.length ? "all on" : `${on} on`}`;
}

/**
 * Sources and hours: how new leads are called (one plan for the business, D-716), the leads held
 * for release, where leads come from, and proof that they are arriving.
 *
 * PRIMARY JOB: connect a website form or Meta ads, and see that leads land. The sources
 * are rows; adding one, testing one and Meta's setup each open a drawer over the list, so
 * the list stays the screen. Every test, setup and provisioning route is `org:manage`, and
 * the screen says so once at the top rather than on each control.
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
    successDescription: (_out, vars) =>
      vars.active ? "New people from it are taken in again." : "New people from it are turned away for now.",
    undo: (_out, vars) => setActive.mutate({ webhookId: vars.webhookId, active: !vars.active }),
  });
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

  const panelsShown = answered(held) && answered(plan);

  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [rotating, setRotating] = useState<LeadSource | null>(null);
  const [editingFields, setEditingFields] = useState<LeadSource | null>(null);
  const [testSourceId, setTestSourceId] = useState("");
  const [metaSourceId, setMetaSourceId] = useState("");
  const [payloadText, setPayloadText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [result, setResult] = useState<LeadSourceDryRun | null>(null);

  const items = sources.data?.items ?? [];
  const added = addedWords(items);
  /** Taken in, and rung by nobody: the list says why beside each. */
  const uncalled = items.filter(arrivesUncalled).length;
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

  return (
    <PageStack>
      <PageTop
        actions={
          <>
            {/* Half of the page's name, folded two rows down. */}
            {plan.data ? (
              <button type="button" onClick={openCallingHours} className={SECONDARY_BUTTON}>
                Calling hours
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setAdding(true)}
              disabled={!write.allowed}
              title={write.reason ?? undefined}
              className={PRIMARY_BUTTON}
            >
              <Plus aria-hidden className="h-4 w-4" />
              Add source
            </button>
          </>
        }
      />
      {/* What needs a decision stands open; everything else is a row that says what it holds. */}
      <AfterNotices ready={panelsShown} label="Loading your sources">
        {/* A list with nobody in it draws nothing, and leaves no gap over the first row. */}
        <FoldGroup rows className="[&>:empty+*]:mt-0!">
          {write.reason ? <p className="text-meta text-ink-muted">{write.reason}</p> : null}
          <div>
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

          {readsCalls ? <SpeedToLead session={session} dates={speedDates} added={added} /> : null}

          <FoldSection
            id={SOURCES_ID}
            title={`Where ${own.people} come from`}
            tone="materials"
            icon={GitMerge}
            value={sources.data ? sourcesWords(items) : sources.error ? NOT_LOADED() : undefined}
            aside={uncalled > 0 ? `${uncalled} not called` : undefined}
          >
              <SourcesList
                sources={sources}
                fresh={fresh}
                activity={activity.data}
                canWrite={write.allowed}
                switching={setActiveFeedback.status === "pending" ? (setActive.variables?.webhookId ?? null) : null}
                onToggle={(item) => setActiveFeedback.run({ webhookId: item.id, active: !item.active })}
                onTest={openTest}
                onRotate={setRotating}
                onFields={setEditingFields}
                onMeta={(item) => openMeta(item.id)}
                onAdd={write.allowed ? () => setAdding(true) : undefined}
              />
          </FoldSection>

          <CallingPlan
            plan={plan}
            shown={panelsShown}
            canWrite={write.allowed}
            refusal={write.reason}
            saveStatus={savePlanFeedback.status}
            saveError={savePlan.error}
            savedAgents={savePlan.data?.agents_updated ?? null}
            onSave={(next, onSaved) => savePlan.mutate(next, { onSuccess: onSaved })}
            onReload={async () => {
              const read = await plan.refetch({ throwOnError: true });
              if (!read.data) throw new Error("No answer yet.");
              savePlan.reset();
              return read.data;
            }}
          />

          <DeliveryLog activity={activity} added={added} />
        </FoldGroup>
      </AfterNotices>

      <AddSourceDrawer
        open={adding}
        onClose={(addedId) => {
          setAdding(false);
          // Its row takes the cursor, which a folded one cannot.
          if (addedId) openFold(SOURCES_ID);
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
          openFold(DELIVERIES_ID);
          // After the drawer has gone and given the page its scroll back.
          window.setTimeout(() => document.getElementById(DELIVERIES_ID)?.scrollIntoView?.({ block: "start" }), 0);
        }}
      />
    </PageStack>
  );
}
