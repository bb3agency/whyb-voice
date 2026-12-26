"use client";

/**
 * The name on a person's own login, as a sentence of the client account page: what their team
 * sees beside their leads and on the Team page. It is optional when the login is made, so this is
 * where it is added later, and changed.
 */

import { useEffect, useRef, useState } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { UserRound } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { AuthField, AuthProblemNotice } from "@/components/authn/fields";
import { OpenUnder, SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { OWN_NAME_MAX, setOwnName } from "@/lib/authn/ownName";
import { SEND_NOW } from "@/lib/authn/sendNow";

export function OwnNameRow({ name }: { name: string | null }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const valid = useFormValidation();
  const openButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) field.current?.focus();
    else if (wasOpen.current) openButton.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const save = useMutation({
    ...SEND_NOW,
    mutationFn: () => setOwnName(typed.trim()),
    onSuccess: async () => {
      // Every read that names this person: who am I, and the team.
      await Promise.all([
        client.invalidateQueries({ queryKey: ["me"] }),
        client.invalidateQueries({ queryKey: ["members"] }),
      ]);
      setOpen(false);
    },
  });
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const begin = () => {
    save.reset();
    setTyped(name ?? "");
    setOpen(true);
  };
  const close = () => {
    valid.reset();
    setOpen(false);
  };

  return (
    <SentenceRow
      icon={UserRound}
      place="green"
      end={
        !open ? (
          <button
            ref={openButton}
            type="button"
            className={`${TEXT_ACTION} mx-0 -mr-2`}
            aria-label={name ? "Change your name" : "Add your name"}
            onClick={begin}
          >
            {name ? "Change" : "Add"}
          </button>
        ) : null
      }
    >
      {/* The name itself stands at the head of the page. */}
      {name ? "The name your team sees" : "Add your name, so your team knows who you are"}
      <OpenUnder open={open}>
        {open ? (
          <form
            method="post"
            aria-label="Your name"
            className="flex max-w-sm flex-col gap-4"
            noValidate
            onSubmit={valid.onSubmit(() => {
              if (!save.isPending) feedback.run();
            })}
          >
            <AuthField
              label="Your name"
              name="name"
              autoComplete="name"
              autoCapitalize="words"
              maxLength={OWN_NAME_MAX}
              valid={valid}
              ask="Enter your name."
              inputRef={field}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
            <AuthProblemNotice error={save.error} />
            <div className="flex flex-wrap items-center gap-3">
              <ActionButton type="submit" status={feedback.status} pendingLabel="Saving…">
                Save
              </ActionButton>
              <button type="button" className={TEXT_ACTION} onClick={close}>
                Cancel
              </button>
            </div>
          </form>
        ) : null}
      </OpenUnder>
    </SentenceRow>
  );
}
