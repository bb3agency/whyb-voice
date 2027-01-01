import { lastDays } from "@/components/console/dateChoice";
import { todayIST } from "@/components/arc/ist-dates";

/** The first day that is whole of records kept `days` days, as the server answers it. */
export const keptFrom = (days: number): string => lastDays(todayIST(), days).start;

/** What a read of the last `days` days is asked. */
export const askedFor = (days: number): string => `days=${days}&to=${todayIST()}`;
