"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ExistingNumberGuide } from "@/components/forwarding/ExistingNumberGuide";
import { dismissExistingNumberOffer } from "@/components/forwarding/existingNumberOffer";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { useOpenPage } from "@/components/leaveGuard";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { Section } from "@/components/console/section";
import { PRIMARY_BUTTON, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton, formatPhone } from "@/components/ui";
import { useForwarding } from "@/lib/api/forwarding";
import { useOwnAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ADD_ANOTHER, EXISTING_SECTION } from "@/lib/phoneNumbersSection";

import { SETUP } from "../../_ui/copy";

/**
 * ONBOARDING: "Use your existing number" (D-746), offered once the business has its
 * WHYB Voice number. Skippable; skipping only hides the prompt on this device. `?add=1` runs
 * it again for one more number, up to the most the account may have.
 */
export function ExistingNumberScreen() {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const openPage = useOpenPage();
  const slug = session.orgSlug;
  const forwarding = useForwarding(session);
  const write = useOwnAccess(session, "org:manage", "set up your existing number");
  const adding = `add=${useSearchParams().get("add")}` === ADD_ANOTHER;
  const settings = href(`/c/${slug}/phone-number?section=${EXISTING_SECTION}`);
  const data = forwarding.data;
  const canStart =
    data !== undefined && (data.lines.length === 0 || (adding && data.lines.length < data.max_lines));
  // Saving puts the number on the list, which is read again at once. Without this the codes the
  // owner has to dial would be replaced by "already set up" the moment they appear.
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (canStart) setStarted(true);
  }, [canStart]);
  const leave = () => {
    if (adding) {
      openPage(settings);
      return;
    }
    dismissExistingNumberOffer(slug);
    openPage(href(`/c/${slug}`));
  };

  let body;
  if (forwarding.isLoading) {
    body = (
      <Panel>
        <Skeleton rows={4} label="Loading your numbers" />
      </Panel>
    );
  } else if (!data) {
    body = (
      <Panel>
        <ProblemNotice what="Your numbers did not load." error={forwarding.error ?? new Error("Your numbers did not load.")} onRetry={() => void forwarding.refetch()} />
      </Panel>
    );
  } else if (data.whyb_numbers.length === 0) {
    body = (
      <Section panel title={SETUP.needNumber}>
        <p className="text-body text-ink-muted">{SETUP.needNumberHint}</p>
        <Link href={href(`/c/${slug}/phone-number`)} className={`${PRIMARY_BUTTON} mt-4 max-sm:w-full`}>
          {SETUP.needNumberAction}
        </Link>
      </Section>
    );
  } else if (!canStart && !started) {
    body = (
      <Section panel title={SETUP.existingDone}>
        <ul className="space-y-1 text-body tabular-nums text-ink">
          {data.lines.map((line) => (
            <li key={line.id}>{formatPhone(line.e164)}</li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={settings} className={SECONDARY_BUTTON}>
            {SETUP.existingSettings}
          </Link>
          {write.allowed && data.lines.length < data.max_lines && (
            <Link href={href(`/c/${slug}/phone-number/existing-number?${ADD_ANOTHER}`)} className={SECONDARY_BUTTON}>
              {SETUP.existingAdd}
            </Link>
          )}
        </div>
      </Section>
    );
  } else if (write.reason) {
    // On a phone the steps cover the page, so beside them this sentence would never be read.
    body = (
      <Panel>
        <RestrictionNote reason={write.reason} />
      </Panel>
    );
  } else {
    // The step flow draws its own sheet, so it stands on the canvas.
    body = (
      <div className="w-full [--scroll-ground:var(--surface)]">
        <ExistingNumberGuide
          session={session}
          whybNumbers={data.whyb_numbers}
          lines={data.lines}
          allowed={write.allowed}
          testingAvailable={data.testing_available}
          onSkip={leave}
          onDone={() => router.push(settings)}
        />
      </div>
    );
  }

  return (
    <PageStack>
      <PageTop
        title={SETUP.existingTitle}
        back={{ href: settings, label: "Phone numbers" }}
        summary={SETUP.existingHint}
      />
      {data && forwarding.error ? (
        // The steps stay: a code half dialled, or a number just typed, is in them.
        <Panel>
          <ReadAgainFailed what="Your numbers did not load again." read={forwarding} />
        </Panel>
      ) : null}
      {body}
    </PageStack>
  );
}
