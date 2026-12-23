/**
 * The self-serve signup setting the public site reads at build time. No "use client"
 * directive: the home page renders on the server, where a constant read from a client
 * module is a client reference rather than its value.
 */

import { SUPPORT_EMAIL } from "@/lib/companyFacts";

/**
 * Who to talk to when the online door is shut. The env value overrides; unset (the shipped
 * default) falls back to the published support mailbox, the address the legal pages already
 * give for account questions. An empty fallback left the closed signup panel saying "Talk to
 * us" with no way to do it — the end of the only acquisition funnel.
 */
export const SIGNUP_CONTACT_EMAIL = process.env.NEXT_PUBLIC_SIGNUP_CONTACT_EMAIL || SUPPORT_EMAIL;
