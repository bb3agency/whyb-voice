"use client";

/**
 * The two WhatsApps a client's callers get, from the client's own number (D-1152): one to a person
 * a campaign could not reach, one asking a caller who booked to save the agent's number. The server
 * says whether each can go out now (`whatsapp/caller_messages.State`); the words for it are here.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { lookup } from "@/lib/lookup";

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
  whatsapp_not_connected: "Your WhatsApp was not connected.",
  whatsapp_reconnect_needed: "Your WhatsApp had to be connected again.",
  whatsapp_account_not_ready: "Your WhatsApp number could not send.",
  whatsapp_template_waiting: "Meta had not approved the message yet.",
  whatsapp_template_refused: "Meta did not approve the message.",
  whatsapp_template_unsent: "The message had not reached Meta.",
  whatsapp_template_removed: "The message was removed at Meta.",
  too_late: "A day had passed since the call.",
  switched_off: "You switched it off.",
  whatsapp_payment_problem: "Meta could not charge your card.",
  whatsapp_key_refused: "Your provider refused your key. Replace it.",
  whatsapp_not_reached: "WhatsApp could not be reached.",
  whatsapp_unanswered: "WhatsApp did not answer. Check the chat.",
  whatsapp_not_delivered: "WhatsApp could not deliver it to this person.",
  recipient_not_opted_in: "They have not agreed to messages.",
};

export function notSentWords(reason: string | null): string {
  if (reason?.startsWith("blocked_")) return "This number may not be messaged now.";
  return (reason ? lookup(NOT_SENT, reason) : undefined) ?? "WhatsApp did not accept it.";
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
      return withAccountCode(confirmAction, "Changing what we send to your callers.", () =>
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
