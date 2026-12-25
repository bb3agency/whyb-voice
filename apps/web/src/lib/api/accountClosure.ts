"use client";

/**
 * An owner closing their own account (`apps/api/tenancy/closure_routes.py`): what it would do,
 * and the closing itself, behind a code emailed to them for exactly this.
 *
 *   GET  /v1/account-closure   `org:manage`, the owner's own session only
 *   POST /v1/account-closure   the same, with the code
 *
 * Nothing is invalidated on success: every other read of the account is refused from then on, and
 * the page shows the answer it was given.
 */

import { useMutation, useQuery, type UseQueryResult } from "@tanstack/react-query";

import { accountAction, withAccountCode } from "./accountCode";
import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

type Schemas = components["schemas"];
export type AccountClosurePreview = Schemas["AccountClosurePreviewOut"];
export type OwnAccountClosed = Schemas["OwnAccountClosedOut"];

const PATH = "/v1/account-closure";

export function useAccountClosurePreview(session: Session, enabled: boolean): UseQueryResult<AccountClosurePreview> {
  return useQuery({
    queryKey: ["account-closure", session.orgSlug],
    queryFn: () => apiRequest<AccountClosurePreview>(session, PATH),
    enabled,
  });
}

export function useCloseOwnAccount(session: Session) {
  return useMutation({
    mutationFn: (typedName: string) => {
      const confirmAction = accountAction(session, "close_own_account");
      return withAccountCode(confirmAction, "Closing this account.", () =>
        apiRequest<OwnAccountClosed>(session, PATH, {
          method: "POST",
          body: { typed_name: typedName },
          confirmAction,
        }),
      );
    },
  });
}
