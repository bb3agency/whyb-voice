"use client";

import { Suspense } from "react";

import { FeaturesScreen } from "./FeaturesScreen";

/** The route is chrome only (UX-DOCTRINE §6); the screen lives in `FeaturesScreen`. */
export default function ClientFeaturesPage() {
  return (
    <Suspense>
      <FeaturesScreen />
    </Suspense>
  );
}
