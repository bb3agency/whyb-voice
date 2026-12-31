"use client";

import { MonoValue } from "@/app/admin/ops/opsLanguage";
import { StatusPill } from "@/components/admin/kit";
import { Panel } from "@/components/console/panel";
import { NoticeBox } from "@/components/ui";
import type { ConfigList } from "@/lib/api/opsConfig";

/**
 * Whether the process that answered can still reach the store. Rendered only when the
 * answer is NOT "yes" — a green box on every load trains people to stop reading it.
 */
export function StoreHealth({ config }: { config: ConfigList }) {
  if (config.never_loaded) {
    return (
      <Panel><NoticeBox
        tone="stop"
        title="This process has never read the configuration store"
      >
        <p className="mt-1">
          Console changes are not in force. Check the database is reachable.
        </p>
      </NoticeBox></Panel>
    );
  }
  if (config.stale) {
    return (
      <Panel><NoticeBox
        tone="warn"
        title="The last refresh of the configuration failed"
      >
        <p className="mt-1">
          Showing the last good read. A recent change may not be in force.
        </p>
      </NoticeBox></Panel>
    );
  }
  return null;
}

/**
 * The keys this console can NEVER change, with the reason (`GET /v1/ops/config`'s
 * `bootstrap` list). An operator looking for `APP_ENV` and finding nothing would read that
 * as "this build has no such setting".
 * No values, ever.
 */
export function EnvOnlyKeys({ keys }: { keys: ConfigList["bootstrap"] }) {
  if (keys.length === 0) return null;
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-body font-semibold text-ink">Set outside this console</h3>
        <p className="text-meta text-ink-muted">
          Each row says why, and where to set it. Values are never shown.
        </p>
      </div>
      <ul className="divide-y divide-line">
        {keys.map((entry) => (
          <li key={entry.key} className="py-2.5 last:pb-0">
            <p className="text-body font-emphasis text-ink">{entry.label}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              <StatusPill tone={entry.configured ? "ok" : "warn"}>
                {entry.configured ? "Set on the server" : "Not set on the server"}
              </StatusPill>
              <MonoValue>{entry.env_var}</MonoValue>
            </p>
            <p className="mt-1 max-w-prose text-meta break-words text-ink-muted">
              Cannot be set here. {asSentence(entry.reason)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The server's reason starts in the middle of a sentence ("it picks the database…"). */
function asSentence(reason: string): string {
  const said = reason.trim().replace(/^(because|same)\b[\s:,\u2014-]*/i, "");
  const full = said.charAt(0).toUpperCase() + said.slice(1);
  return /[.!?]$/.test(full) ? full : `${full}.`;
}
