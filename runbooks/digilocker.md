# DigiLocker, straight from the government (D-1213)

An owner proves who they are by signing in to their own DigiLocker. This runbook is for getting
our account, setting it up, and the first real check. What a client sees and what a reviewer does
is in `runbooks/kyc-review.md`.

Where each fact comes from (official documents of the National e-Governance Division, linked from
https://apisetu.gov.in/digilocker, read 26 Dec 2026):

- **SOP**: Partner Organisation Onboarding SOP for DigiLocker, 5 June 2024
- **Terms**: Terms of Use, Requester, 2 June 2025
- **MP**: Requester, Meri Pehchaan API Specification v2.4, 9 Sep 2026
- **Manual**: Partner's configuration manual, Requester (older, undated)

Anything marked UNKNOWN is in none of them. Do not guess it: ask DigiLocker at
partners@digitallocker.gov.in (Terms s.10).

## Before applying: have these ready

| Needed | Where it says so |
|---|---|
| The business registered under MSME (Udyam), MCA or Startup India. A sole proprietorship may apply. | SOP s.3(i), 3(ii)(g) |
| A working website that shows the online service | SOP s.3(iii) |
| An email address on our own domain. A personal one "is liable to be rejected". | SOP s.3(viii), 5(ii) |
| The founder's own DigiLocker account. Registration is only through it, with an Aadhaar OTP. | SOP s.4(i)(a), 6(iii)(a) |
| CIN, GSTIN, PAN and Udyam numbers: the portal verifies these "before proceeding". We have no CIN or GSTIN. UNKNOWN whether that stops a proprietorship: ask first. | SOP s.6(iii)(b) |
| Our own digital signature certificate. "May be required"; the API we use has no place for one. | SOP s.3(vii), 5(vii) |
| Time for a phone call in which they check what was typed | SOP s.4(i)(b), 5(iii) |

Ask them about SOP s.3(iv) too: partners "must have an authorization from the appropriate
governmental regulatory bodies to issue and authenticate documents". We only ask for an identity
and issue nothing. UNKNOWN whether it is asked of a requester.

What the Terms bind us to, read before signing:

- explicit, informed consent before anything is read, and the purpose told (s.4(c), 4(d)): built in;
- nothing kept beyond the transaction unless the law requires it (s.4(d), 6(b)): we keep the name, a
  masked number, the reference and the consent. **Counsel should confirm that this is allowed**;
- DigiLocker told of a breach within 24 hours (s.4(e), 13): `runbooks/data-breach-notification.md`;
- a yearly audit by a CERT-In empanelled auditor (s.15). **This costs money every year**; the
  documents give no price;
- data not stored or sent outside India without authorisation (s.18);
- we indemnify DigiLocker (s.6(e)), and Delhi courts decide (s.8);
- no charge now; one may come with notice (s.9).

## Applying

Only the founder can do this: it signs him in with his own Aadhaar, and he accepts the Terms.

1. Open https://apisetu.gov.in/digilocker and go to the partner portal from there. UNKNOWN: the
   portal's own address, which no document gives.
2. Sign in with his own DigiLocker account and finish the entity check with the numbers above.
3. Choose the services and describe the use case. "No deviation shall be allowed" from it later
   (SOP s.5(v)), so write exactly what we do:

   > WHYB Voice gives Indian businesses phone agents. Before a business may place calls, its
   > owner or authorised signatory proves who they are. They sign in to DigiLocker, consent, and
   > we receive their name and masked Aadhaar number, or their name and PAN. We keep the result,
   > the name, a masked number, the reference and the consent. We do not download, store or
   > share any document.

4. Ask for **the Meri Pehchaan sign-in with `scope=openid` and `acr` for `aadhaar` and `pan`**
   (MP p.6). Do **not** ask for issued documents, uploaded documents, e-Aadhaar XML or saving to
   DigiLocker: we use none of them.
5. Fill in the application. The documents name these fields; the live form may have others
   (UNKNOWN):

   | Field | Type exactly |
   |---|---|
   | Application name | `WHYB Voice` |
   | Application domain, no `www`, port or path (Manual, step 4) | `app.whybvoice.com` |
   | Redirect URI, "the exact URI" (MP p.5) | `https://app.whybvoice.com/oauth/callback/digilocker` |
   | App ID, if it asks us to choose: letters only (Manual, step 4) | `whybvoice` |
   | Contact email | the address on our own domain |

   Copy the redirect address from the console (Settings, Platform configuration, Compliance,
   DigiLocker) rather than from here.
6. Do not ask for test access: "No requests of temporary access for any testing purpose" (SOP
   s.5(vi)). They may ask for a demo of the flow and test data before going live (s.5(viii)): send
   the pictures of our screens.
7. Take the call, then wait. A manager, a committee and the CEO approve (SOP s.4(ii), 6(vi)).
   UNKNOWN: how long that takes.

Never put the client ID or secret in an email, chat, ticket or picture. An account whose details
are seen in public is blocked without notice (SOP s.5(xiv)).

## Switching it on

1. **The privacy notice first** (gate K-1). It must say that the owner signs in at DigiLocker, what
   DigiLocker sends us and what we keep.
2. Settings, Platform configuration, **Compliance**: save **DigiLocker client ID**.
3. **Credentials and keys**: save **DigiLocker client secret**.
4. Back in Compliance, DigiLocker, press **Check now**. It asks DigiLocker for its public list of
   issuers, signed with our secret, and sends nothing about any person.
5. Set **Owners verify through** to **DigiLocker**. It is on for every client from that moment,
   including those on a free trial, who could not verify until now.

Off again: clear **Owners verify through**. Clients go back to the PAN card review, and an owner who
is at DigiLocker at that moment is told it is not available when they return.

## First real check

There is no test server in the documents, so the first check is a real one. The founder does it on
his own account, as soon as it is switched on, once with Aadhaar and once with PAN.

- **It says "DigiLocker confirmed you"** and the record shows his name and a masked number: gate
  K-2 passes. Look at how his name is spelled: DigiLocker's own record of him, or the ID's? Write
  the answer in K-2.
- **The alarm `digilocker_answer_unreadable`**: switch it off. The log line
  `digilocker_answer_rejected` names the check that failed: `iss` (the answer names another
  issuer than the document's sample), `aud` (it is not made out to our ID), `exp`, `missing` (no
  signed-in answer at all, so the account is probably not approved for it) or `shape`. With no
  such line, the name was missing. Nothing the answer said is logged, on purpose. The claim names
  are in `apps/api/compliance/kyc_providers/digilocker.py`.
- **"That ID is not in your DigiLocker" though it is**: the masked number came under another name
  than the sample's `masked_aadhaar` or `pan_number`, or in another shape. Same file.

## Keeping the account

- Every three months: send the usage report (SOP s.4(vii)). The number of checks, on
  the server:

  ```
  sudo -u postgres psql -d whyb -c "SELECT to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month, id_document, status, count(*) FROM kyc_verification_requests WHERE provider = 'digilocker' GROUP BY 1, 2, 3 ORDER BY 1"
  ```
- Use it at least once in three months: an unused account is disabled (SOP s.5(xii)).
- Every year: the CERT-In audit (Terms s.15). The SOP (s.6(viii)(a)) also speaks of an STQC audit
  report. UNKNOWN whether one report serves both.
- Tell them if the authorised person or a contact changes (SOP s.5(xiii)).

## Alarms

| Alarm | Do |
|---|---|
| `digilocker_credentials_refused` | **Check now**. Refused there too: copy the ID and secret again from the partner portal, or ask whether the account was disabled. |
| `digilocker_answer_unreadable` | Switch it off, then as under First real check. |

The log line `digilocker_token_not_revoked` is not an alarm: the access we could not give back ends
by itself (3600 seconds in the document's sample) and was never used.
