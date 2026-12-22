/**
 * WHO USES A CONNECTED ACCOUNT (D-1155), on its row and in the question before it goes. One
 * account serves several agents, so its owner reads whom a Disconnect stops, by name.
 */

import type { CredentialUsage } from "@/lib/api/actions";
import { PURPOSE_LABELS } from "@/lib/api/whatsapp";
import { lookup } from "@/lib/lookup";

import { namesOf } from "../agents/actions/sharing";

const sheetsOf = (n: number) => (n === 1 ? "a sheet of call results" : `${n} sheets of call results`);

function together(usage: readonly CredentialUsage[], ids: readonly string[]) {
  const mine = usage.filter((u) => ids.includes(u.credential_id));
  const agents = new Map(mine.flatMap((u) => u.agents).map((a) => [a.id, a.name]));
  // `?? []`: during a release this page can be served beside the API of the one before.
  const sent = new Set(mine.flatMap((u) => u.caller_messages ?? []));
  const messages = [...sent].map((m) => `“${lookup(PURPOSE_LABELS, m) ?? m}”`);
  return { agents: [...agents.values()], sheets: mine.reduce((n, u) => n + u.sheets, 0), messages };
}

/** "Used by Varsha and Kiran". Nothing until it is known. */
export function UsedBy({
  usage,
  ids,
}: {
  usage: readonly CredentialUsage[] | undefined;
  /** The row's accounts: WhatsApp shows several as one. */
  ids: readonly string[];
}) {
  if (!usage || ids.length === 0) return null;
  const { agents, sheets, messages } = together(usage, ids);
  const users = [
    ...(agents.length > 2 ? [`${agents[0]} and ${agents.length - 1} more`] : agents.length ? [namesOf(agents)] : []),
    ...(sheets ? [sheetsOf(sheets)] : []),
    ...(messages.length ? [`your ${messages.join(" and ")} ${messages.length === 1 ? "message" : "messages"}`] : []),
  ];
  return (
    <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
      {users.length ? `Used by ${users.join(", and ")}` : "No agent uses it yet"}
    </p>
  );
}

/** What disconnecting stops: every agent by name, however many, because one left out is a surprise
 *  on a call. Until it is known, the general sentence. */
export function WhatStops({
  usage,
  id,
}: {
  usage: readonly CredentialUsage[] | undefined;
  id: string | null;
}) {
  if (!usage || !id) return <p>What uses it stops on your agents now.</p>;
  const { agents, sheets, messages } = together(usage, [id]);
  if (!agents.length && !sheets && !messages.length) return <p>No agent uses it.</p>;
  const all = agents.length > 1 ? `${agents.slice(0, -1).join(", ")} and ${agents[agents.length - 1]}` : agents[0];
  return (
    <>
      {all ? <p>{`${all} ${agents.length === 1 ? "stops" : "stop"} using it on calls now.`}</p> : null}
      {sheets ? <p>{`Call results stop going to ${sheets === 1 ? "a sheet" : `${sheets} sheets`}.`}</p> : null}
      {messages.length ? <p>{`${messages.join(" and ")} ${messages.length === 1 ? "stops" : "stop"} going to your callers.`}</p> : null}
    </>
  );
}
