import { TEXT_ACTION } from "@/components/console/section";

/** The quiet actions under the cards of Alerts. */
export const LINK = `${TEXT_ACTION} mx-0`;

export type DeviceLinkProps = {
  /** What it opens stands open. */
  open: boolean;
  onPress: () => void;
};
