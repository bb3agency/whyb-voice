"use client";

import { createContext } from "react";

import type { LightName } from "@/lib/light/palettes";

/** The light the stage stands in, so the agent's mark on its card has the same colours. */
export const StageLight = createContext<LightName>("green");
