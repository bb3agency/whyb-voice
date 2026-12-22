import type { PlacePageCopy } from "../types";
import { typesetPage } from "../typeset";

import { page as hyderabad } from "./hyderabad";
import { page as vijayawada } from "./vijayawada";
import { page as visakhapatnam } from "./visakhapatnam";
import { page as guntur } from "./guntur";

export const PLACES: readonly PlacePageCopy[] = [
  hyderabad,
  vijayawada,
  visakhapatnam,
  guntur,
].map(typesetPage);
