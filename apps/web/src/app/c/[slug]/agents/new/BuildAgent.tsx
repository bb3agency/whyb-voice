"use client";

import { useEffect, useState, type ReactNode } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, Panel } from "@/components/console/panel";
import { StepFlow } from "@/components/console/stepFlow";
import { ProblemNotice, RestrictionNote, formatCallCap } from "@/components/ui";
import { agentNameProblem } from "@/lib/agentNameProblem";
import { DIRECTION_COPY, LANGUAGE_NAMES } from "@/lib/agentState";
import { useAgentLanguageChoices } from "@/lib/api/agentLanguages";
import { useAgents, useCreateAgent, type AgentDirection, type AgentLanguage } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { useLanes } from "@/lib/api/publishing";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useBusinessLanguage } from "@/lib/businessCapabilities";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { languageLabel } from "@/lib/languageNames";
import { hasKey, lookup } from "@/lib/lookup";
import { useMadeRow } from "@/lib/useMadeRow";

import { DIRECTIONS, DirectionPicker } from "../DirectionChoice";
import { CallCapField, ComplianceFloor, callCapProblem } from "./BuildAgentForm";
import { LanguageField, NAME_FIELD_ID, NAME_HELP, NameField, nameProblem, type TypedAgent } from "./details";
import { DEFAULT_NAME, NameStep, type CreatedAgent } from "./NameStep";
import { NewAgentSteps } from "./NewAgentSteps";
import { NewAgentRail } from "./setupStep";
import { NEW_AGENT } from "../../_ui/copy";

/**
 * NEW AGENT: NAME, VOICE, DONE (founder, 16 Nov 2026). An agent is staff with no script of its
 * own, so no step writes one: step 1 (`NameStep`) creates it, the voice step edits that draft
 * and can be skipped, and the finish gives it a job, an Inbound line or a campaign
 * (`NewAgentSteps`). Choosing which way it calls, or a call limit up front, is one quiet link
 * away and is the flow below.
 */
export function BuildAgent({ slug }: { slug: string }) {
  const { href } = useClientRealm();
  const [longer, setLonger] = useState(false);
  // Held here, so what is typed survives going to the longer form and back.
  const [typed, setTyped] = useState<TypedAgent>({ name: null, language: null });
  const [made, setMade] = useState<CreatedAgent | null>(null);
  const created = (agent: CreatedAgent) => {
    setMade(agent);
    // The agent exists now: a reload opens it at the step it was on, where this address would
    // start a second one under the same name.
    window.history.replaceState(null, "", href(`/c/${slug}/agents/${agent.id}?section=voice`));
  };
  const [at, setAt] = useState<"voice" | "job">("voice");
  const [voice, setVoice] = useState<"done" | "skipped">("skipped");
  const done = made !== null && at === "job";

  let step;
  if (made)
    step = (
      <NewAgentSteps
        slug={slug}
        agent={made}
        at={at}
        voice={voice}
        onStep={(to, chosen) => {
          setVoice(chosen);
          setAt(to);
        }}
      />
    );
  else if (longer)
    step = (
      <BlankAgentFlow
        slug={slug}
        typed={typed}
        onTyped={setTyped}
        onBack={() => setLonger(false)}
        onCreated={created}
      />
    );
  else
    step = (
      <NameStep
        slug={slug}
        typed={typed}
        onTyped={setTyped}
        onMore={() => setLonger(true)}
        onCreated={created}
      />
    );

  return (
    <>
      <PageTop
        title="New agent"
        back={{ href: href(`/c/${slug}/agents`), label: "All agents" }}
        summary={done ? NEW_AGENT.doneSummary : NEW_AGENT.summary}
      />
      <PageColumns
        sideFirst
        side={
          <aside className="min-w-0" aria-label="Your progress">
            <Panel>
              <NewAgentRail current={made === null ? 0 : at === "voice" ? 1 : 2} voiceless={voice === "skipped"} />
            </Panel>
          </aside>
        }
      >
        <section className="min-w-0" aria-label="This step">
          {step}
        </section>
      </PageColumns>
    </>
  );
}

/**
 * Build an agent from nothing (D-440): a short step flow asking which way it calls, what it is
 * called, then a check before it is built.
 *
 * ## What it asks, and what it deliberately does not
 *
 * The four things `lifecycle.create_agent` takes: which way its calls go, a name, the
 * language, and how long one call may run (closed by default, with the standard limit in
 * its closed state). Absent ON PURPOSE:
 *
 * - **No disclosure wording.** `create_agent` writes both sentences from the language
 *   templates with both toggles OFF (D-669), and nothing here can produce an agent with no AI
 *   disclosure on file. The review step states what the agent will be born saying.
 * - **No script.** An agent has none of its own (founder, 16 Nov 2026); what it says is
 *   written on the Inbound line or campaign it is given, which is why "Give it a job" is the
 *   next step once it exists.
 *
 * Direction gets a step of its own because it is the one choice that changes what the agent
 * is; name and language share a step because the language default is right for most
 * owners. A refusal is the API's own problem, on the review step, with the inputs kept.
 */
function BlankAgentFlow({
  slug,
  typed,
  onTyped,
  onBack,
  onCreated,
}: {
  slug: string;
  typed: TypedAgent;
  onTyped: (next: TypedAgent) => void;
  onBack: () => void;
  onCreated: (agent: CreatedAgent) => void;
}) {
  const session = useClientSession();
  const languageChoices = useAgentLanguageChoices(session);
  const lanes = useLanes(session);
  const create = useCreateAgent(session);
  // StepFlow's submit button shows the pending state and the refusal sits on its review step;
  // success replaces the flow with the created agent's panel.
  const createFeedback = useActionFeedback(create, { errorDisplay: "inline" });
  /* `org:manage`, the OWNER's permission that the route requires — `agents:write` is
     admin-only and would close this for the person it was built for. */
  const write = useWriteAccess(session, "org:manage", "create an agent");

  const [direction, setDirection] = useState<AgentDirection>("inbound");
  // The short form's ready name, until the owner types their own (REDESIGN-2: no blank fields).
  const name = typed.name ?? DEFAULT_NAME;
  const setName = (next: string) => onTyped({ ...typed, name: next });
  // The business's own main language until the owner picks another.
  const startLanguage = useBusinessLanguage();
  const language = typed.language ?? startLanguage;
  const setLanguage = (next: AgentLanguage) => onTyped({ ...typed, language: next });
  const [capMinutes, setCapMinutes] = useState("");
  const [tried, setTried] = useState(false);
  const capProblem = callCapProblem(lanes, capMinutes);
  const sending = useMadeRow(
    create.error,
    useAgents(session).data,
    (agent) => agent.name === create.variables?.name,
    ({ id, name: made }) => onCreated({ id, name: made }),
  );
  const refusedName = create.variables?.name === name.trim() ? agentNameProblem(create.error) : null;
  // A refusal about the name is answered where it is read: the name comes to the last step, marked,
  // and stays there while it is changed.
  const [refusedOnce, setRefusedOnce] = useState(false);
  const renaming = refusedOnce || refusedName !== null;
  useEffect(() => {
    if (refusedName !== null) document.getElementById(NAME_FIELD_ID)?.focus();
  }, [refusedName]);

  /*
   * THE BUILD-AN-AGENT FORM, DECLARED TO THE SCREEN ASSISTANT.
   *
   * `apply` goes through the setters every control on this form uses, and nothing here goes near the DOM (the
   * direction picker is `sr-only` radios inside cards, which is precisely the shape
   * `lib/copilot/dom.ts` exists to warn about).
   *
   * Both enums are narrowed by a LOOKUP rather than a cast, for the reason the language
   * `onChange` beside them already states: `hasKey` is this repo's one way of turning a
   * string into a closed union, so a model naming a language this build does not ship
   * changes nothing instead of putting an unsubmittable value in the control.
   */
  useCopilotSurface({
    route: `/c/${slug}/agents/new`,
    title: "Build an agent",
    realm: "client",
    fields: [
      {
        id: "new-agent-name",
        label: "What do you want to call it?",
        type: "text",
        value: name,
        help: NAME_HELP,
      },
      {
        id: "new-agent-direction",
        label: NEW_AGENT.directionTitle,
        type: "select",
        value: direction,
        options: DIRECTIONS.map((option) => ({
          value: option.value,
          label: `${option.label} — ${option.hint}`,
        })),
      },
      {
        id: "new-agent-language",
        label: "What language does it speak?",
        type: "select",
        value: language ?? "",
        options: languageChoices.map(({ value, label }) => ({ value, label })),
      },
      {
        id: "new-agent-cap",
        label: "Longest a single call may run (minutes)",
        type: "number",
        value: capMinutes,
        help: "Blank means the standard limit. It is a safety limit, not a target.",
      },
    ],
    apply: (items) => {
      // One write for the two that are parts of the same value.
      const next = { ...typed };
      for (const item of items) {
        const text = asText(item.value);
        if (item.field_id === "new-agent-name") next.name = text;
        else if (item.field_id === "new-agent-cap") setCapMinutes(text);
        else if (item.field_id === "new-agent-language" && hasKey(LANGUAGE_NAMES, text)) {
          next.language = text;
        } else if (item.field_id === "new-agent-direction") {
          const option = DIRECTIONS.find((row) => row.value === item.value);
          if (option) setDirection(option.value);
        }
      }
      onTyped(next);
    },
    /*
     * IS THERE WORK HERE THAT LEAVING WOULD THROW AWAY? D-524.
     *
     * The assistant can now open another screen, and this is the form D-523 named as
     * the hazard: a half-composed agent, discarded by a move nobody warned about. The
     * SERVER cannot answer it — it is told these four fields exist, never that anybody
     * has touched one — so the screen answers, and the browser asks before it moves.
     *
     * DIRTY IS "DIFFERENT FROM WHAT IT MOUNTED WITH", compared against the same
     * initialisers the `useState` calls above use rather than a second copy of the
     * defaults: a person who opened this screen and typed nothing has nothing to lose,
     * and asking them anyway would train them to click through the question that
     * matters. Declaring it also turns OFF the conservative fallback, which would
     * otherwise ask on this screen every time because it has writable fields.
     */
    unsaved:
      typed.name !== null || capMinutes !== "" || direction !== "inbound" || language !== startLanguage,
  });

  const trimmed = name.trim();
  return (
    <div className="space-y-4">
      <RestrictionNote reason={write.reason} />
      {lanes.error && <ProblemNotice what="The call limits did not load." error={lanes.error} onRetry={() => void lanes.refetch()} />}
      <StepFlow
        label="New agent"
        // The rail beside it counts the whole of making an agent; a second count disagreed with it.
        counted={false}
        onCancel={onBack}
        cancelLabel="Back to the short form"
        submitLabel="Build this agent"
        pendingLabel="Building…"
        status={createFeedback.status}
        error={create.error && refusedName === null ? <ProblemNotice error={create.error} /> : undefined}
        onSubmit={() => {
          if (nameProblem(name)) {
            setTried(true);
            document.getElementById(NAME_FIELD_ID)?.focus();
            return;
          }
          if (!write.allowed || language === null || create.isSuccess) return;
          sending();
          create.mutate(
            {
              name: trimmed,
              direction,
              language_primary: language,
              max_call_duration_s: capMinutes.trim() === "" ? null : Number(capMinutes) * 60,
            },
            {
              onSuccess: (agent) => onCreated({ id: agent.id, name: agent.name }),
              onError: (error) => setRefusedOnce(agentNameProblem(error) !== null),
            },
          );
        }}
        steps={[
          {
            id: "direction",
            title: NEW_AGENT.directionTitle,
            hint: NEW_AGENT.directionHint,
            content: <DirectionPicker name="direction" value={direction} onChange={setDirection} />,
          },
          {
            id: "details",
            title: "What is it called, and what does it speak?",
            validate: () => {
              setTried(true);
              // The fields say their own; a language that has not come yet has nobody else to say it.
              if (nameProblem(name) || capProblem) return false;
              return language === null ? "Its languages are still loading." : null;
            },
            content: (
              <div className="space-y-5">
                <NameField value={name} onChange={setName} error={tried ? nameProblem(name) : null} />
                <LanguageField value={language} onChange={setLanguage} />
                <CallCapField
                  lanes={lanes}
                  value={capMinutes}
                  onChange={setCapMinutes}
                  error={tried ? capProblem : null}
                />
              </div>
            ),
          },
        ]}
        review={{
          title: "Check and build",
          content: (
            <div className="space-y-4">
              {renaming ? (
                <NameField
                  value={name}
                  onChange={setName}
                  error={refusedName ?? (tried ? nameProblem(name) : null)}
                />
              ) : null}
              <dl className="divide-y divide-line text-body">
                <ReviewRow label="Does">{lookup(DIRECTION_COPY, direction)?.label ?? direction}</ReviewRow>
                {renaming ? null : <ReviewRow label="Name">{trimmed}</ReviewRow>}
                <ReviewRow label="Speaks">{language ? languageLabel(language) : ""}</ReviewRow>
                {lanes.data ? (
                  <ReviewRow label="Longest call">
                    {capMinutes.trim() === ""
                      ? NEW_AGENT.capSubtitleDefault(formatCallCap(lanes.data.call_cap_default_s))
                      : formatCallCap(Number(capMinutes) * 60)}
                  </ReviewRow>
                ) : null}
              </dl>
              <ComplianceFloor />
              <p className="text-meta text-ink-muted">{NEW_AGENT.createdOff}</p>
            </div>
          ),
        }}
      />
    </div>
  );
}

function ReviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere] font-semibold text-ink">{children}</dd>
    </div>
  );
}
