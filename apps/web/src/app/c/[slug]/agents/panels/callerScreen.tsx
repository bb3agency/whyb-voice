"use client";

/**
 * CALLER FOLLOWS ALONG ON A SCREEN (D-906): for an agent that walks callers through an app or
 * a website while they hold the phone. Off by default, because an agent talking to someone who
 * sees nothing must not name buttons.
 *
 * Whether to switch it on, and "Give callers time" (D-907) with it, is judged per agent from
 * what that agent does: its script, its small steps and its campaigns (founder, 5 Nov 2026;
 * `lib/api/callerHelp.ts`). The Overview asks the owner once (`CallerHelpSuggestion`); the
 * Settings rows say which is suggested for this agent and why.
 */

import { Smartphone } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowInfo, SentenceRow } from "@/components/callSentence";
import { NoticeBox, ProblemNotice, ToggleSwitch } from "@/components/ui";
import { useSetCallerScreen, type Agent } from "@/lib/api/agents";
import {
  useCallerHelp,
  useDismissCallerHelp,
  useTurnOnCallerHelp,
  type CallerHelpItem,
} from "@/lib/api/callerHelp";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";

/** "Suggested for Varsha: …", the line a Settings row shows under its name. */
export function suggestedFor(agentName: string, item: CallerHelpItem | undefined): string | null {
  return item?.suggested && item.reason ? `Suggested for ${agentName}: ${item.reason}` : null;
}

export function CallerScreen({ agent }: { agent: Agent }) {
  const session = useClientSession();
  const setScreen = useSetCallerScreen(session, agent.id);
  const feedback = useActionFeedback(setScreen, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "change how this agent guides callers");
  const suggested = suggestedFor(agent.name, useCallerHelp(session, agent.id).data?.screen_guide);
  const moreTime = (setScreen.data?.give_callers_time_settings?.length ?? 0) > 0;
  return (
    <SentenceRow
      icon={Smartphone}
      place="sea"
      plain
      end={
        <ToggleSwitch
          label={<span className="sr-only">Guide callers through their screen</span>}
          checked={agent.caller_has_screen}
          disabled={!write.allowed}
          status={feedback.status}
          onChange={(next) => setScreen.mutate({ enabled: next })}
        />
      }
    >
      Guides callers through their screen{" "}
      <span className="whitespace-nowrap">
        {suggested && !agent.caller_has_screen ? (
          <span data-place="evening" className="inline-block rounded-[7px] bg-(--place-tint) px-2 py-0.5 text-meta font-semibold text-(--place)">
            Suggested
          </span>
        ) : null}
        <RowInfo about="guiding callers">
          <p className="text-ink">{suggested ?? "For callers using your app or website."}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>The agent says what to tap using the words on the caller&apos;s screen.</li>
            <li>It gives one step, then waits until the caller says it is done.</li>
            <li>If a step did not work, it says that step again, more simply.</li>
            <li>It spells a web address one letter at a time.</li>
            <li>Leave it off for agents whose callers are not looking at a screen.</li>
          </ul>
        </RowInfo>
      </span>
      {moreTime ? (
        <span role="status" className="mt-0.5 block text-meta text-ink-muted">
          Callers now get more time to answer.
        </span>
      ) : null}
      <OpenUnder open={setScreen.error != null}>
        <ProblemNotice error={setScreen.error} />
      </OpenUnder>
    </SentenceRow>
  );
}

/**
 * The one question on the Overview, asked when this agent's own judgement suggests the screen
 * guide, "Give callers time", or both, and the owner has neither turned it on nor said "Not
 * now". One button turns on what is suggested; "Not now" is kept on the server, so it is not
 * asked again on another device. The reason is the judgement's, drawn from the agent's script;
 * what each setting does sits behind the ⓘ.
 */
export function CallerHelpSuggestion({ agent }: { agent: Agent }) {
  const session = useClientSession();
  const write = useWriteAccess(session, "org:manage", "change how this agent guides callers");
  const help = useCallerHelp(session, agent.id, { enabled: write.allowed });
  const turnOn = useTurnOnCallerHelp(session, agent.id);
  const turnOnFeedback = useActionFeedback(turnOn, { errorDisplay: "inline" });
  const notNow = useDismissCallerHelp(session, agent.id);
  const notNowFeedback = useActionFeedback(notNow, { errorDisplay: "inline" });

  const data = help.data;
  if (!write.allowed || !data) return null;
  const screen = data.screen_guide.ask;
  const time = data.give_time.ask;
  if (!screen && !time) return null;

  const reason = screen ? data.screen_guide.reason : data.give_time.reason;
  const label = screen && time ? "Switch both on" : screen ? "Guide them on screen" : "Give them time";
  return (
    <NoticeBox
      tone="info"
      title={
        screen
          ? `Do ${agent.name}'s callers follow along on their phone?`
          : `Do ${agent.name}'s callers need time to do what it asks?`
      }
      infoLabel="what these settings do"
      info={
        <ul className="list-disc space-y-1 pl-4">
          {screen && (
            <li>
              Guide callers on screen: the agent names what to tap and gives one step at a time.
            </li>
          )}
          {time && (
            <li>
              Patient calls: it waits while they do it, instead of asking again or hanging up.
            </li>
          )}
          <li>You can change either in Settings.</li>
        </ul>
      }
      action={
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton
            variant="secondary-sm"
            status={turnOnFeedback.status}
            disabled={notNow.isPending}
            onClick={() => turnOnFeedback.run({ screenGuide: screen, giveTime: time })}
            pendingLabel="Switching on…"
            successLabel="On"
          >
            {label}
          </ActionButton>
          <ActionButton
            variant="text"
            status={notNowFeedback.status}
            disabled={turnOn.isPending}
            onClick={() => notNowFeedback.run()}
          >
            Not now
          </ActionButton>
        </div>
      }
    >
      <p>{reason}</p>
      {turnOn.error != null && <ProblemNotice error={turnOn.error} />}
      {notNow.error != null && <ProblemNotice error={notNow.error} />}
    </NoticeBox>
  );
}
