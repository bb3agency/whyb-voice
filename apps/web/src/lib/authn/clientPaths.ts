/**
 * The addresses of the client realm's pages. Apart from `clientAuthn.ts`, because a public page
 * links to them and must not hold the whole session machinery to do it.
 */

export const CLIENT_SIGN_IN_PATH = "/auth/sign-in";
export const CLIENT_ACCOUNT_PATH = "/auth/account";
/** The same page inside one business's console, for a person who has a business. */
export function clientAccountPath(slug: string): string {
  return `/c/${slug}/account`;
}
/**
 * Where a signed-in client user actually WORKS — the destination of a successful sign-in.
 *
 * Not a console URL, because there isn't one until the slug is known: `/c` is the junction
 * that reads `/v1/me` and forwards. Distinct from `CLIENT_ACCOUNT_PATH` for the reason
 * D-441 separated the admin pair — that page says "you are signed in" and offers two
 * sign-out buttons, so landing there after signing in is a dead end with a link on it.
 */
export const CLIENT_CONSOLE_PATH = "/c";
/** Setting a business up, for a person signed in who has none yet. */
export const BUSINESS_SETUP_PATH = "/signup/business";
export const CLIENT_FORGOT_PATH = "/auth/forgot-password";
export const CLIENT_RESET_PATH = "/auth/reset-password";
export const CLIENT_ACCEPT_INVITE_PATH = "/auth/accept-invitation";
