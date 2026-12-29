"use client";

/**
 * THE MESSAGE A CAMPAIGN PLAYS (D-1335, `docs/PLAY-A-MESSAGE.md`): the choice between the agent
 * talking and a message playing, the message itself, and what a call that played one says of it.
 *
 * The shapes are written out here until the server's own are in `schema.d.ts`; each then becomes
 * one alias (`Schemas["CampaignMessageOut"]`), and what `client.ts` and `campaigns.ts` add to the
 * generated types from here goes.
 */

import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { apiRequest, apiUpload, type Session } from "./client";
import { untilRefused } from "./queryRetry";

/** One message made for a campaign. */
export type PlayedMessage = {
  id: string;
  source: "typed" | "recording";
  /** The typed words; of a recording, what was heard in it, which no screen shows. */
  text: string | null;
  /** The voice list's own id. */
  voice_id: string | null;
  voice_name: string | null;
  file_name: string | null;
  status: "making" | "ready" | "failed";
  problem: string | null;
  seconds: number | null;
  /** Its loudness along its length, 0 to 100. */
  bars: number[];
  /** Short-lived: read again when it no longer plays. */
  audio_url: string | null;
  created_at: string;
};

/** `GET /v1/campaigns/{id}/message`, and what every write here answers with. */
export type CampaignMessage = {
  plays_message: boolean;
  /** What calls play now. */
  message: PlayedMessage | null;
  /** The newest one while it is being made, or when it failed. */
  making: PlayedMessage | null;
  can_change: boolean;
  max_chars: number;
  max_seconds: number;
  max_upload_bytes: number;
  step_seconds: number;
  step_inr: string;
  /** The sentence every typed message starts with, while the account says so. */
  begins_with: string | null;
};

/** On a campaign's results: what its played messages came to. */
export type PlayedResults = {
  answered: number;
  heard_all: number;
  hung_up_early: number;
  average_s: number | null;
  spent_inr: string | null;
};

/** On a call: it played a message of this length. */
export type PlayedCall = {
  seconds: number | null;
  /** Null when nobody answered. */
  heard_all: boolean | null;
  /** On the call's own page only. */
  audio_url?: string | null;
  bars?: number[];
};

/** While one is being made, as while Pip writes. */
const MAKING_POLL_MS = 5_000;

// Under `["campaign", org, id]`, so whatever refreshes the campaign refreshes this too.
export const messageKey = (org: string, campaignId: string) => ["campaign", org, campaignId, "message"] as const;

const base = (campaignId: string) => `/v1/campaigns/${encodeURIComponent(campaignId)}`;

export function isMaking(view: CampaignMessage | undefined): boolean {
  return view?.making?.status === "making";
}

/** Whether it can start, what it may cost and its state all follow from the message. */
function rereadCampaign(client: QueryClient, org: string, campaignId: string): void {
  void client.invalidateQueries({ queryKey: ["campaign", org, campaignId], predicate: (query) => query.queryKey[3] !== "message" });
  void client.invalidateQueries({ queryKey: ["campaign-check", org, campaignId] });
}

export function useCampaignMessage(session: Session, campaignId: string): UseQueryResult<CampaignMessage> {
  const client = useQueryClient();
  const { orgSlug } = session;
  const read = useQuery<CampaignMessage>({
    queryKey: messageKey(orgSlug, campaignId),
    queryFn: () => apiRequest<CampaignMessage>(session, `${base(campaignId)}/message`),
    refetchInterval: untilRefused((query) => (isMaking(query.state.data) ? MAKING_POLL_MS : false)),
  });
  // One that has just become ready changes what holds Start back.
  const making = isMaking(read.data);
  const was = useRef(making);
  useEffect(() => {
    if (was.current && !making) rereadCampaign(client, orgSlug, campaignId);
    was.current = making;
  }, [making, client, orgSlug, campaignId]);
  return read;
}

/**
 * Agent talks, or plays a message. The screen shows the press while it is sent (`variables`), so a
 * refusal puts back what was there by itself. Presses are sent one after another.
 */
export function useSetPlaysMessage(session: Session, campaignId: string) {
  const client = useQueryClient();
  const { orgSlug } = session;
  const queryKey = messageKey(orgSlug, campaignId);
  return useMutation({
    scope: { id: `plays-message:${orgSlug}:${campaignId}` },
    mutationFn: (plays_message: boolean) =>
      apiRequest<CampaignMessage>(session, `${base(campaignId)}/plays`, { method: "PUT", body: { plays_message } }),
    // A read already on its way would answer with the choice as it was.
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: (view) => {
      client.setQueryData(queryKey, view);
      rereadCampaign(client, orgSlug, campaignId);
    },
  });
}

/** What both ways of making one do with the answer. */
function useMade(session: Session, campaignId: string) {
  const client = useQueryClient();
  return (view: CampaignMessage) => {
    client.setQueryData(messageKey(session.orgSlug, campaignId), view);
    rereadCampaign(client, session.orgSlug, campaignId);
  };
}

/** One of our voices says these words. */
export function useMakeMessage(session: Session, campaignId: string) {
  const onSuccess = useMade(session, campaignId);
  return useMutation({
    mutationFn: (typed: { text: string; voice_id: string }) =>
      apiRequest<CampaignMessage>(session, `${base(campaignId)}/message`, { method: "POST", body: typed }),
    onSuccess,
  });
}

/** The owner's own recording, already turned into the sound the phone takes (`lib/phoneSound`). */
export function useUploadMessage(session: Session, campaignId: string) {
  const onSuccess = useMade(session, campaignId);
  return useMutation({
    mutationFn: ({ sound, fileName }: { sound: Blob; fileName: string }) => {
      const form = new FormData();
      form.set("file", sound, "message.wav");
      form.set("file_name", fileName);
      return apiUpload<CampaignMessage>(session, `${base(campaignId)}/message/recording`, form);
    },
    onSuccess,
  });
}
