import type { ContentPageCopy } from "../types";
import { typesetPage } from "../typeset";

import { page as isAiCallingLegalInIndia } from "./is-ai-calling-legal-in-india";
import { page as n140And1600NumberSeries } from "./140-and-1600-number-series";
import { page as dltRegistrationForCalling } from "./dlt-registration-for-calling";
import { page as isCallRecordingLegalInIndia } from "./is-call-recording-legal-in-india";
import { page as howToCheckDndNumbers } from "./how-to-check-dnd-numbers";
import { page as aiCallingAgentPriceInIndia } from "./ai-calling-agent-price-in-india";
import { page as aiTelecallerVsHiringATelecaller } from "./ai-telecaller-vs-hiring-a-telecaller";
import { page as ivrVsAiPhoneAgent } from "./ivr-vs-ai-phone-agent";
import { page as autoDialerVsAiCallingAgent } from "./auto-dialer-vs-ai-calling-agent";
import { page as aiReceptionistForSmallBusiness } from "./ai-receptionist-for-small-business";
import { page as choosingATeluguAiVoiceAgent } from "./choosing-a-telugu-ai-voice-agent";
import { page as forwardYourNumberToAnAiAgent } from "./forward-your-number-to-an-ai-agent";
import { page as howFastToCallANewLead } from "./how-fast-to-call-a-new-lead";
import { page as appointmentReminderCallScript } from "./appointment-reminder-call-script";
import { page as paymentReminderCallScript } from "./payment-reminder-call-script";

export const GUIDES: readonly ContentPageCopy[] = [
  isAiCallingLegalInIndia,
  n140And1600NumberSeries,
  dltRegistrationForCalling,
  isCallRecordingLegalInIndia,
  howToCheckDndNumbers,
  aiCallingAgentPriceInIndia,
  aiTelecallerVsHiringATelecaller,
  ivrVsAiPhoneAgent,
  autoDialerVsAiCallingAgent,
  aiReceptionistForSmallBusiness,
  choosingATeluguAiVoiceAgent,
  forwardYourNumberToAnAiAgent,
  howFastToCallANewLead,
  appointmentReminderCallScript,
  paymentReminderCallScript,
].map(typesetPage);

/** How `/guides` groups them. Every guide is in exactly one group. */
export const GUIDE_GROUPS: readonly {
  readonly id: string;
  readonly heading: string;
  readonly slugs: readonly string[];
}[] = [
  {
    id: "rules",
    heading: "The rules, from the official pages",
    slugs: [
      "is-ai-calling-legal-in-india",
      "140-and-1600-number-series",
      "dlt-registration-for-calling",
      "is-call-recording-legal-in-india",
      "how-to-check-dnd-numbers",
    ],
  },
  {
    id: "choosing",
    heading: "What it costs and what to choose",
    slugs: [
      "ai-calling-agent-price-in-india",
      "ai-telecaller-vs-hiring-a-telecaller",
      "ivr-vs-ai-phone-agent",
      "auto-dialer-vs-ai-calling-agent",
      "ai-receptionist-for-small-business",
      "choosing-a-telugu-ai-voice-agent",
    ],
  },
  {
    id: "doing",
    heading: "Setting it up and what to say",
    slugs: [
      "forward-your-number-to-an-ai-agent",
      "how-fast-to-call-a-new-lead",
      "appointment-reminder-call-script",
      "payment-reminder-call-script",
    ],
  },
];
