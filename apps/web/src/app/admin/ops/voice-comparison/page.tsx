"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";

import {
  identityAnswerPending,
  useAdminAccess,
  useAdminMe,
} from "@/app/admin/access";
import { Refused } from "@/components/admin/readFailure";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { useComparisonRounds, useComparisonSetup } from "@/lib/api/opsVoiceComparison";
import { PRIMARY_BUTTON, formatCountOf } from "@/components/ui";
import { useCopilotSurface } from "@/lib/copilot/registry";

import { VoiceComparisonScreen } from "./VoiceComparisonScreen";

const ROUTE = "/admin/ops/voice-comparison";

/**
 * The blind voice comparison (D-946): Cartesia and Sarvam voices on the same Telugu lines,
 * rated without knowing which provider spoke, to decide Studio's voice provider. No client
 * is affected by anything here.
 *
 * `ops:manage` gates every read, asked of `GET /v1/admin/me` first so a session without it
 * sends nothing it can only be refused. No `<h1>`: the shell prints the nav label.
 */
export default function VoiceComparisonPage() {
  const access = useAdminAccess("ops:manage", "run the blind voice comparison");
  const identityLoading = identityAnswerPending(useAdminMe());
  const ready = !identityLoading && !access.refused;

  useCopilotSurface({
    route: ROUTE,
    title: "Voice comparison",
    realm: "admin",
    fields: [],
    // Nothing here is the assistant's to fill: a rating is the listener's own judgement.
    apply: () => undefined,
    facts: [
      {
        key: "blind",
        label: "Providers",
        value: "hidden until the round is finished",
      },
    ],
  });

  // The same queries the screen reads, so the sentence costs no request of its own.
  const setupRead = useComparisonSetup(ready);
  const roundsRead = useComparisonRounds(ready);
  const setup = setupRead.data;
  const rounds = roundsRead.data?.rounds;
  const finished = rounds?.filter((round) => round.finished_at).length ?? 0;

  // The open round is in the address, so a reload keeps it and the browser's Back returns to the list.
  const router = useRouter();
  const asked = useSearchParams().get("round");
  const [roundId, setRoundId] = useState(asked);
  useEffect(() => setRoundId(asked), [asked]);
  const [adding, setAdding] = useState(false);
  // With no round to go on with, the form is the page.
  const starting = adding || rounds?.length === 0;

  return (
    <PageStack>
      <PageTop
        back={roundId !== null ? { href: ROUTE, label: "All rounds" } : undefined}
        actions={
          roundId === null && rounds && !starting ? (
            <button type="button" className={PRIMARY_BUTTON} onClick={() => setAdding(true)}>
              <Plus aria-hidden className="h-4 w-4" />
              New round
            </button>
          ) : undefined
        }
        summaryPending={(identityLoading || setupRead.isLoading || roundsRead.isLoading) && "Ready to compare. 4 rounds so far, 3 finished."}
        summary={
          <>
            {setup && rounds ? (
              <>
                {[setup.sarvam_ready, setup.cartesia_ready, setup.gnani_ready].filter(Boolean).length > 1
                  ? "Ready to compare. "
                  : ""}
                <b>
                  {formatCountOf(rounds.length, "round")}
                </b>{" "}
                so far, {finished} finished.{" "}
              </>
            ) : null}
            Hear Cartesia, Sarvam and Gnani on the same lines, blind. No client is affected.
          </>
        }
      />
      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : (
        <VoiceComparisonScreen
          enabled={ready}
          roundId={roundId}
          onOpen={(id) => {
            setAdding(false);
            setRoundId(id);
            router.push(`${ROUTE}?round=${encodeURIComponent(id)}`, { scroll: false });
          }}
          starting={starting}
          onCancel={adding && rounds && rounds.length > 0 ? () => setAdding(false) : undefined}
        />
      )}
    </PageStack>
  );
}
