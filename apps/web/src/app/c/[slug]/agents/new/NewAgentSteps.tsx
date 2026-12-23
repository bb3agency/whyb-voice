"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { AgentMark } from "@/components/console/agentMark";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { ANY_LENGTH_LABEL, PRIMARY_BUTTON } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { GiveItAJob } from "./GiveItAJob";
import type { CreatedAgent } from "./NameStep";
import { VoiceStep } from "./VoiceStep";
import { NEW_AGENT_STEPS } from "./setupStep";
import { NEW_AGENT } from "../../_ui/copy";

/**
 * STEP 2 OF A NEW AGENT, AND THE FINISH (founder, 16 Nov 2026: name, voice, done), whichever
 * form made it. The agent exists, so the voice step edits that draft and can be skipped; the
 * finish gives it a job, an Inbound line or a campaign, because that is where what it says is
 * written. Trying it on the business alone is on its own page.
 */
export function NewAgentSteps({
  slug,
  agent,
  at,
  voice,
  onStep,
}: {
  slug: string;
  agent: CreatedAgent;
  at: "voice" | "job";
  /** Whether a voice was chosen on the way to the finish. */
  voice: "done" | "skipped";
  onStep: (step: "voice" | "job", voice: "done" | "skipped") => void;
}) {

  useCopilotSurface({
    route: `/c/${slug}/agents/new`,
    title: `New agent: ${agent.name}`,
    realm: "client",
    fields: [],
    facts: [
      { key: "just_created", label: "An agent was just created on this screen", value: "yes, switched off" },
      { key: "agent_id", label: "Agent id", value: agent.id },
      { key: "agent_name", label: "Agent name", value: agent.name },
      {
        key: "step",
        label: "Step on screen",
        value: at === "job" ? "finished: give it a job" : NEW_AGENT_STEPS[1].label,
      },
    ],
    apply: noFill,
    // The agent exists: nothing on these screens is lost by leaving them.
    unsaved: false,
  });

  if (at === "job") return <Finish slug={slug} agent={agent} voice={voice} onChooseVoice={() => onStep("voice", voice)} />;

  const leave = (left: "done" | "skipped") => onStep("job", left);
  return (
    <div className="settings-enter">
      <VoiceStep agentId={agent.id} onNext={() => leave("done")} onSkip={() => leave("skipped")} />
    </div>
  );
}

/** The finish: the agent is made; give it a voice if it has none, then a job. */
function Finish({
  slug,
  agent,
  voice,
  onChooseVoice,
}: {
  slug: string;
  agent: CreatedAgent;
  voice: "done" | "skipped";
  onChooseVoice: () => void;
}) {
  const { href } = useClientRealm();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const chosen = voice === "done";

  return (
    <Panel className="settings-enter">
      <section aria-labelledby="new-agent-finished">
        <div className="flex items-center gap-3">
          <AgentMark id={agent.id} name={agent.name} size="lg" />
          <h2
            id="new-agent-finished"
            ref={heading}
            tabIndex={-1}
            className="min-w-0 text-balance text-title text-ink [overflow-wrap:anywhere] focus:outline-none"
          >
            {agent.name} is set up
          </h2>
        </div>
        <p className="mt-3 text-body text-ink">
          {chosen ? "Voice chosen. Now give it a job." : "Voice not chosen yet. Choose one, then give it a job."}
        </p>
        <p className="mt-1 text-meta text-ink-muted">{NEW_AGENT.jobHint}</p>

        <div className="mt-5 flex flex-wrap items-start gap-3">
          {chosen ? null : (
            <button type="button" className={PRIMARY_BUTTON} onClick={onChooseVoice}>
              Choose a voice
            </button>
          )}
          <GiveItAJob agentId={agent.id} slug={slug} first={chosen} />
        </div>
        {/* One under the other on a phone, where side by side they broke into uneven rows. */}
        <ul className="mt-5 flex flex-col items-start gap-x-5 border-t border-line pt-3 sm:flex-row">
          <li>
            <Link href={href(`/c/${slug}/agents/${agent.id}?section=training`)} className={TEXT_ACTION}>
              Try it on your business
            </Link>
          </li>
          <li className="min-w-0">
            <Link href={href(`/c/${slug}/agents/${agent.id}`)} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
              Open {agent.name}
            </Link>
          </li>
        </ul>
      </section>
    </Panel>
  );
}
