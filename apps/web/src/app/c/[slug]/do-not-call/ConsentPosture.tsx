"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { UserCheck } from "lucide-react";

import { OpenUnder, RowInfo, SentenceCard, SentenceRow } from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, Skeleton, ToggleSwitch } from "@/components/ui";
import { type Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import {
  useOutboundConsentPolicy,
  useSetOutboundConsentPolicy,
} from "@/lib/api/outboundConsent";

import { DNC_COPY as COPY, DNC_KEPT as KEPT } from "./copy";

/**
 * Whether this account dials a number with no opt-in on file: one setting, one switch.
 *
 * The two sentences under the name are what keep the switch from reading as permission,
 * so both stay on screen in BOTH positions and never move behind an ⓘ (UX-DOCTRINE §8.7):
 * the person most likely to misread "off" is the one who has just turned it off.
 */
export function ConsentPosture({
  session,
  saidAbove = false,
}: {
  session: Session;
  /** The page already says why this person cannot change it. */
  saidAbove?: boolean;
}) {
  const policy = useOutboundConsentPolicy(session);
  const set = useSetOutboundConsentPolicy(session);
  // The switch says it is saving and saved, and a failure is said under it: nothing is toasted.
  const setFeedback = useActionFeedback(set, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "change who this account may call");
  const enabled = policy.data?.outbound_requires_consent;

  if (enabled === undefined)
    return (
      <Panel>
        {policy.error != null ? (
          <ProblemNotice error={policy.error} what="This setting did not load." onRetry={() => void policy.refetch()} />
        ) : (
          <Skeleton rows={1} label={COPY.postureSaving} />
        )}
      </Panel>
    );
  return (
    <SentenceCard heading="h2" title={COPY.postureHeading}>
      <SentenceRow
        icon={UserCheck}
        place="green"
        plain
        end={
          <ToggleSwitch
            label={<span className="sr-only">{COPY.postureLabel}</span>}
            checked={enabled}
            disabled={!write.allowed}
            status={setFeedback.status}
            onChange={(next) => setFeedback.run(next)}
          />
        }
      >
        <span aria-hidden>{COPY.postureLabel}</span>
        <RowInfo about="the opt-in setting">
          <p>{COPY.postureHint}</p>
          <p>{enabled ? COPY.postureOnWhy : COPY.postureOffWhy}</p>
        </RowInfo>
        <span className="mt-0.5 block text-meta text-ink-muted">
          {enabled ? KEPT.postureOn : KEPT.postureOff} {KEPT.notPermission}
        </span>
        {!saidAbove && write.reason ? <span className="mt-0.5 block text-meta text-ink-muted">{write.reason}</span> : null}
        <OpenUnder open={policy.error != null || set.error != null}>
          {policy.error != null ? (
            <ProblemNotice error={policy.error} what="This setting did not load." onRetry={() => void policy.refetch()} />
          ) : null}
          {set.error != null ? <ProblemNotice error={set.error} /> : null}
        </OpenUnder>
      </SentenceRow>
    </SentenceCard>
  );
}
