"use client";

import { useState, type ReactNode } from "react";

import { CopyButton } from "@/components/interior/copy-button";
import { DANGER_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON, formatIST } from "@/components/ui";
import { leavesDoubt } from "@/lib/api/afterWrite";
import { API_BASE, ApiProblem } from "@/lib/api/client";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { PushSetup } from "./PushSetup";
import { CODE } from "./styles";

export interface IssuedSecret {
  /** Null for Meta: the client brought their own App Secret, so nothing was minted. */
  secret: string | null;
  header: string;
  /** Set on create; a rotation does not move the address. */
  path: string | null;
  /** When the previous secret stops working, on a rotation with a grace window. */
  expiresAt: string | null;
  /** A pushed sender's address with its secret in it (D-942); null for every other kind. */
  pushPath?: string | null;
  /** A Meta source just added: its set-up has more to paste than this address. */
  metaId?: string;
  /** The source's kind, which picks the set-up steps for a pushed sender. */
  source?: string;
}

/**
 * Closing the drawer that shows a value nothing can read again. Until something was copied or
 * "I've saved it" pressed, the cross, Escape and the scrim ask first: `close` is the drawer's
 * `onClose`, `footer` its buttons, `onCopied` goes on the notice.
 */
export function useIssuedClose(
  issued: IssuedSecret | null,
  onClose: () => void,
  onFinishMeta?: (sourceId: string) => void,
) {
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const onlyOnce = issued !== null && Boolean(issued.secret ?? issued.pushPath);
  // A reload would take the only copy with it, so the browser asks first.
  useUnsavedGuard(onlyOnce && !copied);
  const finish = () => {
    setCopied(false);
    setAsking(false);
    onClose();
  };
  return {
    close: () => (onlyOnce && !copied && !asking ? setAsking(true) : finish()),
    onCopied: () => setCopied(true),
    footer: asking ? (
      <>
        <p role="alert" className="basis-full text-meta text-ink">
          Nothing is copied yet, and we will not show it again.
        </p>
        <button type="button" onClick={() => setAsking(false)} className={SECONDARY_BUTTON}>
          Keep open
        </button>
        <button type="button" onClick={finish} className={DANGER_BUTTON}>
          Close without it
        </button>
      </>
    ) : issued?.metaId && onFinishMeta ? (
      <>
        <button type="button" onClick={finish} className={SECONDARY_BUTTON}>
          Later
        </button>
        <button type="button" onClick={() => onFinishMeta(issued.metaId as string)} className={PRIMARY_BUTTON}>
          Finish Meta set-up
        </button>
      </>
    ) : (
      <button type="button" onClick={finish} className={PRIMARY_BUTTON}>
        {onlyOnce ? "I\u2019ve saved it" : "Done"}
      </button>
    ),
  };
}

/**
 * What a create or a rotation just issued, each value with its own copy button.
 *
 * The secret exists in plaintext only in this response: nothing re-reads it, so the
 * sentence that says so is the first thing on the panel and is not softened. A pushed
 * sender gets ONE thing to copy, the address with the secret in it, and where to paste it.
 */
export function IssuedSecretNotice({ issued, onCopied }: { issued: IssuedSecret; onCopied: () => void }) {
  return (
    // A copy by hand (select, then Ctrl+C) counts as much as the button.
    <div
      onCopy={onCopied}
      onClickCapture={(event) => {
        if ((event.target as Element).closest("button")) onCopied();
      }}
    >
      <Issued issued={issued} />
    </div>
  );
}

function Issued({ issued }: { issued: IssuedSecret }) {
  if (issued.pushPath) {
    const address = `${API_BASE}${issued.pushPath}`;
    return (
      <div className="space-y-4 text-body">
        <p className="font-semibold text-ink">Copy this address now. We will not show it again.</p>
        <CopyRow label="Address" value={address} copyLabel="Copy address" />
        {issued.source ? <PushSetup source={issued.source} address={address} /> : null}
        {issued.expiresAt && (
          <p className="text-ink-muted">
            The old address keeps working until {formatIST(issued.expiresAt)}.
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4 text-body">
      {issued.secret ? (
        <>
          <p className="font-semibold text-ink">Copy this secret now. We will not show it again.</p>
          <CopyRow label="Secret" value={issued.secret} copyLabel="Copy secret" />
          <CopyRow
            label="Name of the header"
            value={issued.header}
            copyLabel="Copy header name"
            hint="Your form sends the secret under this name, every time."
          />
        </>
      ) : (
        <p className="font-semibold text-ink">
          {issued.path ? "Copy this address into Meta." : "Saved. Nothing new to copy."}
        </p>
      )}
      {issued.path && (
        <CopyRow
          label="Address"
          value={`${API_BASE}${issued.path}`}
          copyLabel="Copy address"
          hint="Send people here."
        />
      )}
      {issued.expiresAt && (
        <p className="text-ink-muted">
          The old secret works until {formatIST(issued.expiresAt)}. Update your form before then.
        </p>
      )}
      {issued.expiresAt === null && issued.path === null && (
        <p className="text-ink-muted">The old secret has stopped working.</p>
      )}
    </div>
  );
}

/**
 * Under the refusal of a press that makes something with a secret in its answer: when no answer
 * came, the thing may exist with a secret nobody saw, and pressing again makes a second one.
 */
export function SecretNeverSeen({ error, children }: { error: unknown; children: ReactNode }) {
  const lost = error instanceof ApiProblem && leavesDoubt(error) && (error.status === 0 || error.status >= 500);
  return lost ? <p className="mt-2 text-meta text-ink-muted">{children}</p> : null;
}

export function CopyRow({
  label,
  value,
  copyLabel,
  hint,
}: {
  label: string;
  value: string;
  copyLabel: string;
  hint?: ReactNode;
}) {
  return (
    <div>
      <p className="text-meta text-ink-muted">{label}</p>
      <div className="mt-1 flex items-center gap-1 rounded bg-surface-muted pr-1">
        <code className={`${CODE} min-w-0 flex-1`}>{value}</code>
        <CopyButton value={value} label={copyLabel} />
      </div>
      {hint && <p className="mt-1 text-meta text-ink-faint">{hint}</p>}
    </div>
  );
}
