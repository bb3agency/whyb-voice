"use client";

import { AskUs } from "@/components/askUs/AskUs";
import Link from "next/link";

import { useActionFeedback } from "@/components/arc/feedback";
import { ModelTierSetting } from "@/components/modelTierSetting";
import { RowInfo, SettingLine } from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { NoticeBox } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import {
  platformDefaultTier,
  useSetOrganizationLlmDefault,
  type ClientLlmDefaults,
} from "@/lib/api/llmModels";
import { useClientRealm, useClientSession } from "@/lib/api/session";

/**
 * The account's model tier, given defaults that ARRIVED: the shared `ModelTierSetting` in its
 * organisation mode, plus how the tier is billed.
 *
 * Takes the payload rather than the query envelope: every sentence below is a claim about this
 * client's account, and a component that cannot see `undefined` cannot make one out of it.
 */
export function OrganizationDefault({
  defaults,
  slug,
}: {
  defaults: ClientLlmDefaults;
  slug: string;
}) {
  const { href } = useClientRealm();
  const session = useClientSession();
  const save = useSetOrganizationLlmDefault(session);
  // `ModelTierSetting` draws the save bar's faces and the refusal beside it, so a failure
  // stays inline. The bar closes on success and the summary row is off a phone's screen by then,
  // so a toast says it.
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: "Model saved" });
  /**
   * `org:manage` — the owner's own permission, the one that already governs the account's
   * settings and its spending limit. An operator in view-as holds it too (D-587).
   */
  const write = useWriteAccess(
    session,
    "org:manage",
    "change which AI model your agents use",
  );
  const platformDefault = platformDefaultTier(defaults.available);

  const choice = (
      <ModelTierSetting
        mode="organisation"
        name="organization-llm-default"
        catalogue={defaults}
        saved={defaults.default_llm_tier}
        followLabel={platformDefault?.label ?? defaults.effective_tier_label}
        followSurcharge={
          platformDefault?.client_surcharge_inr_per_minute ?? "0"
        }
        baselineSurcharge={defaults.in_force_surcharge_inr_per_minute}
        write={write}
        status={feedback.status}
        error={save.error}
        onSave={(tier, done) =>
          save.mutate({ default_llm_tier: tier }, { onSuccess: done })
        }
        // The tier marked as running is the one we INTEND to run; this says when it is not
        // the one answering yet. It changes what a call runs on, so it is a notice.
        notice={
          defaults.effective_is_available ? undefined : (
            <NoticeBox tone="warn" title={`${defaults.effective_tier_label} is not on yet`}>
              <p>
                Calls use our standard model.{" "}
                <AskUs session={session} kind="model_tier" subject={defaults.effective_tier ?? ""}>
                  Ask us to switch it on
                </AskUs>
              </p>
            </NoticeBox>
          )
        }
      />
  );
  // Nothing to choose and nothing extra to bill where the model is included (D-750).
  if (defaults.tier_choosable === false) return <Panel>{choice}</Panel>;
  return (
    <>
      {choice}
      <div>
      <SettingLine className="text-body leading-snug! text-ink-muted!">
        Added to your per-minute rate
        <RowInfo about="how the model is billed">
        <ul className="space-y-2">
          <li>Changing the model does not change the voice your callers hear.</li>
          <li>
            Some models add a per-minute charge. Each option shows it. &ldquo;No extra
            charge&rdquo; means nothing is added.
          </li>
          <li>
            {/* A SURCHARGE, not a replacement rate: the plan's per-minute rate is unchanged
              and this is added to it (`plans.llm_model_surcharge`). One span inside the
              flex <li>, so the link stays inline text rather than its own flex item. */}
            <span>
              A model&apos;s extra charge is added to your per-minute rate, as
              its own line. What you paid this month is on the{" "}
              <Link
                href={href(`/c/${slug}/billing?tab=usage`)}
                className="font-emphasis text-brand-strong underline underline-offset-2 dark:text-brand-bright touch:py-3.5"
              >
                Overview of Billing
              </Link>
              .
            </span>
          </li>
          <li>
            <span>
              Want one agent on a different model? Open it in{" "}
              <Link
                href={href(`/c/${slug}/agents`)}
                className="font-emphasis text-brand-strong underline underline-offset-2 dark:text-brand-bright touch:py-3.5"
              >
                Agents
              </Link>{" "}
              and change what it thinks at, under Settings. It keeps that choice.
            </span>
          </li>
        </ul>
        </RowInfo>
      </SettingLine>
      </div>
    </>
  );
}
