"use client";

/**
 * An account address this person does not belong to — a mistyped slug, an old bookmark —
 * takes them to the same page in their own account (founder, 16 Nov 2026), instead of
 * "You do not have access" on every screen. Only when the slug-less `/v1/me` names exactly
 * one account: a person in several gets `org_required` there, and this then leaves the
 * refusal on screen rather than guessing which account they meant.
 *
 * It can also come to be true under an open page: somebody signed in to another business in a
 * second tab (one cookie for both), or was taken off the team. A read that was refused asks who is
 * here again, and what was already read of the account goes with the answer.
 */

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

import { ApiProblem } from "@/lib/api/client";
import { queryKeys, useMe, useUnscopedMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

/** A refusal can also be about one screen (staff on an owner's page), so it asks once in this long. */
const ASK_AGAIN_MS = 60_000;

const isRefusal = (error: unknown): error is ApiProblem => error instanceof ApiProblem && error.status === 403;

export function WrongAccountRedirect({ slug }: { slug: string }) {
  const { session } = useClientRealm();
  const client = useQueryClient();
  const me = useMe(session);
  const refused = isRefusal(me.error) && me.error.code === "forbidden";

  useEffect(() => {
    let askedAt = Number.NEGATIVE_INFINITY;
    return client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error" || !isRefusal(event.action.error)) return;
      if (event.query.queryKey[0] === "me" || Date.now() - askedAt < ASK_AGAIN_MS) return;
      askedAt = Date.now();
      void client.invalidateQueries({ queryKey: queryKeys.me(session.orgSlug) });
    });
  }, [client, session.orgSlug]);

  useEffect(() => {
    if (!refused) return;
    // The refusal stays and the name and role read before it go, as on a first visit.
    const who = client.getQueryCache().find({ queryKey: queryKeys.me(session.orgSlug), exact: true });
    who?.setState({ ...who.state, data: undefined });
    void client.resetQueries({
      predicate: (query) => query.queryKey[0] !== "me" && query.state.data !== undefined,
    });
  }, [client, refused, session.orgSlug]);

  return refused ? <GoToOwnAccount slug={slug} /> : null;
}

function GoToOwnAccount({ slug }: { slug: string }) {
  const own = useUnscopedMe();
  const router = useRouter();
  const pathname = usePathname();
  const target = own.data?.organization?.slug ?? null;
  useEffect(() => {
    if (!target || target === slug) return;
    const prefix = `/c/${slug}`;
    const rest = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "";
    router.replace(`/c/${target}${rest}${window.location.search}`);
  }, [target, slug, pathname, router]);
  return null;
}
