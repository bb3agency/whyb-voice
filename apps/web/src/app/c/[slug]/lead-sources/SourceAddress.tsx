"use client";

import { Drawer } from "@/components/console/drawer";
import { MonoValue, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { API_BASE } from "@/lib/api/client";
import type { LeadSource } from "@/lib/api/leadSources";

import { formName } from "../campaigns/formParts";
import { CopyRow } from "./IssuedSecretNotice";
import { META_SOURCE, secretInAddress } from "./sourceKinds";

/**
 * What whoever sets the form up asks for: where it posts, and which secret we hold. An address that
 * carries its secret was shown once and is refused without it, so there is a new one to issue and
 * nothing here to copy. Meta signs what it sends with its app's secret and sends no header of ours.
 */
export function SourceAddress({
  source,
  header,
  canWrite,
  onClose,
  onRotate,
}: {
  source: LeadSource;
  header: string | undefined;
  canWrite: boolean;
  onClose: () => void;
  onRotate: (source: LeadSource) => void;
}) {
  const inside = secretInAddress(source);
  return (
    <Drawer
      open
      onClose={onClose}
      title={`Address of ${formName(source)}`}
      footer={
        <>
          <button type="button" className={SECONDARY_BUTTON} disabled={!canWrite} onClick={() => onRotate(source)}>
            {inside ? "Issue a new address" : "Issue a new secret"}
          </button>
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="space-y-4 text-body">
        {inside ? (
          <p className="text-ink">
            {"It was shown once, when it was made."} {"Lost it? Issue a new one."}
          </p>
        ) : (
          <>
            <p className="text-ink">Send these to whoever looks after your form.</p>
            <CopyRow label="Address" value={`${API_BASE}${source.ingest_path}`} copyLabel="Copy the address" />
            {header && source.source !== META_SOURCE ? <CopyRow label="Name of the header" value={header} copyLabel="Copy header name" hint="Your form sends the secret under this name, every time." /> : null}
          </>
        )}
        {/* The fingerprint, never the secret: enough to tell which key we hold. */}
        <p className="text-meta text-ink-muted">
          Source <MonoValue>{source.id.slice(-8)}</MonoValue>, secret no. <MonoValue>{source.secret_fingerprint}</MonoValue>
        </p>
      </div>
    </Drawer>
  );
}
