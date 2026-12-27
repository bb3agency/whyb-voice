"use client";

import type { ReactNode } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { OwnWayContext, type OwnWay } from "@/components/contactUs";

const ALERTS: OwnWay = { words: "open Alerts", href: "/admin/ops/alerts" };
const ASK: OwnWay = { words: "tell a super admin" };

/** In the operator's console "contact us" is us: Alerts says what broke, and who may not open it
 *  tells somebody who may. */
export function OperatorsWay({ children }: { children: ReactNode }) {
  const { allowed } = useAdminAccess("ops:manage", "see the alerts");
  return <OwnWayContext.Provider value={allowed ? ALERTS : ASK}>{children}</OwnWayContext.Provider>;
}
