import { notFound } from "next/navigation";

import { LookKit } from "./LookKit";

import "@/app/console.css";

/** The WHYB kit on one page (docs/design/redesign-whyb/HOW-TO-CONVERT.md). Development only. */
export default function LookKitPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <LookKit />;
}
