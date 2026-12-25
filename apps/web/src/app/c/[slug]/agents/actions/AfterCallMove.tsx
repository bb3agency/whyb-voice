"use client";

/**
 * AN INTEGRATION SET UP TO RUN AFTER THE CALL, and where that work lives now: after-call work is
 * a Follow-up, and call results reach a sheet or the client's own system from "Results go to".
 * An older one keeps running until its owner moves it, so nothing they relied on stops silently.
 *
 * The move is never automatic. Setting up the other one and leaving this on would send twice, so
 * the notice says to switch this off after. A CRM record has no destination of its own, so its
 * move is one button that keeps it and runs it during the call.
 */

import Link from "next/link";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NoticeBox, ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useSaveSetups, type ActionSetup } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";

import { hasForm } from "./IntegrationForm";
import { afterCallHome } from "./jobs";
import { fromParam, toParam } from "./params";

export function AfterCallMove({ setup, session }: { setup: ActionSetup; session: Session }) {
  const { href } = useClientRealm();
  const save = useSaveSetups(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const home = afterCallHome(setup);
  const { kind } = setup;

  if (home === "during_call" && hasForm(kind)) {
    return (
      <NoticeBox
        tone="info"
        title="This runs after each call"
        action={
          <ActionButton
            type="button"
            status={feedback.status}
            successLabel="Moved"
            onClick={() =>
              save.mutate([
                {
                  id: setup.id,
                  body: {
                    kind,
                    provider: setup.provider,
                    name: setup.name,
                    description: setup.description,
                    trigger: "during_call",
                    pre_call_message: setup.pre_call_message,
                    credential_id: setup.credential_id,
                    params: setup.params.map((p) => toParam(fromParam(p))),
                    config: setup.config,
                  },
                },
              ])
            }
          >
            Run it during the call
          </ActionButton>
        }
      >
        Integrations now run while the caller is on the line.
        {save.isError ? <ProblemNotice error={save.error} /> : null}
      </NoticeBox>
    );
  }
  return (
    <NoticeBox
      tone="info"
      title="This runs after each call"
      action={
        home === "follow_ups" ? (
          <Link className={SECONDARY_BUTTON_SM} href={href(`/c/${session.orgSlug}/follow-ups`)}>
            Make a Follow-up
          </Link>
        ) : undefined
      }
    >
      {home === "integrations"
        ? "Call results now go out from Integrations, under “Results go to”."
        : "After-call steps now live in Follow-ups."}{" "}
      Set it up there, then switch this off for each agent, so nothing is sent twice.
    </NoticeBox>
  );
}
