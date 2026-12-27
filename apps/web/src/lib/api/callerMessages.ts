"use client";

/**
 * The two WhatsApps a client's callers get, from the client's own number (D-1152): one to a person
 * a campaign could not reach, one asking a caller who booked to save the agent's number. The server
 * says whether each can go out now (`whatsapp/caller_messages.State`); the words for it are here.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { lookup } from "@/lib/lookup";
import { say } from "@/lib/words/say";

import { accountAction, withAccountCode } from "./accountCode";
import { actionKeys } from "./actions";
import { attentionKey } from "./attention";
import { apiRequest, type Session } from "./client";
import { notificationKeys } from "./notifications";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type CallerMessages = Schemas["CallerMessagesOut"];
export type CallerMessage = Schemas["CallerMessageOut"];
export type CallerMessageName = CallerMessage["message"];
export type CallerMessageState = CallerMessage["state"];
export type CallerMessageKey = Schemas["CallerMessageKeyOut"];
export type CallerMessageProviderInput = Schemas["CallerMessageProviderIn"];

export const CALLER_MESSAGES_PATH = "/v1/whatsapp/caller-messages";

export const callerMessageKeys = {
  all: (org: string) => ["whatsapp-callers", org] as const,
};

/** The account verb each switch's code is asked for under (`caller_message_routes.SWITCH_ACTION`). */
const SWITCH_VERB: Record<CallerMessageName, string> = {
  missed_call: "missed_call_message",
  save_number: "save_number_message",
};

export const PROVIDER_NAME: Record<string, string> = {
  aisensy: "AiSensy",
  interakt: "Interakt",
  meta_cloud: "Meta",
};

/**
 * Why a message did not go, by the server's code. A code for one person's own choice and one for
 * the account read differently, because only the second has something to fix.
 */
const NOT_SENT: Record<string, string> = {
  get whatsapp_not_connected() { return say("Your WhatsApp was not connected."); },
  get whatsapp_reconnect_needed() { return say("Your WhatsApp had to be connected again."); },
  get whatsapp_account_not_ready() { return say("Your WhatsApp number could not send."); },
  get whatsapp_template_waiting() { return say("Meta had not approved the message yet."); },
  get whatsapp_template_refused() { return say("Meta did not approve the message."); },
  get whatsapp_template_unsent() { return say("The message had not reached Meta."); },
  get whatsapp_template_removed() { return say("The message was removed at Meta."); },
  get too_late() { return say("A day had passed since the call."); },
  get switched_off() { return say("You switched it off."); },
  get whatsapp_payment_problem() { return say("Meta could not take payment."); },
  get whatsapp_key_refused() { return say("Your provider refused your key. Replace it."); },
  get whatsapp_not_reached() { return say("WhatsApp could not be reached."); },
  get whatsapp_unanswered() { return say("WhatsApp did not answer. Check the chat."); },
  get whatsapp_not_delivered() { return say("WhatsApp could not deliver it to this person."); },
  get recipient_not_opted_in() { return say("They have not agreed to messages."); },
};

export function notSentWords(reason: string | null): string {
  if (reason?.startsWith("blocked_")) return say("This number may not be messaged now.");
  return (reason ? lookup(NOT_SENT, reason) : undefined) ?? say("WhatsApp did not accept it.");
}

export function useCallerMessages(session: Session): UseQueryResult<CallerMessages> {
  return useQuery({
    queryKey: callerMessageKeys.all(session.orgSlug),
    queryFn: () => apiRequest<CallerMessages>(session, CALLER_MESSAGES_PATH),
  });
}

function useStoreMessage(session: Session) {
  const client = useQueryClient();
  return (changed: CallerMessage) => {
    client.setQueryData<CallerMessages>(callerMessageKeys.all(session.orgSlug), (held) =>
      held ? { messages: held.messages.map((m) => (m.message === changed.message ? changed : m)) } : held,
    );
    // The account that carries it says so on its row and before a disconnect.
    void client.invalidateQueries({ queryKey: actionKeys.credentials(session.orgSlug) });
  };
}

export function useSwitchCallerMessage(session: Session, message: CallerMessageName) {
  const store = useStoreMessage(session);
  return useMutation({
    mutationFn: (enabled: boolean) => {
      const confirmAction = accountAction(session, SWITCH_VERB[message]);
      return withAccountCode(confirmAction, say("Changing what we send to your callers."), () =>
        apiRequest<CallerMessage>(session, `${CALLER_MESSAGES_PATH}/${message}`, {
          method: "PUT",
          body: { enabled },
          confirmAction,
        }),
      );
    },
    onSuccess: store,
  });
}

/** The owner has read that Meta charges them for "Save our number": it leaves Needs attention and
 *  the bell. */
export function useReadSaveNumberCharge(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<void>(session, `${CALLER_MESSAGES_PATH}/save_number/charge-read`, { method: "POST" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: attentionKey(session.orgSlug) });
      void client.invalidateQueries({ queryKey: notificationKeys.feed(session.orgSlug) });
    },
  });
}

/** Give Meta a message again that was deleted there or never arrived. */
export function useSendCallerMessageAgain(session: Session, message: CallerMessageName) {
  const store = useStoreMessage(session);
  return useMutation({
    mutationFn: () =>
      apiRequest<CallerMessage>(session, `${CALLER_MESSAGES_PATH}/${message}/send-again`, { method: "POST" }),
    onSuccess: store,
  });
}

export function useSetCallerMessageProvider(session: Session, message: CallerMessageName) {
  const store = useStoreMessage(session);
  return useMutation({
    mutationFn: (body: CallerMessageProviderInput) =>
      apiRequest<CallerMessage>(session, `${CALLER_MESSAGES_PATH}/${message}/provider`, { method: "PUT", body }),
    onSuccess: store,
  });
}
