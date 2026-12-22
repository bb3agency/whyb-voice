import type { TradePageCopy } from "../types";
import { typesetPage } from "../typeset";

import { page as clinics } from "./clinics";
import { page as realEstate } from "./real-estate";
import { page as insurance } from "./insurance";
import { page as coachingInstitutes } from "./coaching-institutes";
import { page as carDealers } from "./car-dealers";
import { page as restaurants } from "./restaurants";
import { page as hotels } from "./hotels";
import { page as homeServices } from "./home-services";

export const TRADES: readonly TradePageCopy[] = [
  clinics,
  realEstate,
  insurance,
  coachingInstitutes,
  carDealers,
  restaurants,
  hotels,
  homeServices,
].map(typesetPage);
