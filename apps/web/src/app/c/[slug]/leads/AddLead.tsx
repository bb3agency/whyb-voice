"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { Drawer } from "@/components/console/drawer";
import { FIELD, ProblemNotice } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useAddLead } from "@/lib/api/leads";
import { useClientRealm } from "@/lib/api/session";
import { useOwnWords } from "@/lib/api/ownWords";
import { say } from "@/lib/words/say";

/** `AddLeadIn.name`'s limit. */
const NAME_MAX = 120;

/**
 * ONE PERSON WRITTEN DOWN BY HAND: a walk-in, or somebody who wrote elsewhere. Nobody is called.
 * It opens their page, where everything else about them is filled in; a number already on file
 * opens the page it has.
 */
export function AddLead({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const own = useOwnWords();
  const form = useId();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const add = useAddLead(session);
  const adding = useActionFeedback(add, { errorDisplay: "inline" });
  const atPhone =
    add.error instanceof ApiProblem ? add.error.fields?.find((field) => field.field === "phone")?.message : undefined;
  const phoneError = tried && !phone.trim() ? say("Enter their number.") : atPhone ? say("Enter a 10-digit mobile number.") : null;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={say("Add {a_person}", { a_person: own.aPerson })}
      description={say("Nobody is called.")}
      footer={
        <ActionButton type="submit" form={form} status={adding.status} retryable={adding.retryable} successLabel={say("Added")}>
          {say("Add")}
        </ActionButton>
      }
    >
      <form
        id={form}
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (!phone.trim() || adding.status === "pending") return;
          add.mutate(
            { phone: phone.trim(), name: name.trim() || null },
            { onSuccess: (made) => router.push(href(`/c/${session.orgSlug}/leads/${made.lead_id}`)) },
          );
        }}
      >
        <Field label={say("Phone number")} error={phoneError}>
          {(control) => (
            <input
              {...control}
              type="tel"
              inputMode="tel"
              autoComplete="off"
              maxLength={20}
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                if (add.error) add.reset();
              }}
              className={`${FIELD} tabular-nums`}
            />
          )}
        </Field>
        <Field label={say("Name (optional)")}>
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              maxLength={NAME_MAX}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={FIELD}
            />
          )}
        </Field>
        {add.error && !atPhone ? <ProblemNotice error={add.error} /> : null}
      </form>
    </Drawer>
  );
}
