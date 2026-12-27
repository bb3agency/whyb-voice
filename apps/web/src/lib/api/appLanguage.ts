"use client";

/**
 * The language this account's screens are in. What is in force comes with `/v1/me`; null there means
 * the account has no choice of one, so Settings offers none and every screen is English.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { loadTelugu } from "@/lib/words/telugu";

import { apiRequest, type Me, type Session } from "./client";
import { queryKeys } from "./hooks";
import type { components } from "./schema";

export type AppLanguage = components["schemas"]["AppLanguageIn"]["language"];

export const APP_LANGUAGE_PATH = "/v1/organization/app-language";

export function useSetAppLanguage(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (language: AppLanguage) => {
      // Fetched with the choice, so the screen changes once and not by way of an empty one. A file
      // that does not arrive is no reason to refuse the choice: `AccountWords` asks again.
      const [saved] = await Promise.all([
        apiRequest<{ language: AppLanguage }>(session, APP_LANGUAGE_PATH, { method: "PUT", body: { language } }),
        language === "te-IN" ? loadTelugu().catch(() => null) : null,
      ]);
      return saved;
    },
    onSuccess: ({ language }) => {
      client.setQueryData<Me>(queryKeys.me(session.orgSlug), (me) =>
        me?.organization ? { ...me, organization: { ...me.organization, app_language: language } } : me,
      );
      // The notes moved with it (`tenancy/app_language.py`).
      void client.invalidateQueries({ queryKey: ["notes-language", session.orgSlug] });
    },
  });
}
