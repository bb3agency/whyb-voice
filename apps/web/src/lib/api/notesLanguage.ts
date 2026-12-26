"use client";

/**
 * The language what we write about calls is in (`/v1/organization/notes-language`, D-1221):
 * summaries, details and next steps, never a transcript and never these screens.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

export type NotesLanguage = components["schemas"]["NotesLanguageOut"];

export const NOTES_LANGUAGE_PATH = "/v1/organization/notes-language";

const notesLanguageKey = (orgSlug: string) => ["notes-language", orgSlug] as const;

export function useNotesLanguage(session: Session): UseQueryResult<NotesLanguage> {
  return useQuery({
    queryKey: notesLanguageKey(session.orgSlug),
    queryFn: () => apiRequest<NotesLanguage>(session, NOTES_LANGUAGE_PATH),
  });
}

export function useSetNotesLanguage(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (language: string) =>
      apiRequest<NotesLanguage>(session, NOTES_LANGUAGE_PATH, { method: "PUT", body: { language } }),
    onSuccess: (data) => client.setQueryData(notesLanguageKey(session.orgSlug), data),
  });
}

/** What the setting reads as: "English". */
export function notesLanguageName(held: NotesLanguage): string {
  return held.choices.find((choice) => choice.tag === held.language)?.name ?? held.language;
}
