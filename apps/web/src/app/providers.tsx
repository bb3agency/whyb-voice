"use client";

import type { ReactNode } from "react";

import { TooltipProvider } from "@/components/arc/tooltip";

import { QueryProvider } from "./queryProvider";

/** What every page of the two consoles stands in: the query client (`QueryProvider`) and the tooltips. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <TooltipProvider>{children}</TooltipProvider>
    </QueryProvider>
  );
}
