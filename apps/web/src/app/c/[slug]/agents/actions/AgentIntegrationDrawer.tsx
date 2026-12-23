"use client";

/**
 * ONE INTEGRATION AS THIS AGENT HAS IT: where it is on, a real try, and what it did lately.
 * Nothing here changes its settings: those are the business's, on Integrations.
 */

import Link from "next/link";

import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { Disclosure } from "@/components/ui";
import { useCredentials, type ActionTool } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { bookingHalves, integrationLine, integrationSummary, integrationTitle, type AgentIntegration } from "./rows";
import { RunsPanel, TryIt } from "./TryIt";

export function AgentIntegrationDrawer({
  row,
  usedIn,
  agentId,
  agentName,
  session,
  integrationsPage,
  canTry,
  onClose,
}: {
  row: AgentIntegration;
  usedIn: ActionTool["used_in"];
  agentId: string;
  agentName: string;
  session: Session;
  integrationsPage: string;
  /** A try runs for real, so it is the owner's. */
  canTry: boolean;
  onClose: () => void;
}) {
  const eg = useVerticalExamples();
  const accounts = useCredentials(session).data;
  const { href } = useClientRealm();
  // Booking's runs worth reading are the bookings; the check runs on every caller's question.
  const logged = bookingHalves(row.tools).book ?? row.tools[0];

  return (
    <Drawer
      open
      onClose={onClose}
      // A number or a time typed to try it is nothing to save.
      dirty={false}
      title={integrationTitle(row.parts, eg)}
      description={integrationLine(row.parts, eg)}
      width="md"
      initialFocus="container"
    >
      <div className="space-y-6">
        <SettingRows className="-mt-3.5 border-b border-line">
          <SettingRow
            label="Settings"
            value={integrationSummary(row.parts, accounts) || "Nothing yet"}
            action={
              <Link className={TEXT_ACTION} href={integrationsPage}>
                Change
              </Link>
            }
          />
          <SettingRow
            label="On in"
            value={
              usedIn.length === 0 ? (
                <span className="text-ink-muted">No campaign or line yet</span>
              ) : (
                <span className="flex flex-col items-start gap-y-1">
                  {usedIn.map((job) => (
                    <Link
                      key={job.id}
                      className="font-emphasis text-brand-strong underline-offset-2 hover:underline [overflow-wrap:anywhere]"
                      href={href(`/c/${session.orgSlug}/${job.kind === "campaign" ? "campaigns" : "inbound"}/${job.id}`)}
                    >
                      {job.name}
                    </Link>
                  ))}
                </span>
              )
            }
          />
        </SettingRows>
        {row.tools.length > 0 ? (
          <>
            <section>
              <h3 className="text-body font-semibold text-ink">Try it</h3>
              {canTry ? (
                <TryIt parts={row.tools} agentId={agentId} session={session} />
              ) : (
                <p className="text-body text-ink-muted">Only an account owner can try it.</p>
              )}
            </section>
            {logged ? (
              <Disclosure variant="inline" headingLevel={3} title="Recent runs">
                <RunsPanel toolId={logged.id} agentId={agentId} session={session} />
              </Disclosure>
            ) : null}
          </>
        ) : (
          <p className="text-body text-ink-muted">Switch it on for {agentName} to try it.</p>
        )}
      </div>
    </Drawer>
  );
}
