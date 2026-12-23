"use client";

import { useRef, useState } from "react";
import { Lock } from "lucide-react";

import { RowMenu, type RowMenuItem } from "@/components/arc/menu";
import { TEXT_ACTION } from "@/components/console/section";
import { formatIST } from "@/components/ui";
import { WrapAddress } from "@/components/wrapAddress";
import {
  ROLE_COPY,
  operatorLabel,
  selfAdministrationBlock,
  tierChangeTarget,
  type AdminRole,
  type Operator,
} from "@/lib/api/adminOperators";
import { lookup } from "@/lib/lookup";

import { EmailRetryPanel, EndStaySignedInPanel, ResendPanel, RevokePanel, RoleChangePanel } from "./rowConfirmations";
import { StatusPill } from "@/components/console/statusPill";

/** A role as a badge, from the wire string, never from a guess about seniority. */
function RoleBadge({ role }: { role: string }) {
  const copy = lookup(ROLE_COPY, role);
  // The top tier is amber, not green: it means the most power, not that something is well.
  // Fails visible: a tier this build has no word for still shows, with the wire string.
  return <StatusPill tone={role === "superadmin" ? "warn" : "neutral"}>{copy?.label ?? role}</StatusPill>;
}

/** Which confirmation, if any, this row has open. */
type RowAction = "role" | "revoke" | "resend" | "stay" | "email";

function LockLine({ children }: { children: string }) {
  return (
    <p className="mt-2 flex items-start gap-2 text-meta text-ink-muted">
      <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {children}
    </p>
  );
}

/**
 * The whole address on one line, cut before the @ when it does not fit; a press shows all of it,
 * because two accounts at one domain must be told apart and a phone has no hover.
 */
function Address({ email }: { email: string }) {
  const [whole, setWhole] = useState(false);
  const at = email.lastIndexOf("@");
  return (
    <button
      type="button"
      aria-expanded={whole}
      aria-label={email}
      onClick={() => setWhole((was) => !was)}
      className="flex max-w-full rounded-sm text-left text-meta text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:-my-3 touch:py-3"
    >
      {whole || at < 1 ? (
        <WrapAddress>{email}</WrapAddress>
      ) : (
        <>
          <span className="min-w-12 truncate">{email.slice(0, at)}</span>
          <span className="min-w-0 max-w-[75%] shrink-0 truncate">{email.slice(at)}</span>
        </>
      )}
    </button>
  );
}

export function OperatorRow({
  operator,
  viewerId,
  restriction,
}: {
  operator: Operator;
  viewerId: string | null;
  restriction: string | null;
}) {
  const [open, setOpen] = useState<RowAction | null>(null);
  // Held from the press: the list is read again behind the dialog, and a role somebody else (or
  // this very change, its answer lost) has moved by then would turn "make" into "take away".
  const [roleTo, setRoleTo] = useState<AdminRole | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const selfBlock = selfAdministrationBlock(operator, viewerId);
  const label = operatorLabel(operator);
  // `null` for a tier this build has no words for: it will not guess which way a change
  // would move them. Revoking needs no opinion about the tier, so it stays.
  const target = tierChangeTarget(operator);
  const actionable = selfBlock === null && restriction === null;

  const close = () => {
    setOpen(null);
    const menu = row.current?.querySelector<HTMLElement>('button[aria-haspopup="menu"]');
    // Your own row has no menu, only its address and Send again.
    (menu ?? row.current?.querySelector<HTMLElement>("button"))?.focus();
  };

  const items: RowMenuItem[] = [
    {
      id: "role",
      label: "Change role",
      disabled: target === null,
      hint: target === null ? "Role not recognised" : undefined,
      onSelect: () => {
        setRoleTo(target);
        setOpen("role");
      },
    },
    // Only for an account that never set a password: for anyone else it would be a
    // password reset, which the API refuses (`operator_already_activated`).
    ...(!operator.activated
      ? [{ id: "resend", label: "Resend setup link", onSelect: () => setOpen("resend") }]
      : []),
    // D-766: only offered while it is on, and only in the off direction.
    ...(operator.stay_signed_in
      ? [{ id: "stay", label: 'Switch off "Stay signed in"', onSelect: () => setOpen("stay") }]
      : []),
    { id: "revoke", label: "Remove access", tone: "danger", onSelect: () => setOpen("revoke") },
  ];

  return (
    <li ref={row} className="py-3 text-body first:pt-0 last:pb-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
              {operator.name ?? "No name on file"}
            </span>
            {selfBlock !== null && <span className="text-meta text-ink-muted">(you)</span>}
            <RoleBadge role={operator.role} />
            {!operator.activated && (
              <StatusPill tone="warn">Not joined yet</StatusPill>
            )}
            {operator.stay_signed_in && (
              <span className="text-meta text-ink-muted">Stays signed in</span>
            )}
            {/* On your own row too: it grants nothing, and no setup or reset link arrives until then. */}
            {operator.email_blocked && <StatusPill tone="warn">Emails to them bounce</StatusPill>}
            {operator.email_blocked && restriction === null && (
              <button
                type="button"
                className={`${TEXT_ACTION} mx-0`}
                aria-label={`Send again: emails to ${label}`}
                onClick={() => setOpen("email")}
              >
                Send again
              </button>
            )}
          </div>
          {operator.email ? (
            <Address email={operator.email} />
          ) : (
            <span className="block text-meta text-ink-muted">No address on file</span>
          )}
          <span className="block text-meta text-ink-muted">Added {formatIST(operator.created_at)}</span>
          {/* The lockout sentence where the controls would be: the API refuses both acts on
              your own account outright, so a disabled control would never be available. */}
          {selfBlock !== null ? (
            <LockLine>{selfBlock}</LockLine>
          ) : restriction !== null ? (
            <LockLine>{restriction}</LockLine>
          ) : (
            target === null && (
              <p className="mt-2 text-meta text-ink-muted">
                Unknown role <span className="font-mono">{operator.role}</span>. Only removing their access works.
              </p>
            )
          )}
        </div>
        {actionable && <RowMenu label={label} items={items} />}
      </div>

      {open === "role" && roleTo !== null && (
        <RoleChangePanel operator={operator} target={roleTo} onClose={close} />
      )}
      {open === "revoke" && <RevokePanel operator={operator} onClose={close} />}
      {open === "resend" && <ResendPanel operator={operator} onClose={close} />}
      {open === "email" && <EmailRetryPanel operator={operator} onClose={close} />}
      {open === "stay" && <EndStaySignedInPanel operator={operator} onClose={close} />}
    </li>
  );
}
