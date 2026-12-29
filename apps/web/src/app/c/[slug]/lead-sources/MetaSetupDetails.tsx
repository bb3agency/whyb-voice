"use client";

import { useClientSession } from "@/lib/api/session";
import { AskUs } from "@/components/askUs/AskUs";
import { useState, type ReactNode } from "react";
import { Eye, EyeOff, Inbox } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { CopyButton } from "@/components/interior/copy-button";
import { NOTICE_BAR, NOTICE_BASE, SECONDARY_BUTTON_SM } from "@/components/ui";
import { API_BASE } from "@/lib/api/client";
import type { MetaSetup } from "@/lib/api/leadSources";

import { retrievalReason } from "@/lib/leadSourceRows";

import { CODE } from "./styles";

/**
 * The setup card's result — capability first, credential last and hidden.
 *
 * Order is the argument. `lead_retrieval_available` is an answer about THIS lead source,
 * not about the platform: the Graph adapter exists, but reading the answers a person
 * typed into a form needs a Page access token attached to this source, and until one is
 * every verified delivery lands as a RECORDED refusal. Someone about to spend twenty
 * minutes in the Meta App Dashboard should read that before they start, not discover it
 * in the rejections column afterwards — which is why the notice sits above the
 * credentials rather than in a footnote (the same argument `payment_capability` makes
 * about rendering a pay button for a deployment that cannot take payments).
 *
 * The reason is worded by `retrievalReason`, which has a general sentence for a code it does
 * not know, so a reason the server adds later never shows as a code.
 *
 * The verify token is treated as the credential the endpoint's own docstring says it
 * is: not fetched until asked for, never interpolated into a URL, and masked until
 * someone explicitly reveals it. It goes in Meta's "Verify token" FIELD — the callback
 * URL below carries no secret at all, which is what makes it safe to display.
 */
export function MetaSetupDetails({ setup }: { setup: MetaSetup }) {
  const session = useClientSession();
  const [revealed, setRevealed] = useState(false);
  // Absolute, because Meta needs a URL it can reach; built from the API base and the
  // server's own path so the two cannot disagree. It carries no credential — the token
  // goes in Meta's own field, and putting it here instead would publish it in every
  // access log between Meta and us.
  const callbackUrl = `${API_BASE}${setup.callback_path}`;

  return (
    <div className="space-y-4">
      {setup.lead_retrieval_available ? (
        <div className={`${NOTICE_BASE} ${NOTICE_BAR.ok}`}>
          <p className="font-semibold">Their answers will be collected.</p>
          <p className="mt-1">Everyone who fills in the form is saved.</p>
        </div>
      ) : (
        <div className={`${NOTICE_BASE} ${NOTICE_BAR.warn}`}>
          <p className="font-semibold">
            Their answers are not collected yet.
          </p>
          <p className="mt-1 flex items-center gap-1">
            <span>
              <AskUs session={session} kind="lead_ads_answers">
                Ask us before running ads
              </AskUs>
              . Nothing is lost.
            </span>
            <InfoTip label="why answers are not collected">
              <p>
                Every delivery is verified and kept below. Reading the answers needs this
                Page&apos;s access token, which we attach for you in minutes. Kept deliveries
                are read once it is in place.
              </p>
            </InfoTip>
          </p>
          <p className="mt-1 text-meta text-ink-muted">{retrievalReason(setup.lead_retrieval_reason)}</p>
        </div>
      )}

      <dl className="space-y-3">
        <SetupRow label="Callback URL" hint="Paste into “Callback URL” in Meta.">
          <CopyableValue value={callbackUrl} />
        </SetupRow>

        <SetupRow
          label="Verify token"
          hint="Paste into “Verify token” only. Never in the URL."
        >
          <div className="flex items-center gap-1">
            <code className={`${CODE} min-w-0 flex-1`}>{revealed ? setup.verify_token : "•".repeat(24)}</code>
            <button
              type="button"
              onClick={() => setRevealed((value) => !value)}
              className={SECONDARY_BUTTON_SM}
            >
              {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {revealed ? "Hide" : "Reveal"}
            </button>
            <CopyButton value={setup.verify_token} label="Copy verify token" />
          </div>
        </SetupRow>

        <SetupRow
          label="Subscribe your Page to"
          hint="Tick this when you subscribe your Page."
        >
          <code className={CODE}>{setup.subscribe_field}</code>
        </SetupRow>

        <SetupRow
          label="Name of the header"
          hint="For your Meta app's set-up. We check it every time."
        >
          <code className={CODE}>{setup.signature_header}</code>
        </SetupRow>
      </dl>

      {/* These details are what you PASTE somewhere else. Nothing in this response has
          seen Meta, so none of it is evidence that the connection works — and a client
          who reads a filled-in setup card as "connected" will point ad spend at a
          handshake that never completed. The inbox is the only witness. */}
      <p className="flex items-start gap-2 text-meta text-ink-muted">
        <Inbox className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          <span className="block">Showing these details does not connect anything.</span>
          <span className="block">Your first delivery below proves it.</span>
        </span>
      </p>
    </div>
  );
}
function SetupRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div>
      <dt className="text-body font-semibold text-ink">{label}</dt>
      <dd className="mt-1">{children}</dd>
      <p className="mt-1 text-meta text-ink-faint">{hint}</p>
    </div>
  );
}

function CopyableValue({ value }: { value: string }) {
  return (
    <div className="flex items-center gap-1">
      <code className={`${CODE} min-w-0 flex-1`}>{value}</code>
      <CopyButton value={value} label="Copy callback URL" />
    </div>
  );
}
