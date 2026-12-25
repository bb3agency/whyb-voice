"use client";

/**
 * WHAT THE FOLDED ROWS SAY: what each holds now, in a few words, and the chip for what in it waits
 * on the owner. Every read here is the one the row's own part makes, so opening it asks for nothing
 * twice; a read still on its way says nothing.
 */

import { formatCountOf } from "@/components/ui";
import { useAgentActions, useCredentials } from "@/lib/api/actions";
import type { AgentJob } from "@/lib/api/agentJobs";
import type { Agent } from "@/lib/api/agents";
import { useAgentMistakes } from "@/lib/api/callMistakes";
import { useJobNotes } from "@/lib/api/campaignWorkspace";
import type { PendingState } from "@/lib/api/publishing";
import { useTestConversations } from "@/lib/api/script";
import { useClientSession } from "@/lib/api/session";
import { useTeachQuestions } from "@/lib/api/teachQuestions";
import { languageLabel } from "@/lib/languageNames";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { NOT_LOADED } from "../../../campaigns/FoldSection";
import { voiceTierLabel } from "../../AgentBadge";
import { asIntegrations, integrationProblem, integrationTitle } from "../../actions/rows";
import { voiceTierLine } from "../../panels/publishing";
import { JOBS_SHOWN } from "./agentJobsList";

/** "Telugu, English and Hindi". */
function listed(words: readonly string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** "Clear voice, ₹4.50 a minute, Telugu and English". */
export function voiceWords(agent: Agent, pending: PendingState | undefined): string {
  return [voiceTierLine(pending) ?? voiceTierLabel(agent), listed(agent.reply_languages.map(languageLabel))]
    .filter(Boolean)
    .join(", ");
}

/** The most pressing thing in What it knows: callers' questions, then mistakes, then fixes to read. */
export function useKnowsChip(agent: Agent): string | undefined {
  const session = useClientSession();
  const questions = useTeachQuestions(session, agent.id);
  const mistakes = useAgentMistakes(session, agent.id);
  const tests = useTestConversations(session, agent.id);
  if (questions.data && questions.data.open_count > 0) return formatCountOf(questions.data.open_count, "question");
  if (mistakes.data && mistakes.data.items.length > 0) return formatCountOf(mistakes.data.items.length, "mistake");
  // Said on the folded row: without it a failed read looks like nothing waiting.
  if (questions.isError || mistakes.isError) return "Some did not load";
  const latest = tests.data?.latest;
  if (latest?.status === "done" && latest.improvement) return "Fixes to check";
  return undefined;
}

export function useActionsLine(agent: Agent): { value?: string; chip?: string; done: boolean } {
  const session = useClientSession();
  const actions = useAgentActions(session, agent.id);
  const accounts = useCredentials(session);
  const eg = useVerticalExamples();
  if (!actions.data) return { value: actions.error ? NOT_LOADED : undefined, done: false };
  if (!actions.data.api_actions_enabled) return { value: "None on", done: false };
  // What it holds and has on; one it holds only half of is off until the other half is taken.
  const on = asIntegrations(actions.data.tools).filter(
    (parts) => parts.every((tool) => tool.enabled) && integrationProblem(parts, undefined) !== "Not finished",
  );
  const broken = on.filter((parts) => integrationProblem(parts, accounts.data) !== null).length;
  return {
    value: on.map((parts) => integrationTitle(parts, eg)).join(", ") || "None on",
    chip: broken > 0 ? `${broken} to fix` : undefined,
    done: on.length > 0 && broken === 0,
  };
}

/**
 * What its jobs note, each detail once. One job is read by one component, because how many jobs
 * there are is known only once they are read; the last of them says the words.
 */
export function NotesWords({ jobs }: { jobs: readonly AgentJob[] }) {
  if (jobs.length === 0) return "Only a call's basics";
  return <NotesOf jobs={jobs.slice(0, JOBS_SHOWN)} said={[]} />;
}

function NotesOf({ jobs, said }: { jobs: readonly AgentJob[]; said: readonly string[] }) {
  const session = useClientSession();
  const [job, ...rest] = jobs;
  const notes = useJobNotes(session, job.kind === "inbound_line" ? "line" : "campaign", job.id);
  if (notes.isPending) return null;
  const labels = notes.data ? [...notes.data.core_fields, ...notes.data.fields].map((field) => field.label) : [];
  const all = [...new Set([...said, ...labels])];
  if (rest.length > 0) return <NotesOf key={rest[0].id} jobs={rest} said={all} />;
  if (all.length > 0) return all.join(", ");
  return notes.isError ? NOT_LOADED : "Only a call's basics";
}
