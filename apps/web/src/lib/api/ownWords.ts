"use client";

/**
 * What this business calls its people and its bookings (`GET/PUT /v1/own-words`, D-1334). Every
 * client screen that names either reads `useOwnWords()`; Settings, Your words changes them.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useMemo, useSyncExternalStore } from "react";

import { OWN_WORD_KEYS, ownWordsOf, type OwnWords } from "@/lib/ownWords";

import { apiRequest, type Session } from "./client";
import { useClientSession } from "./session";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type OwnWordsRead = Schemas["OwnWordsOut"];
export type OwnWordsIn = Schemas["OwnWordsIn"];
export type { OwnWords };

export const ownWordsKeys = {
  client: (org: string) => ["own-words", org] as const,
};

/** The words this browser last read for an account, so its menu opens under them instead of under
 *  the neutral ones for a moment. */
const KEPT = "whyb.own-words.";

function keptText(slug: string): string {
  try {
    return window.localStorage.getItem(KEPT + slug) ?? "";
  } catch {
    return "";
  }
}

function keep(slug: string, read: OwnWordsRead): void {
  try {
    window.localStorage.setItem(KEPT + slug, JSON.stringify(read));
  } catch {
    // Storage is closed: the neutral words stand until the answer comes.
  }
}

function parsed(raw: string): Partial<OwnWordsRead> | undefined {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (typeof value !== "object" || value === null) return undefined;
    const read = value as Partial<OwnWordsRead>;
    return OWN_WORD_KEYS.every((key) => typeof read[key] === "string") && Array.isArray(read.owner_set)
      ? read
      : undefined;
  } catch {
    return undefined;
  }
}

export function useOwnWordsRead(session: Session): UseQueryResult<OwnWordsRead> {
  return useQuery({
    queryKey: ownWordsKeys.client(session.orgSlug),
    queryFn: async () => {
      const read = await apiRequest<OwnWordsRead>(session, "/v1/own-words");
      keep(session.orgSlug, read);
      return read;
    },
    // Chosen once and changed rarely; every screen reads it, and a change is announced
    // (`lib/live/topics.ts`).
    staleTime: 5 * 60_000,
  });
}

const still = () => () => {};
const noneKept = () => "";

/** This business's words, always usable: the last ones read stand in while they are asked for, and
 *  the neutral ones before that (`ready` is false). */
export function useOwnWords(): OwnWords {
  const session = useClientSession();
  const { data } = useOwnWordsRead(session);
  // The server draws the page without this browser's storage, so the first paint does too.
  const kept = useSyncExternalStore(still, () => keptText(session.orgSlug), noneKept);
  return useMemo(() => {
    const words = data ?? parsed(kept);
    return ownWordsOf(words, words !== undefined);
  }, [data, kept]);
}

/** Changes only the words sent; null puts back the one suggested from the business's details. */
export function useSaveOwnWords(session: Session): UseMutationResult<OwnWordsRead, Error, OwnWordsIn> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiRequest<OwnWordsRead>(session, "/v1/own-words", { method: "PUT", body }),
    onSuccess: (data) => {
      keep(session.orgSlug, data);
      client.setQueryData(ownWordsKeys.client(session.orgSlug), data);
    },
  });
}
