import type { IntegrationPageCopy } from "../types";
import { typesetPage } from "../typeset";

import { page as indiamart } from "./indiamart";
import { page as propertyPortals } from "./property-portals";
import { page as metaLeadAds } from "./meta-lead-ads";
import { page as leadsquared } from "./leadsquared";
import { page as websiteForms } from "./website-forms";
import { page as googleCalendar } from "./google-calendar";
import { page as whatsapp } from "./whatsapp";
import { page as razorpay } from "./razorpay";
import { page as yourOwnApi } from "./your-own-api";
import { page as googleSheets } from "./google-sheets";
import { page as zohoCrm } from "./zoho-crm";
import { page as hubspot } from "./hubspot";

export const INTEGRATIONS: readonly IntegrationPageCopy[] = [
  indiamart,
  propertyPortals,
  metaLeadAds,
  leadsquared,
  websiteForms,
  googleCalendar,
  whatsapp,
  razorpay,
  yourOwnApi,
  googleSheets,
  zohoCrm,
  hubspot,
].map(typesetPage);
