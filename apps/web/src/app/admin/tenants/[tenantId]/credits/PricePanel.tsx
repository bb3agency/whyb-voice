"use client";

import { useState } from "react";
import { Tag } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { Drawer } from "@/components/console/drawer";
import {
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatINRExact,
  formatIST,
  hasNonZeroDigit,
} from "@/components/ui";
import { Why } from "@/components/why";
import { useClientPrice, type ClientPrice } from "@/lib/api/clientPrice";
import { formatPayableINR } from "@/lib/numberDisplay";

import { ClientRow } from "../clientRows";
import { ROW } from "../tenantSections";
import { EndPriceForm, SetPriceForm } from "./PriceForms";

/**
 * WHAT THIS CLIENT PAYS FOR A MINUTE (D-1183): the standard price, or the one agreed with them.
 * It prices every rupee of credit they buy or are given, so it is said beside the wallet.
 */
export function PriceRow({
  tenantId,
  clientName,
  heldInr,
  ready,
}: {
  tenantId: string;
  clientName: string;
  /** The credit in their open purchases, or null when they hold none. */
  heldInr: string | null;
  /** Whether what they hold has been read: a price is not changed before it is known. */
  ready: boolean;
}) {
  const price = useClientPrice(tenantId);
  const write = useAdminAccess("admin:tenants", "set this client's price");
  const [open, setOpen] = useState<"set" | "end" | null>(null);

  // While a form is open it stays, with its receipt, whatever a later read says.
  const failed = price.isError && open === null;
  const state = failed ? undefined : price.data;
  const set = state?.special ? state.history[0] : undefined;
  const mayChange = state !== undefined && ready && !state.not_available && !write.reason;

  return (
    <>
    <ClientRow
      id={ROW.price}
      title="Price a minute"
      tone="test"
      icon={Tag}
      failed={failed}
      value={state?.voices.map((voice) => `${voice.label} ${formatPayableINR(voice.pays_inr_per_min)}`).join(", ")}
      chip={state?.special ? "Special" : undefined}
      chipTone="ok"
      action={
        mayChange ? (
          <button type="button" className={SECONDARY_BUTTON_SM} aria-label="Change the price a minute" onClick={() => setOpen("set")}>
            Change
          </button>
        ) : undefined
      }
    >
    {failed ? (
      <ProblemNotice what="This client's price did not load." error={price.error} onRetry={() => price.refetch()} />
    ) : !state ? (
      <Skeleton rows={2} />
    ) : (
    <>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {state.voices.map((voice) => (
          <div key={voice.voice}>
            <dt className="text-meta text-ink-muted">{voice.label}</dt>
            <dd className="text-heading tabular-nums text-ink">{formatINRExact(voice.pays_inr_per_min)}</dd>
            {state.special && (
              <dd className="text-meta text-ink-muted">Standard {formatINRExact(voice.standard_inr_per_min)}</dd>
            )}
          </div>
        ))}
      </dl>

      {!state.special && <p className="mt-3 text-body text-ink-muted">The standard price.</p>}

      {set && (
        <p className="mt-3 text-body text-ink-muted">
          Set {formatIST(set.set_at, { year: true })}
          {set.set_by_name ? ` by ${set.set_by_name}` : ""}. “{set.reason}”
        </p>
      )}

      {state.special && hasNonZeroDigit(state.held_above_price_inr) && (
        <p className="mt-3 text-body text-ink-muted">
          {formatINRExact(state.held_above_price_inr)} they hold was bought at a higher price. It keeps it, and is used first.
        </p>
      )}

      {state.not_available ? (
        <p className="mt-3 text-body text-ink-muted">{state.not_available}</p>
      ) : write.reason ? (
        <div className="mt-3">
          <RestrictionNote reason={write.reason} />
        </div>
      ) : mayChange ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen("set")}>
            {state.special ? "Change the price" : "Set a special price"}
          </button>
          {state.special && (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen("end")}>
              Back to standard
            </button>
          )}
        </div>
      ) : null}

      {/* The price in force is said above, so it is not among the earlier ones. */}
      {state.history.length > (set ? 1 : 0) && <PriceHistory history={set ? state.history.slice(1) : state.history} />}

    </>
    )}
    </ClientRow>
      {state && (
      <Drawer
        open={open !== null}
        onClose={() => setOpen(null)}
        title={open === "end" ? "Back to the standard price" : "Special price"}
        description={clientName}
        width="lg"
      >
        {open === "set" && (
          <SetPriceForm
            tenantId={tenantId}
            clientName={clientName}
            price={state}
            heldInr={heldInr}
            onClose={() => setOpen(null)}
          />
        )}
        {open === "end" && (
          <EndPriceForm tenantId={tenantId} clientName={clientName} price={state} onClose={() => setOpen(null)} />
        )}
      </Drawer>
      )}
    </>
  );
}

function PriceHistory({ history }: { history: ClientPrice["history"] }) {
  return (
    <Why label="Earlier prices" className="mt-3">
      <ul className="space-y-2">
        {history.map((row) => (
          <li key={row.set_at}>
            <span className="text-ink">
              {row.clear_inr_per_min === null || row.studio_inr_per_min === null
                ? "Standard price"
                : `Clear ${formatINRExact(row.clear_inr_per_min)}, Studio ${formatINRExact(row.studio_inr_per_min)}`}
            </span>
            , {formatIST(row.set_at, { year: true })}
            {row.set_by_name ? `, ${row.set_by_name}` : ""}. “{row.reason}”
          </li>
        ))}
      </ul>
    </Why>
  );
}
