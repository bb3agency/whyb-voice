"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { Section } from "@/components/console/section";
import { ProblemNotice, RestrictionNote, Skeleton, ToggleSwitch } from "@/components/ui";
import { type Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import {
  useOutboundConsentPolicy,
  useSetOutboundConsentPolicy,
} from "@/lib/api/outboundConsent";

import { DNC_COPY as COPY, DNC_KEPT as KEPT } from "./copy";

const LABEL = COPY.postureLabel;

const LAST_WORD = KEPT.notPermission.lastIndexOf(" ") + 1;

/**
 * Whether this account dials a number with no opt-in on file: one setting, one switch.
 *
 * The two sentences under the row are what keep the switch from reading as permission,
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

  return (
    <Section panel title={COPY.postureHeading}>
        {policy.isPending && <Skeleton rows={1} label={COPY.postureSaving} />}
        {policy.error != null && <ProblemNotice error={policy.error} what="This setting did not load." onRetry={() => void policy.refetch()} />}
        {enabled !== undefined && (
          <>
            {/* The whole label is the switch's target, not a bare 20px track: a setting row
                whose control is a lone switch would be too small a target on a phone. */}
            <ToggleSwitch
              label={LABEL}
              hint={COPY.postureHint}
              checked={enabled}
              disabled={!write.allowed}
              status={setFeedback.status}
              onChange={(next) => setFeedback.run(next)}
            />
            <div className="mt-3 space-y-1">
              <p className="text-meta text-ink-muted">{enabled ? KEPT.postureOn : KEPT.postureOff}</p>
              <p className="text-meta text-ink-muted">
                {KEPT.notPermission.slice(0, LAST_WORD)}
                {/* The ⓘ never stands on a line of its own. */}
                <span className="whitespace-nowrap">
                  {KEPT.notPermission.slice(LAST_WORD)}{" "}
                  <InfoTip label="the opt-in setting">
                    <p>{enabled ? COPY.postureOnWhy : COPY.postureOffWhy}</p>
                  </InfoTip>
                </span>
              </p>
            </div>
            <div className="mt-3 space-y-3 empty:hidden">
              {saidAbove ? null : <RestrictionNote reason={write.reason} />}
              {set.error != null && <ProblemNotice error={set.error} />}
            </div>
          </>
        )}
    </Section>
  );
}
