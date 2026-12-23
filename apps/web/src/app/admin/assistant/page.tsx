"use client";

import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";

import {
  AdminAssistantWorkspace,
  focusMain,
  type Destination,
} from "@/components/copilot/workspace/AssistantWorkspace";
import { adminSession } from "@/lib/api/admin";
import { resolveAdminDestination } from "@/components/admin/adminCopilotDock";
import { Refused } from "@/components/admin/readFailure";
import { PageStack, Panel } from "@/components/console/panel";

import { useAdminAccess } from "../access";

/** `/admin/assistant`: the admin assistant's conversation and its activity log (D-694). */
export default function AdminAssistantPage() {
  const session = useMemo(() => adminSession(), []);
  const router = useRouter();
  const access = useAdminAccess("copilot:admin", `use ${ASSISTANT_NAME}`);
  const onNavigate = useCallback(
    (destination: Destination) => {
      const path = resolveAdminDestination(destination.route);
      if (path === null) return;
      router.push(path);
      focusMain();
    },
    [router],
  );
  if (access.refused) {
    return (
      <PageStack>
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      </PageStack>
    );
  }
  return <AdminAssistantWorkspace session={session} onNavigate={onNavigate} />;
}
