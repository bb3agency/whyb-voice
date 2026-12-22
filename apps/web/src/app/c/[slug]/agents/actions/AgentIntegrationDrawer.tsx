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
  onClose,
}: {
  row: AgentIntegration;
  usedIn: ActionTool["used_in"];
  agentId: string;
  agentName: string;
  session: Session;
  integrationsPage: string;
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
      title={integrationTitle(row.parts, eg)}
      description={integrationLine(row.parts, eg)}
      width="lg"
      initialFocus="container"
    >
      <div className="space-y-6">
        <SettingRows className="border-y border-line">
          <SettingRow
            label="Set up"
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
                <span className="flex flex-wrap justify-end gap-x-3 gap-y-1 max-sm:justify-start">
                  {usedIn.map((job) => (
                    <Link
                      key={job.id}
                      className="underline underline-offset-2 [overflow-wrap:anywhere]"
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
              <TryIt parts={row.tools} agentId={agentId} session={session} />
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
