"use client";

/**
 * The account's "Show me around" (W12.4), started by the owner from Help. It opens over the
 * Dashboard, which its first step names, so every way in is a link to `?tour=account`
 * (`accountTourHref`): it opens once and the parameter leaves the address.
 *
 * Mounted beside the phone's tabs, not in the Help menu that starts it: a phone does not draw that menu.
 */

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { MAIN_CONTENT_ID } from "@/components/ui";
import { ACCOUNT_TOUR_STEPS, ACCOUNT_TOUR_VALUE } from "@/lib/accountTour";
import { useLatePart } from "@/lib/latePart";

import { TOUR_PARAM } from "./agents/[agentId]/tour/tourModel";
import { HELP_LABEL } from "./HelpMenu";

const loadLayer = () => import("./agents/[agentId]/tour/AgentTour").then((module) => module.TourLayer);

export function AccountTour() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [step, setStep] = useState<number | null>(null);

  const asked = params.get(TOUR_PARAM) === ACCOUNT_TOUR_VALUE;
  const handled = useRef(false);
  useEffect(() => {
    if (!asked) handled.current = false;
    if (!asked || handled.current) return;
    handled.current = true;
    setStep(0);
    const rest = new URLSearchParams(params.toString());
    rest.delete(TOUR_PARAM);
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [asked, params, pathname, router]);

  const close = useCallback(() => {
    setStep(null);
    // What started it was on the page before this one: the keyboard goes to Help, or on a phone to the page.
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      const help = document.querySelector<HTMLElement>(`header button[aria-label="${HELP_LABEL()}"]`);
      (help && help.getClientRects().length > 0 ? help : document.getElementById(MAIN_CONTENT_ID))?.focus();
    });
  }, []);

  const TourLayer = useLatePart(loadLayer, step !== null, close);
  if (step === null || !TourLayer) return null;
  return <TourLayer steps={ACCOUNT_TOUR_STEPS} step={step} onStep={setStep} onClose={close} />;
}
