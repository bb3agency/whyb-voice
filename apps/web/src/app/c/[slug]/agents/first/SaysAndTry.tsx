"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Check, ChevronDown, PencilLine } from "lucide-react";

import { TEXT_ACTION } from "@/components/console/section";
import { PART, STAGE_ROWS } from "@/components/onboarding/stage";
import { Disclosure } from "@/components/ui";
import { useCampaignWorkspace } from "@/lib/api/campaignWorkspace";
import { useInboundLine } from "@/lib/api/inboundLines";
import type { CallScript } from "@/lib/api/script";
import { useClientRealm } from "@/lib/api/session";
import { workHref, type FirstWork } from "@/lib/firstAgent";


/** A step written as one long instruction is named by its beginning. */
const STEP_NAME_MAX = 80;

/** The work's saved script, from the read its own page makes. */
function useWorkScript(work: FirstWork): CallScript | null {
  const { session } = useClientRealm();
  const line = useInboundLine(session, work.kind === "line" ? work.id : "", work.kind === "line");
  const campaign = useCampaignWorkspace(session, work.kind === "campaign" ? work.id : "", work.kind === "campaign");
  return (work.kind === "line" ? line.data?.script : campaign.data?.script) ?? null;
}

interface CallStep {
  name: string;
  /** How the step sounds, in the call's language, where the script has an example of it. */
  line: string | null;
}

function stepsOf(script: CallScript, lang: string): CallStep[] {
  const stages = script.stages ?? [];
  if (stages.length > 0)
    return stages.map((stage, index) => ({
      name: stage.name.trim() || `Step ${index + 1}`,
      line: stage.scripts?.[lang]?.trim() || stage.sounds_like?.trim() || null,
    }));
  return (script.steps ?? []).map(({ instruction }) => ({
    name: instruction.length > STEP_NAME_MAX ? `${instruction.slice(0, STEP_NAME_MAX)}…` : instruction,
    line: null,
  }));
}

/**
 * HOW THE CALL GOES: the script as the path a call takes, ending where the owner wants it to end.
 * The script is what their answers became, so it is shown as a call and not as a list of settings;
 * its first words are said by the agent beside it (`AgentSays`) and not repeated here. Anything the
 * script does not have is left out, never shown as "0".
 */
export function HowTheCallGoes({
  work,
  lang,
  folded = false,
  changeable = true,
}: {
  work: FirstWork;
  lang: string;
  /** Behind its own title, where the call itself is what the step is for. */
  folded?: boolean;
  /** False while a call is on: its link would leave the call's own screen. */
  changeable?: boolean;
}) {
  const { session, href } = useClientRealm();
  const script = useWorkScript(work);
  if (script === null) return null;
  const steps = stepsOf(script, lang);
  const goal = script.goal?.trim() ?? "";
  const answers = script.faqs ?? [];
  const refusals = script.objections ?? [];
  const change = changeable ? (
    <Link href={href(workHref(session.orgSlug, work))} className={TEXT_ACTION}>
      <PencilLine aria-hidden className="h-4 w-4" />
      Change what it says
    </Link>
  ) : null;
  const path = (
    <>
      {steps.length > 0 || goal ? (
        <ol className="mt-4">
          {steps.map((step, index) => (
            <PathStop key={`${step.name}-${index}`} last={goal === "" && index === steps.length - 1}>
              {step.line ? (
                <details className="group/step">
                  <summary className="flex cursor-pointer list-none items-start gap-2 rounded-md touch:min-h-11 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1 break-words text-base leading-6 text-ink">{step.name}</span>
                    <ChevronDown
                      aria-hidden
                      className="mt-1 h-4 w-4 shrink-0 text-ink-muted transition-transform duration-(--duration-fast) group-open/step:rotate-180 motion-reduce:transition-none"
                    />
                  </summary>
                  <p lang={lang} className="mt-1 break-words text-base leading-relaxed text-ink-muted">
                    “{step.line}”
                  </p>
                </details>
              ) : (
                <p className="break-words text-base leading-6 text-ink">{step.name}</p>
              )}
            </PathStop>
          ))}
          {goal ? (
            <PathStop last end>
              <p className="break-words text-base leading-6 font-emphasis text-ink">
                <span className="sr-only">The goal: </span>
                {goal}
              </p>
            </PathStop>
          ) : null}
        </ol>
      ) : null}
      {answers.length > 0 || refusals.length > 0 ? (
        <div className={`mt-6 ${STAGE_ROWS}`}>
          {answers.length > 0 ? (
            <Disclosure variant="inline" headingLevel={4} title="What it can answer" status={counted(answers.length)}>
              <Exchanges lang={lang} pairs={answers.map((entry) => [entry.question, entry.answer])} />
            </Disclosure>
          ) : null}
          {refusals.length > 0 ? (
            <Disclosure
              variant="inline"
              headingLevel={4}
              title="If they say no or not now"
              status={counted(refusals.length)}
            >
              <Exchanges lang={lang} pairs={refusals.map((entry) => [entry.objection, entry.response])} />
            </Disclosure>
          ) : null}
        </div>
      ) : null}
    </>
  );
  if (folded)
    return (
      <Disclosure variant="inline" headingLevel={3} title="How the call goes">
        {path}
        <p className="py-2">{change}</p>
      </Disclosure>
    );
  return (
    <section aria-labelledby="how-the-call-goes">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 id="how-the-call-goes" className={PART}>
          How the call goes
        </h3>
        {change}
      </div>
      {path}
    </section>
  );
}

const counted = (count: number) => (count === 1 ? "1 answer" : `${count} answers`);

/** A stop on the path: a dot on one line, and the flag where the call is meant to end. */
function PathStop({ last, end = false, children }: { last: boolean; end?: boolean; children: ReactNode }) {
  return (
    <li className={`relative grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 ${last ? "" : "pb-4"}`}>
      {last ? null : <span aria-hidden className="absolute -bottom-2 left-[11px] top-3 w-0.5 bg-line" />}
      {end ? (
        <span aria-hidden className="relative grid size-6 place-items-center rounded-full bg-action text-on-action">
          <Check className="size-4" strokeWidth={3} />
        </span>
      ) : (
        <span aria-hidden className="relative mx-auto mt-1.5 size-3 rounded-full bg-brand ring-4 ring-surface" />
      )}
      <div className="min-w-0">{children}</div>
    </li>
  );
}

/** What the other person says, and under it what the agent answers. */
function Exchanges({ pairs, lang }: { pairs: readonly (readonly [string, string])[]; lang: string }) {
  return (
    <dl className="space-y-3 pb-3">
      {pairs.map(([said, answered], index) => (
        <div key={index} className="min-w-0">
          <dt className="break-words text-meta text-ink-muted">“{said}”</dt>
          <dd lang={lang} className="mt-0.5 break-words text-body leading-relaxed text-ink">
            {answered}
          </dd>
        </div>
      ))}
    </dl>
  );
}
