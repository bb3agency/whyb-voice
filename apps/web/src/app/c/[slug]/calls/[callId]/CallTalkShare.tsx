"use client";

/**
 * Two small call-page truths (W8.4): who talked more, and a link to send a team member.
 *
 * The link is the call's own console address. It opens only for someone signed in to this
 * business with access to calls, and shows the raw transcript only to a role that holds
 * `calls:read_raw`, as the page always does; there is no public link. An operator viewing
 * the account gets no link, since theirs would open the admin view.
 */

import { Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { CopyButton } from "@/components/interior/copy-button";
import { useLook } from "@/lib/look";
import { talkShare } from "@/lib/talkShare";
import { say } from "@/lib/words/say";

export const TALK_TITLE = () => say("Who talked more");
export const SHARE_LABEL = () => say("Copy link for your team");

export function CallTalkShare({
  turns,
  agentName,
  callPath,
  viewing,
}: {
  turns: readonly { speaker: string; text: string; phone_company?: boolean }[];
  agentName: string | null;
  /** The call's path in this console, made absolute here. */
  callPath: string;
  viewing: boolean;
}) {
  const share = talkShare(turns);
  const agent = agentName?.trim() || say("Agent");
  const look = useLook();
  // On a converted page the link is in the call's ⋯ menu.
  if (look && !share) return null;
  const body = (
    <div className={look ? "space-y-4" : "space-y-6"}>
      {share ? (
        <Section title={TALK_TITLE()} headingLevel={look ? 2 : 3} description={say("By words said.")}>
          <div
            role="img"
            aria-label={say("{agent} {agent2}%, caller {caller}%", { agent, agent2: share.agent, caller: share.caller })}
            className="flex h-2.5 overflow-hidden rounded-full bg-ink/[0.06]"
          >
            <span className="bg-brand" style={{ width: `${share.agent}%` }} />
            <span className="bg-ink-faint" style={{ width: `${share.caller}%` }} />
          </div>
          <p aria-hidden className="mt-2 flex justify-between gap-3 text-meta text-ink-muted">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {agent} {share.agent}%
            </span>
            <span className="shrink-0">{say("Caller {caller}%", { caller: share.caller })}</span>
          </p>
        </Section>
      ) : null}
      {viewing || look ? null : (
        <div className="space-y-1">
          <CopyButton
            variant="text"
            label={SHARE_LABEL()}
            value={typeof window === "undefined" ? callPath : `${window.location.origin}${callPath}`}
          />
          <p className="text-meta text-ink-muted">{say("Opens only for people on your team.")}</p>
        </div>
      )}
    </div>
  );
  return look ? <Panel>{body}</Panel> : body;
}
