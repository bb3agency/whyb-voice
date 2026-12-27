"use client";

/**
 * Restore-on-mount, as a React hook (D-174, §5.4).
 *
 * The state machine is small and every transition in it is a decision §5.4 argues for:
 *
 * ```
 *              ┌── ok ─────────────────► ready
 *  restoring ──┼── partial ────────────► partial      (alive, one door short)
 *              ├── signed_out ─────────► signed-out   (HARD: blocks, clears)
 *              └── timeout|unreachable ► unreachable  (SOFT: retries on remount)
 * ```
 *
 * ## The hook takes its realm as an argument, and that is not realm sharing
 *
 * `useRealmSession(adminAuthn, "session")` and `useRealmSession(clientAuthn, "session")`
 * are two calls with two literal instances, made from two provider files that never
 * import each other. There is no branch on `realm` anywhere below — the same argument
 * `lib/authn/realm.ts` and `apps/api/authn/routes.py::_realm_router` both make, and the
 * same one CLAUDE.md's "never share session logic" is aimed at: what must be impossible
 * is a runtime path that carries a caller between realms, not a function written once.
 * `tests/authnSourceGuards.test.ts` pins that each provider names exactly one instance.
 *
 * ## The generation counter
 *
 * A restore that started before a sign-in must not be able to resolve after it and
 * overwrite the fresh session with its stale answer — including with `signed_out`, which
 * would log out a user who has just successfully logged in. `authn.generation()` is
 * captured before the await and compared after it; a mismatch drops the result on the
 * floor. §5.4 calls this "the kind of thing nobody writes until it bites", which is the
 * reason it is written here before it has.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { AuthnSession, RealmAuthn, RestoreAudience } from "./realm";
import { hasOpenDrafts, watchTyping } from "@/lib/useUnsavedGuard";

import { hadSession, noteTypingLost, rememberSession } from "./signedOutNotice";

export type RealmSessionStatus =
  /** The restore is in flight. A gate shows its waiting state; it does NOT show a shell. */
  | "restoring"
  /** A live, fully authenticated session. */
  | "ready"
  /** Password proved, emailed code not yet answered. Alive, and one route wide. */
  | "partial"
  /** The server said this session is not valid. The one state that clears. */
  | "signed-out"
  /** We could not find out. Soft: nothing cleared, nothing blocked, retry is offered. */
  | "unreachable";

export interface RealmSessionState {
  status: RealmSessionStatus;
  /** The server's answer, or `null`. Never derived from anything this browser decoded. */
  session: AuthnSession | null;
  /** Run the restore again — the remedy offered for `unreachable`. */
  retry: () => void;
  /** Adopt a session this tab just obtained (sign-in, second factor), without a round trip. */
  adopt: (session: AuthnSession) => void;
  /**
   * The session ended while words stood typed in a form. The page stays as it is, `status` stays
   * `ready`, and the provider covers it until the person has signed in again in another tab.
   */
  held: HeldPage | null;
}

export interface HeldPage {
  /** Ask whether they are signed in again. `false` while they are not. */
  ask: () => Promise<boolean>;
  /** Give the page and its words up: the ordinary signed-out road. */
  leave: () => void;
}

export function useRealmSession(
  authn: RealmAuthn,
  audience: RestoreAudience,
  /** Hold a page with typing on it when its session ends, rather than taking it away. */
  { holdTyping = false }: { holdTyping?: boolean } = {},
): RealmSessionState {
  const [status, setStatus] = useState<RealmSessionStatus>("restoring");
  const [session, setSession] = useState<AuthnSession | null>(null);
  /** Bumped by `retry()` to re-run the effect without touching the realm's generation. */
  const [attempt, setAttempt] = useState(0);
  /**
   * Set by `adopt`, so the effect below cannot start a restore that would race a session
   * this tab already holds. A ref rather than state because the effect must see the new
   * value on the SAME render that set it, and because changing it must not itself cause
   * a re-render.
   */
  const adopted = useRef(false);
  const [held, setHeld] = useState<HeldPage | null>(null);

  const adopt = useCallback(
    (next: AuthnSession) => {
      adopted.current = true;
      setSession(next);
      setStatus("ready");
      rememberSession(authn.realm);
    },
    [authn],
  );

  const retry = useCallback(() => {
    adopted.current = false;
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (adopted.current) return;

    // A HARD failure already recorded for this audience: do not ask again. The guest
    // audience has its own flag, which is what stops a dead console session from
    // disabling the sign-in page that exists to fix it (§5.4).
    if (authn.isBlocked(audience)) {
      setStatus("signed-out");
      setSession(null);
      return;
    }

    setStatus("restoring");
    const generationAtStart = authn.generation();
    /** Guards against a resolve landing after this component unmounted. */
    let live = true;

    void authn.restore(audience).then((outcome) => {
      if (!live) return;
      // §5.4's generation check. A sign-in, a second factor or a sign-out bumped the
      // generation while this was in flight, so its answer describes a session that no
      // longer exists. Dropping it is the whole point: `signed_out` from a stale restore
      // would eject a user who is, at this instant, signed in.
      if (generationAtStart !== authn.generation()) return;

      if (outcome.ok) {
        setSession(outcome.session);
        setStatus("ready");
        // THE ONLY PLACE THIS BROWSER LEARNS IT HAS A SESSION, which is why the mark is
        // made here rather than at a sign-in form: a reload of a tab that was already
        // signed in never touches a form, and it must leave the same evidence. See
        // `signedOutNotice` for why the evidence has to be local at all.
        rememberSession(authn.realm);
        return;
      }
      if (outcome.reason === "partial") {
        setSession(null);
        setStatus("partial");
        return;
      }
      if (outcome.reason === "signed_out") {
        setSession(null);
        setStatus("signed-out");
        return;
      }
      // SOFT. Nothing is cleared and nothing is blocked — see `RestoreOutcome`. The
      // session, if there is one, is still whatever the cookie says it is; all this tab
      // knows is that it could not find out.
      setStatus("unreachable");
    });

    return () => {
      live = false;
    };
  }, [authn, audience, attempt]);

  // A SESSION THAT ENDS UNDER AN OPEN CONSOLE. The restore above runs once, on mount, so a
  // session that idled out, was signed out from another device or was revoked by an
  // operator used to leave every panel answering 401 with no way to the sign-in page but a
  // reload. A data request's 401 is a reason to ASK again, not proof: the session is read
  // once more, quietly (nothing unmounts while it is), and only the server's
  // `signed_out` moves this realm to its gate, which then sends the person to sign in.
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const subjectRef = useRef(session?.subject_id);
  useEffect(() => {
    subjectRef.current = session?.subject_id;
  }, [session]);
  useEffect(() => {
    if (audience !== "session") return;
    let live = true;
    const typing = watchTyping();
    /** While the page is held: settles `true` once they are signed in again, `false` once left. */
    let hold: { back: Promise<boolean>; settle: (back: boolean) => void } | null = null;
    const holding = () => hold;
    const typed = () => hasOpenDrafts() || typing.typed();
    const end = () => {
      if (typed()) noteTypingLost();
      adopted.current = false;
      setSession(null);
      setStatus("signed-out");
    };
    const release = (back: boolean) => {
      const was = hold;
      hold = null;
      setHeld(null);
      was?.settle(back);
    };
    const holdPage = (): Promise<boolean> => {
      if (hold) return hold.back;
      let settle: (back: boolean) => void = () => {};
      const back = new Promise<boolean>((resolve) => (settle = resolve));
      hold = { back, settle };
      setHeld({
        ask: async () => {
          // The refusal that brought the page here is remembered; the sign-in happened elsewhere.
          authn.reset();
          const outcome = await authn.restore(audience);
          if (!live || !hold || !outcome.ok) return false;
          if (subjectRef.current && outcome.session.subject_id !== subjectRef.current) {
            window.location.reload();
            return false;
          }
          setSession(outcome.session);
          release(true);
          return true;
        },
        leave: () => {
          // The page is held only for its typing, and leaving gives it up: the sign-in page says so.
          noteTypingLost();
          adopted.current = false;
          setSession(null);
          setStatus("signed-out");
          release(false);
        },
      });
      return back;
    };
    const readAgain = async (): Promise<boolean> => {
      if (hold) return hold.back;
      if (statusRef.current !== "ready") return false;
      const generationAtStart = authn.generation();
      const outcome = await authn.restore(audience);
      if (!live) return false;
      // Another refused request may have been the first to learn of it.
      const meanwhile = holding();
      if (meanwhile) return meanwhile.back;
      if (generationAtStart !== authn.generation()) return false;
      if (!outcome.ok && outcome.reason === "signed_out") {
        if (holdTyping && typed()) return holdPage();
        end();
      }
      // Somebody else signed in from another tab: what is drawn here is the first person's.
      else if (outcome.ok && subjectRef.current && outcome.session.subject_id !== subjectRef.current) {
        window.location.reload();
      }
      return false;
    };
    /**
     * Resolves `true` when the request that was refused may be sent once more. The request waits
     * for the answer only where words are at stake: its refusal could take their form away first.
     */
    const askAgain = (): Promise<boolean> => {
      const read = readAgain();
      return hold || (holdTyping && typed()) ? read : Promise.resolve(false);
    };
    // The Back button can bring a console back whole, as it was drawn. After a sign-out here it is
    // taken away before it is asked about; otherwise the session is asked about again.
    const kept = (event: PageTransitionEvent) => {
      if (!event.persisted || statusRef.current !== "ready") return;
      if (hadSession(authn.realm)) void askAgain();
      else end();
    };
    const unsubscribe = authn.onSessionGone(askAgain);
    window.addEventListener("pageshow", kept);
    return () => {
      live = false;
      typing.stop();
      unsubscribe();
      window.removeEventListener("pageshow", kept);
      hold?.settle(false);
    };
  }, [authn, audience, holdTyping]);

  return { status, session, retry, adopt, held };
}
