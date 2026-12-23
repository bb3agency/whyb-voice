/**
 * The password bounds, mirrored from the hasher that enforces them (D-174).
 *
 * §5.7 defect 8 of `docs/evidence/raghava-platform-teardown.md`: the reference
 * implementation's client validator accepts 128 characters while its bcrypt hasher
 * silently truncates at 72 bytes, so it advertises a strength it does not store. **A
 * validator that is more permissive than the hasher is a security bug, not a cosmetic
 * mismatch** — every character past the truncation point is theatre.
 *
 * Ours does not truncate: `apps/api/authn/hashing.py` is Argon2id, its absolute bound is
 * `MIN_PASSWORD_CHARS` / `MAX_PASSWORD_CHARS`, and `apps/api/authn/policy.py` holds each
 * realm's floor (`MIN_CHARS_BY_REALM`, read through `min_password_chars`). The numbers
 * here are the same ones, and `tests/authnSourceGuards.test.ts` reads them back out of
 * those two files and fails if they drift. A validator looser than the server tells a
 * person their password is fine and then the submit is refused.
 *
 * The floor is 8 characters on every realm (D-765, founder decision 13 Oct 2026). It is
 * still looked up per realm because the API keeps that seam.
 *
 * NIST SP 800-63B-4 §3.1.1.2 is where the shape comes from — a length floor and no
 * composition rules, because forced character classes push people to predictable
 * substitutions. The API's own refusal sentence says the same ("There are no other rules
 * — no required …"), so the two halves tell one story.
 */

/** The realms the API authenticates in — `apps/api/authn/models.py::AUTHN_REALMS`. */
export type AuthnRealm = "client" | "admin";

/** Each realm's minimum, mirrored from `apps/api/authn/policy.py::MIN_CHARS_BY_REALM`. */
export const MIN_PASSWORD_CHARS_BY_REALM: Record<AuthnRealm, number> = {
  client: 8,
  admin: 8,
};

/** The smallest floor any realm imposes — the hasher's absolute bound. A form that knows
 * its realm shows that realm's floor instead. */
export const MIN_PASSWORD_CHARS = Math.min(...Object.values(MIN_PASSWORD_CHARS_BY_REALM));

/** Argon2id has no truncation point; this is the API's declared ceiling, not a hasher's. */
export const MAX_PASSWORD_CHARS = 128;

/** The one line shown with a new password's field. It names an easy way there as well as the
 * floor: §3.1.1.2 requires verifiers to "offer guidance to the subscriber to help the
 * subscriber choose a strong password", and a floor stated alone produces `Password@12345`. */
export function passwordRule(realm: AuthnRealm): string {
  return `At least ${MIN_PASSWORD_CHARS_BY_REALM[realm]} characters. A few unrelated words work well.`;
}

/** How many characters the server will count in this password. */
export function passwordLength(password: string): number {
  return [...password.normalize("NFC")].length;
}

/**
 * Why this password cannot be submitted, or `null` if it can.
 *
 * Length only, and both ends of it — the floor is the REALM's (see above). The upper bound is a real refusal rather than a
 * silent clamp: the API rejects an over-long body before it reaches the hash, on the
 * grounds that an unbounded password on an unauthenticated route is a free CPU sink, and
 * a client that quietly trimmed to fit would store a different password than the one the
 * person typed.
 *
 * Counted as the server counts, in characters of the normalised string (`policy.normalize`,
 * then Python's `len()`): `.length` counts an emoji twice, so four of them read "Long enough"
 * here and were refused there.
 */
export function passwordProblem(password: string, realm: AuthnRealm): string | null {
  const floor = MIN_PASSWORD_CHARS_BY_REALM[realm];
  const length = passwordLength(password);
  if (length < floor) {
    return `Use at least ${floor} characters — this one has ${length}.`;
  }
  if (length > MAX_PASSWORD_CHARS) {
    return `Use at most ${MAX_PASSWORD_CHARS} characters — this one has ${length}.`;
  }
  return null;
}
