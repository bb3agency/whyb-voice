"use client";

/**
 * "Email me a reset link" — the form whose whole design is that it tells you nothing.
 *
 * D-174, §5.6. The API answers **202 with an empty body, always**
 * (`apps/api/authn/routes.py`), for a known address, an unknown one and a deleted account
 * alike, and `tests/authn_enumeration_test.py` measures the timing equalisation as well as
 * the body. This screen is the other half of that: it renders ONE confirmation, and the
 * confirmation is worded so that it is true in every case.
 *
 * "If that address has an account, a link is on its way" is the standard wording and it is
 * used here for the standard reason — it is the only sentence that is honest without being
 * an oracle. A screen that said "check your inbox" would be claiming an account exists,
 * which is exactly the §5.7 defect 2 leak reappearing on the reset path instead of the
 * sign-in path.
 *
 * The `Idempotency-Key` is §5.6's requirement and it is here from the first commit. See
 * `lib/authn/useIdempotencyKey.ts` for why it is keyed on the address rather than minted
 * per submit, and why the address itself never goes on the wire in the header.
 */

import { useEffect, useRef, useState } from "react";

import { useMutation } from "@tanstack/react-query";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { AuthHeading } from "@/components/authPage";
import { AUTH_BUTTON, AuthField, AuthProblemNotice } from "@/components/authn/fields";
import { TEXT_ACTION } from "@/components/console/textAction";
import { useFormValidation } from "@/components/formValidation";
import { WrapAddress } from "@/components/wrapAddress";
import type { RealmAuthn } from "@/lib/authn/realm";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { typedAddress } from "@/lib/authn/typedAddress";
import { useIdempotencyKey } from "@/lib/authn/useIdempotencyKey";

export function ResetRequestForm({ authn, title }: { authn: RealmAuthn; title: string }) {
  const valid = useFormValidation();
  const [email, setEmail] = useState(typedAddress);
  const address = email.trim().toLowerCase();
  const idempotencyKey = useIdempotencyKey(`reset-request:${authn.realm}:${address}`);

  const request = useMutation({
    ...SEND_NOW,
    mutationFn: () => authn.requestPasswordReset(address, idempotencyKey),
  });
  // The refusal stays in `AuthProblemNotice`'s generic words; the success is the card below.
  const feedback = useActionFeedback(request, { errorDisplay: "inline" });

  // "Try another address" goes when it is pressed, so focus goes to the field it brings back.
  const field = useRef<HTMLInputElement>(null);
  const goingBack = useRef(false);
  useEffect(() => {
    if (request.isSuccess || !goingBack.current) return;
    goingBack.current = false;
    field.current?.focus();
  }, [request.isSuccess]);

  if (request.isSuccess) {
    return (
      <>
        {/* Deliberately not "check your inbox for an email from us" — see the file
            docstring. The sentence must be true whether or not the account exists. */}
        <AuthHeading
          arrived
          title="If that address has an account, a link is on its way"
          lead={
            <>
              You typed <WrapAddress>{email.trim()}</WrapAddress>. We show this for every address.
            </>
          }
        />
        <p className="text-body text-ink-muted">Works once, for 1 hour. Using it signs you out everywhere.</p>
        <div className="space-y-1">
          <p className="text-meta text-ink-muted">No email? Check spam.</p>
          {/* The way back to the field, so another address does not take a reload. */}
          <button
            type="button"
            className={TEXT_ACTION}
            onClick={() => {
              goingBack.current = true;
              request.reset();
            }}
          >
            Try another address
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <AuthHeading title={title} />
      <form
        className="flex flex-col gap-4"
        noValidate
        // Sent before the page's script has loaded, the browser submits it itself: as a GET that
        // would put the address in the URL, and so in history and in every log on the way.
        method="post"
        onSubmit={valid.onSubmit(() => {
          // The client half of the idempotency guarantee, and today the working half —
          // `/v1/auth/**` does not yet consume the header (see `transport.ts`). One
          // in-flight submit per form means a double-click and a double Enter cannot each
          // send a mail.
          if (!request.isPending) feedback.run();
        })}
      >
        <AuthField
          label="Email address"
          type="email"
          name="email"
          autoComplete="username"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="send"
          valid={valid}
          ask="Enter your email address."
          inputRef={field}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          hint="The address you sign in with."
        />

        <AuthProblemNotice error={request.error} />

        <ActionButton
          type="submit"
          className={AUTH_BUTTON}
          status={feedback.status}
          pendingLabel="Sending…"
        >
          Email me a reset link
        </ActionButton>
      </form>
    </>
  );
}
