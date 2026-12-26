"use client";

/** Setting DigiLocker up (D-1213): `GET /v1/ops/digilocker` and its check, `platform:config`. */

import { useMutation, useQuery, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "./admin";
import { apiRequest } from "./client";
import type { components } from "./schema";

export type DigiLockerSetup = components["schemas"]["DigiLockerSetupOut"];
export type DigiLockerCheck = components["schemas"]["DigiLockerCheckOut"];

export const DIGILOCKER_SETUP_PATH = "/v1/ops/digilocker";

export function useDigiLockerSetup(enabled: boolean): UseQueryResult<DigiLockerSetup> {
  return useQuery({
    // Under the settings' own key, so saving the ID or the switch reads it again. The secret is
    // saved in another section, so coming back to this one does too.
    queryKey: ["admin", "ops", "config", "digilocker"],
    queryFn: () => apiRequest<DigiLockerSetup>(adminSession(), DIGILOCKER_SETUP_PATH),
    enabled,
    refetchOnMount: "always",
  });
}

export function useCheckDigiLocker() {
  return useMutation({
    mutationFn: () =>
      apiRequest<DigiLockerCheck>(adminSession(), `${DIGILOCKER_SETUP_PATH}/check`, { method: "POST" }),
  });
}
