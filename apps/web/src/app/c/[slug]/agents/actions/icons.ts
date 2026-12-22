/** The mark for a job that belongs to no one service, one per job wherever it is listed. */
import { CalendarCheck, CreditCard, Database, Link2, MessageCircle, Sheet, UserSearch } from "lucide-react";

import type { JobId } from "./jobs";

export const JOB_ICONS: Record<JobId, typeof CalendarCheck> = {
  booking: CalendarCheck,
  caller_lookup: UserSearch,
  whatsapp: MessageCircle,
  payment_link: CreditCard,
  crm: Database,
  sheets: Sheet,
  custom_api: Link2,
};
