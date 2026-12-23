"use client";

import { useId, useState } from "react";
import { TriangleAlert } from "lucide-react";

import { WriteFailure } from "@/app/admin/writeFailure";
import { LeaveDraftDialog } from "@/components/admin/leaveDraft";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { useFormValidation } from "@/components/formValidation";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  SECONDARY_BUTTON,
} from "@/components/ui";
import {
  ADMIN_ROLES,
  ROLE_COPY,
  useAddOperator,
  operatorLabel,
  type AdminRole,
} from "@/lib/api/adminOperators";
import { lookup } from "@/lib/lookup";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

/**
 * Add an account, and mail its setup link. No password is chosen, generated or shown: the
 * API mails a single-use link to the address typed here and has no response field it could
 * be put in (D-190: a token the inviter can see is an account squat).
 *
 * The typed phrase names the ROLE, and the API's own header (`add_operator:<role>`, built in
 * `useAddOperator`) is bound to the same role, so changing the role clears the phrase: one
 * typed to add an admin must not confirm a second super admin.
 */
export function AddOperatorDrawer({
  onClose,
}: {
  onClose: () => void;
}) {
  const add = useAddOperator();
  const addFeedback = useActionFeedback(add, {
    errorDisplay: "inline",
    successToast: (created) => `Setup link sent to ${created.email ?? operatorLabel(created)}`,
    successDescription: "It works once, for an hour.",
  });
  const formId = useId();
  const [leaving, setLeaving] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<AdminRole>("operator");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const copy = lookup(ROLE_COPY, role);
  const confirmPhrase = (copy?.label ?? role).toUpperCase();
  const valid = useFormValidation();
  // The address and the reason are answered at their own controls; what stays on the
  // button is the typed phrase, which is a gate on the act rather than an answer.
  const ready = confirmationMatches(typed, confirmPhrase);
  const missing = ready
    ? null
    : email.trim() === ""
      ? "Enter their email address."
      : reason.trim() === ""
        ? "Say why you are adding them."
        : `Type ${confirmPhrase} first.`;
  const dirty = email !== "" || name !== "" || reason !== "" || typed !== "";
  useUnsavedGuard(dirty);

  return (
    <Drawer
      dirty={dirty}
      busy={add.isPending}
      open
      onClose={onClose}
      title="Add admin"
      description="Choose their role and say why they need access."
      formId={formId}
      footer={
        <>
          {add.error != null && (
            <div className="basis-full">
              <WriteFailure error={add.error} actionLabel="Add" />
            </div>
          )}
          <button type="button" className={SECONDARY_BUTTON} disabled={add.isPending} onClick={() => (dirty ? setLeaving(true) : onClose())}>
            Cancel
          </button>
          {/* The line that says what is missing stands at the left, so the buttons keep the edge. */}
          <div className="contents [&>p]:order-first [&>p]:mr-auto max-sm:[&>button]:flex-auto max-sm:[&>p]:basis-full">
            <ActionButton
              type="submit"
              form={formId}
              status={addFeedback.status}
              disabled={!ready}
              waitingFor={missing}
              pendingLabel="Adding…"
              successLabel="Added"
            >
              Add admin
            </ActionButton>
          </div>
        </>
      }
    >
      {leaving ? <LeaveDraftDialog onStay={() => setLeaving(false)} onLeave={onClose} /> : null}
      <form
        id={formId}
        className="space-y-4"
        noValidate
        onSubmit={valid.onSubmit(() => {
          add.mutate(
            {
              email: email.trim(),
              // An empty box is not an empty name: the column is nullable and the row falls
              // back to the address, which is more use than a blank cell.
              name: name.trim() === "" ? null : name.trim(),
              role,
              reason: reason.trim(),
            },
            { onSuccess: onClose },
          );
        })}
      >
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          <label className="block">
            <span className={FIELD_LABEL}>Their email address</span>
            <input
              {...valid.field("email", "Enter the address this admin signs in with.")}
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="off"
              placeholder="asha@whybvoice.com"
              aria-label="Email address of the admin to add"
              className={FIELD}
            />
            {valid.error("email")}
          </label>
          <label className="block">
            <span className={FIELD_LABEL}>Their name (optional)</span>
            <input
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              placeholder="Asha Rao"
              aria-label="Name of the admin to add"
              className={FIELD}
            />
          </label>
        </div>
        <p className={FIELD_HINT}>
          We email them a setup link. It is never shown here.
        </p>

        <label className="block">
          <span className={FIELD_LABEL}>Role</span>
          <select
            value={role}
            onChange={(event) => {
              setRole(event.target.value as AdminRole);
              setTyped("");
              resetIfSettled(add);
            }}
            aria-label="Role for the new admin"
            className={FIELD}
          >
            {ADMIN_ROLES.map((value) => (
              <option key={value} value={value}>
                {ROLE_COPY[value].label}
              </option>
            ))}
          </select>
        </label>

        {/* What the role means, above the button: the sentence somebody is deciding on. Red only for
            the role that can take everything away. */}
        <div className={`space-y-1.5 border-l-2 py-1 pl-4 text-body text-ink ${role === "superadmin" ? "border-danger" : "border-line"}`}>
          <p>
            {role === "superadmin" ? (
              <TriangleAlert aria-hidden className="mr-1.5 inline h-4 w-4 align-text-bottom text-danger" />
            ) : null}
            <span className="font-semibold">Can</span> {copy?.can}
          </p>
          {copy?.cannot && (
            <p>
              <span className="font-semibold">Cannot</span> {copy.cannot}
            </p>
          )}
        </div>

        <label className="block">
          <span className={FIELD_LABEL}>Why</span>
          <input
            {...valid.field("reason", "Say why this admin is being added.")}
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-label="Why you are adding this admin"
            placeholder="e.g. 'joining as our second onboarding operator'"
            className={FIELD}
          />
          {valid.error("reason")}
          <span className={FIELD_HINT}>
            Write it so it still makes sense in a year.
          </span>
        </label>

        <TypedConfirmation
          phrase={confirmPhrase}
          placeholder=""
          value={typed}
          onChange={(next) => {
            setTyped(next);
            resetIfSettled(add);
          }}
        />
      </form>
    </Drawer>
  );
}
