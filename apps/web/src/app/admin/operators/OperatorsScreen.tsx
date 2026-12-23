"use client";

import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { useState } from "react";
import { UserPlus } from "lucide-react";

import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { Refused } from "@/components/admin/readFailure";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { NoticeBox, PRIMARY_BUTTON, ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import {
  ADMIN_ROLES,
  ROLE_COPY,
  useOperators,
} from "@/lib/api/adminOperators";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { AddOperatorDrawer } from "./AddOperatorDrawer";
import { OperatorRow } from "./OperatorRow";

/** Said to a session that may not open this screen, in one sentence. */
export const ONLY_SUPER_ADMINS = "Only a super admin can manage admin accounts.";

/**
 * The screen proper, mounted once the identity read has settled on something other than a
 * refusal. `restriction` is non-null when we do not KNOW what the viewer may do (the
 * identity read failed or was paused): the controls stay closed with that sentence, while
 * the list read is still attempted, because the API is the enforcement.
 */
export function OperatorsScreen({
  viewerId,
  restriction,
}: {
  /** `admin_users.id` of the signed-in operator, or null when we could not find out. */
  viewerId: string | null;
  restriction: string | null;
}) {
  const list = useOperators();
  const [adding, setAdding] = useState(false);

  /**
   * `.data`, never `.data ?? []`, and ERROR FIRST: a failed refetch keeps the previous
   * rows, so a colleague revoked thirty seconds ago by another super admin would still be
   * shown as having access under a box that reads as a network blip. Withholding costs a
   * reload; the other way costs a wrong belief about who can reach every client's data.
   */
  const operators = list.error ? undefined : list.data?.operators;
  // Nobody can sign in before they have used their setup link.
  const signIn = operators?.filter((operator) => operator.activated) ?? [];
  const supers = signIn.filter((operator) => operator.role === "superadmin").length;
  const waiting = operators?.filter((operator) => !operator.activated).length ?? 0;

  // Counts only, never a roster: every row is a named person with an email address, and a
  // map of who holds privileged access is not the assistant's to receive.
  useCopilotSurface({
    route: "/admin/operators",
    title: "Admin accounts",
    realm: "admin",
    fields: [],
    facts: operators
      ? [
          { key: "accounts", label: "Accounts that may sign in", value: String(operators.length) },
          {
            key: "by_role",
            label: "How many in each role",
            value:
              ADMIN_ROLES.map(
                (role) =>
                  `${ROLE_COPY[role].label}: ${operators.filter((operator) => operator.role === role).length}`,
              ).join(", ") || "none",
          },
          {
            key: "not_activated",
            label: "Invited but not yet activated",
            value: String(operators.filter((operator) => !operator.activated).length),
          },
          {
            key: "controls",
            label: "Are the add/promote/revoke controls open to this operator",
            value: restriction === null ? "yes" : "no",
          },
          {
            key: "identities_withheld",
            label: "Who those accounts are",
            value: `not sent to ${ASSISTANT_NAME} — see the comment above this declaration`,
          },
        ]
      : [
          {
            key: "roster",
            label: "The admin allowlist",
            value: list.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  if (isForbidden(list.error)) {
    return (
      <PageStack rows>
        <Panel>
          <Refused reason={forbiddenReason(list.error) ?? ONLY_SUPER_ADMINS} />
        </Panel>
      </PageStack>
    );
  }

  return (
    <PageStack rows>
      <PageTop
        summaryPending={list.isLoading && "4 people can sign in, 2 of them super admins. 1 has not used the setup link."}
        summary={
          operators ? (
            <>
              <b>
                {formatCount(signIn.length)} {signIn.length === 1 ? "person" : "people"}
              </b>{" "}
              can sign in, {formatCount(supers)} of them {supers === 1 ? "a super admin" : "super admins"}.
              {waiting > 0 ? ` ${formatCount(waiting)} ${waiting === 1 ? "has" : "have"} not used the setup link.` : ""}{" "}
              <InfoTip label="this list">
                People whose access was removed are not listed. Their names stay on what they decided.
              </InfoTip>
            </>
          ) : undefined
        }
        actions={
          <button
            type="button"
            className={PRIMARY_BUTTON}
            disabled={restriction !== null}
            onClick={() => setAdding(true)}
          >
            <UserPlus aria-hidden className="h-4 w-4" />
            Add admin
          </button>
        }
      />

      {restriction && (
        <NoticeBox
          tone="warn"
          title="We could not check what you may do here"
        >
          <p>{restriction}</p>
          <p>Controls stay closed until we know.</p>
        </NoticeBox>
      )}

      <Panel>
        {list.error != null && (
          <ProblemNotice
            error={list.error}
            what="Admin accounts did not load."
            onRetry={() => void list.refetch()}
          />
        )}

        {/* No "you are the only admin" fallback: wrong, it answers "who else can reach every
            client's data" with a reassurance nobody checked. */}
        {list.isLoading ? (
          <Skeleton rows={3} />
        ) : !operators ? null : operators.length ? (
          <ul aria-label="Admin accounts" className="divide-y divide-line">
            {operators.map((operator) => (
              <OperatorRow
                key={operator.id}
                operator={operator}
                viewerId={viewerId}
                restriction={restriction}
              />
            ))}
          </ul>
        ) : (
          <EmptyState
            message="No admin accounts are listed."
            hint="Reload the page. If still empty, treat it as an incident."
          />
        )}
      </Panel>

      {adding && <AddOperatorDrawer onClose={() => setAdding(false)} />}
    </PageStack>
  );
}
