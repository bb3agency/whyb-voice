"""WHICH documents bind a client, WHICH version is current, and WHEN a change re-asks.

THE SOURCE OF TRUTH FOR DOCUMENT IDENTITY LIVES HERE AND THE WEB BUNDLE MIRRORS IT.
`apps/web/src/lib/legal/` holds the PROSE — the eight documents, their sections and the
`{{PLACEHOLDER}}` machinery — and it is authoritative for that. It cannot be
authoritative for the version an acceptance row names, because a row in Postgres is
compared against this constant on every read of every gate, on a machine that never runs
Node. So the identity of a document (slug · revision · material · effective date) is
declared once, HERE, and `apps/web/src/lib/legal/versions.ts` carries the copy the
screens need. `scripts/check_docs_drift.legal_catalogue_drift()` fails CI when the two
disagree — the mechanism §4b already uses for the TTS rate card, for the same reason: a
mirror nothing checks is a mirror that is wrong the first time one side moves.

WHAT THAT GUARD DOES NOT PROVE, AND WHAT NOW DOES. It compares IDENTITY, not TEXT: nothing
in this tree can read the prose of a TypeScript module from Python without a TS parser. So
until 7 September 2026 a lawyer editing a clause in `terms.ts` without bumping `revision`
here produced an acceptance row naming a version whose words had changed, and no check saw
it — the discipline that closed it was human, and this paragraph used to end there.

It is now mechanical, ONE DIRECTORY OVER RATHER THAN HERE. Every revision in
`apps/web/src/lib/legal/versions.ts` carries a `contentHash` — sha256 of that document's
OPERATIVE TEXT, meaning every string a reader of `/legal/<slug>` is shown with the
`{{PLACEHOLDER}}` tokens resolved, and not the module's imports, comments or formatting —
and `apps/web/tests/legalContentHash.test.ts` fails in both directions: words that moved
under an unbumped revision, and a bump whose words are identical to the revision before it
(a different mistake, and the one that teaches clients to click through an acceptance).
`pnpm -C apps/web legal:hashes` prints the value; nothing writes it.

NO HASH IS MIRRORED HERE, DELIBERATELY. The prose exists only in TypeScript, so this side
could never recompute one — a hash copied into this file would be a number that looks
authoritative and that nothing on this side can check or contradict, which is exactly the
laundering hard rule 11 forbids. This module stays authoritative for a document's
IDENTITY, which is what an acceptance row is compared against; the bundle is authoritative
for its WORDS, which is where they live. `check_docs_drift` asserts the one thing Python
can honestly assert — that the current revision of every document HAS a hash.

`PENDING_LEGAL_REVIEW` is the other mechanical half, and it is the one that matters most
today.

--------------------------------------------------------------------------------
THE VERSION CARRIES THE REVIEW STATE, WHICH IS WHY THE FLIP NEEDS NO SPECIAL CASE
--------------------------------------------------------------------------------

The set was published on 2 September 2026. Until then `apps/web/src/lib/legal/
placeholders.ts` carried a pending-review constant, the documents showed a draft banner,
and nearly every fact in them — the supplier's name, the named Grievance Officer, the
principal place of business — was a visible blank; LEGAL-OPS-PLAYBOOK.md:481 is blunt
about what that was worth commercially: *"Templates + draft banner are not a defence."*
Every one of those blanks was filled before the flip, and the bundle's own
`assertLegalSetPublishable` refuses to render a document if one is not.

An acceptance taken in that period is PROVISIONAL, and the review state is part of the
version string rather than a flag beside it, which is why a stored row still says which
of the two it was:

    revision "1", pending review   ->  "1+pre-review"
    revision "1", reviewed         ->  "1"

The moment a human turns that constant off, every document's current version changes,
every stored acceptance names a version that is no longer current, and
`reacceptance_required` demands the whole set again — because a change of review state is
MATERIAL by construction. Nothing special-cases the transition; it falls out of
versioning, which is what was asked for. What it DOES need is one edit on each side of
the mirror, and the drift guard names the side that was missed.

(The transition is deliberately described without quoting the constant beside a boolean
literal: `check_docs_drift`'s section 5 reads `NAME is False` as a claim about the tree's
current value, and a sentence about what WILL happen would be reported as prose that has
gone stale.)

--------------------------------------------------------------------------------
BLOCKING vs READABLE
--------------------------------------------------------------------------------

Four documents bind the client and are accepted: Terms of Service, Privacy Policy, the
DPA and the Acceptable Use Policy. LEGAL-OPS-PLAYBOOK.md:475 puts the DPA in the "client
signs or clickwrap" column, and §13's "must publish" list is where the other three come
from. The remaining four published documents — sub-processors, refunds, grievance,
cookies — are readable and are NOT accepted: a sub-processor list is a notice we owe the
client, not a promise they make us, and demanding a signature on it would make every
vendor change a consent event for every tenant.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Final

#: MIRRORS `apps/web/src/lib/legal/placeholders.ts::PENDING_LEGAL_REVIEW`.
#:
#: Not imported (there is no import from TypeScript) and not inferred: it is declared
#: here and the drift guard fails CI if the two ever disagree. That is deliberately a
#: LOUD coupling — flipping it publishes eight legal documents and invalidates every
#: acceptance in the ledger, which is a change that should cost a diff on both sides with
#: a name on it. It was flipped on 2 September 2026, on the founder's instruction given
#: after a lawyer's review of the set, and with every placeholder in the bundle filled
#: first (the bundle's own `assertLegalSetPublishable` refuses the render otherwise).
PENDING_LEGAL_REVIEW = False

#: The suffix a pre-review version carries. A separator that cannot occur in a revision
#: id, so `_split` is unambiguous.
PRE_REVIEW_SUFFIX = "+pre-review"

#: Thirty whole days between the day the email goes and the day the revision binds.
NOTICE: Final = timedelta(days=31)

#: One email a week at most says that our agreements changed (D-1361): what is released within this
#: long of the last one waits for the end of it and goes out together.
EMAIL_EVERY: Final = timedelta(days=7)
#: The first release day that waits. Until then each day's revisions were emailed on their own, and
#: the days those accounts were told to accept by stand.
WEEKLY_FROM: Final = date(2026, 12, 30)


@dataclass(frozen=True, slots=True)
class Revision:
    """One authored revision of one document.

    `material` describes the STEP INTO this revision, not the document: it answers "does
    somebody who accepted the previous revision have to accept again?". On the first
    revision there is no previous one, and it is True because a first acceptance is
    required anyway — which keeps the predicate a single rule instead of a rule plus an
    edge case.
    """

    revision: str
    material: bool
    #: WHY this revision exists, for the reader deciding whether `material` is right.
    note: str
    #: The IST day it is released. The owners are emailed that day, or when the week's email goes
    #: (`announced_on`, `workers/terms_notice`), which starts the notice our Terms promise ("we may
    #: amend these terms on 30 days' notice by email"). Every material revision from D-1230 on has
    #: one; the older ones, None, bind at once.
    notified_on: date | None = None
    #: What changes, in the client's words, for that email. Goes with `notified_on`.
    summary: str = ""
    #: From this revision on, the document tells us to let the in-app assistant read the account
    #: (D-1363). An account that has accepted every document with one is on
    #: (`service.assistant_instructed_at`).
    instructs_assistant: bool = False

    @property
    def binds_from(self) -> date | None:
        """The first IST day an account that has not accepted it is stopped; None for at once."""
        return None if self.notified_on is None else announced_on(self.notified_on) + NOTICE


@dataclass(frozen=True, slots=True)
class LegalDocumentSpec:
    """One published document, as the server knows it."""

    slug: str
    #: The title the console prints. It IS the bundle's `shortTitle`, compared by the
    #: drift guard — one document, one name, in both realms.
    title: str
    #: Does an unaccepted copy of this document stop the organisation operating?
    blocking: bool
    #: Oldest first. The last entry is the current revision.
    revisions: tuple[Revision, ...]
    #: The date the document starts binding, ISO-8601, or None while it has none.
    #:
    #: 18 December 2026 for every document — the day the set took the WHYB Voice name. It must be
    #: the same day the bundle's `{{EFFECTIVE_DATE}}` placeholder prints in the page
    #: header, in that placeholder's prose spelling; a date here that the published page
    #: does not show would be a claim nobody can check (hard rule 11).
    effective_date: str | None = None

    @property
    def current(self) -> Revision:
        return self.revisions[-1]

    @property
    def current_version(self) -> str:
        return version_of(self.current.revision)


def version_of(revision: str) -> str:
    """The wire version for an authored revision, under the review state in force."""
    return f"{revision}{PRE_REVIEW_SUFFIX}" if PENDING_LEGAL_REVIEW else revision


def _split(version: str) -> tuple[str, bool]:
    """`("1", True)` for `"1+pre-review"` — the revision, and whether it was provisional."""
    if version.endswith(PRE_REVIEW_SUFFIX):
        return version[: -len(PRE_REVIEW_SUFFIX)], True
    return version, False


def is_provisional(version: str) -> bool:
    """Was this version accepted before legal review? Reads a stored row, so it must
    answer for versions the current review state no longer produces."""
    return _split(version)[1]


_COPY_ON_REQUEST: Final = (
    "For 30 days after an account is closed, we send you a copy of your data if you write to us. "
    "The old text said you could export it yourself, which a closed account does not allow."
)

_CARRIER_HEARS: Final = (
    "The phone company that carries your calls now also turns callers' words into text, and speaks "
    "some of the voices you can choose. The speech company we used before steps in when it cannot."
)

_AS_WE_WORK_TODAY: Final = (
    "We corrected what these pages say about how we work today: your calls run on a cloud "
    "service in Mumbai, no company we use has signed a data-processing agreement with us yet, "
    "and we do not have a second reviewer or a separate practice system. Your two call notices "
    "are one setting for the whole account, and TRAI's rules of September 2026 ask you to "
    "declare automated calls to your phone company before they start."
)

_WHAT_IS_ADDED: Final = (
    "What you tell us about your business, and the files, web pages and websites you add, are also "
    "read by the language model provider, to say them in short and to write your agents' training "
    "and scripts. Phone numbers and email addresses in that text are masked first, except in what "
    "you type for the assistant to learn and in the instructions you give for a campaign or an "
    "agent; a photo or scanned page is read as it is."
)
_LIST_PHOTOS: Final = (
    "If you add a photo or a scanned page of a list of people to a campaign, our language model "
    "provider reads the names, numbers and other details on it. We can also read a list of people "
    "from a Google Sheet you choose."
)

_NUMBER_IN_EMAILS: Final = (
    "The alerts and daily summaries we email you now have the caller's whole phone number, beside "
    "their name and the call summary. The company that delivers our emails receives it too."
)

_CALLER_TOLD_TO_TEAM: Final = (
    "When you switch it on, WHYB Voice also sends the people you choose to take calls a WhatsApp "
    "message from its own number, through Meta, about a caller being put through to them: the "
    "caller's name, number and the reason for the call."
)

_WHAT_IS_TRUE_TODAY: Final = (
    "We corrected what these pages say. Our staff can look at your screens and, to support you, "
    "make changes, each recorded under their own name. When a person's data is erased, the notes "
    "the in-app assistant keeps are searched for their number too. The copy of their data you can "
    "give a person also has their bookings and the notes your team wrote about them. The list of "
    "data we handle for you names bookings and calendar entries. Phone numbers are not masked in "
    "what you type for the assistant to learn or in the instructions you give for a campaign or an "
    "agent."
)
_STAFF_AND_ERASURE: Final = (
    "We corrected what these pages say. Your team members can add knowledge once that is switched "
    "on. You can switch it on, and our staff can when they view your account, recorded under their "
    "own name. When a person's data is erased, their bookings and your team's notes about them are "
    "erased too. A complaint a person made to their phone company keeps their number until it is "
    "closed, and never more than 90 days."
)
_FEWER_COMPANIES: Final = (
    "We use fewer companies now. These pages no longer name a backup call platform, a second phone "
    "company or a choice of AI models. The AI model is included in your price, and one company "
    "provides it. The search on your dashboard also reads the words of your own calls and leads. "
    "Two new companies are listed that can look up news, rates and the weather during a call. "
    "They are off for now, and only an agent you switch this on for would use them."
)
_MESSAGE_CALL_PRICE: Final = (
    "A call that plays a recorded message is charged for each started 30 seconds, at the price on "
    "our pricing page."
)

_CALENDAR_BOTH_WAYS: Final = (
    "Connecting Google Calendar lets your agent see when you are free, add bookings to it, and "
    "keep them the same in both places: we read bookings and events that have a phone number, "
    "and change or remove the ones booked here."
)

_LIST_CONFIRMED: Final = (
    "Before a campaign starts, the person starting it confirms that everyone on the list is your "
    "customer, contacted you, or agreed to be called, and that the list was not bought. We keep "
    "who confirmed it and when. We no longer ask where a list came from."
)
_ASSISTANT_ON: Final = (
    "Once you accept, the in-app assistant is on, unless you have turned it off. It reads your "
    "account to help you, including people's phone numbers, contact details and call transcripts, "
    "which are sent unmasked to the AI models that answer it. You can turn it off in Settings at "
    "any time."
)

# Every published document, in the order `apps/web/src/lib/legal/index.ts` lists them, so
# the console and the public `/legal` index read the same sequence.
#
# ═══ ADDING A REVISION ═══
# An edit to a document's OPERATIVE TEXT is a new `Revision`, appended here and mirrored
# in `versions.ts`. `material=True` when somebody who accepted the previous revision must
# accept again — a changed obligation, a changed liability position, a new processing
# purpose. `material=False` for a correction that changes nothing anybody agreed to: a
# typo, a broken cross-reference, a filled-in placeholder that made no promise.
# A non-material revision still shows the client a banner and still records an
# acknowledgement row when they dismiss it (see `service.record_acceptance`); it just
# never stops them operating.
#
# A MATERIAL one also takes `notified_on`, the day it is released, and `summary`: every account
# that accepted the version before is emailed, and goes on under it for the thirty days our Terms
# promise. One of a document nobody accepts is told in the same email.
#
# THE MIRROR'S ENTRY CARRIES ONE MORE FIELD THAN THIS ONE: a `contentHash` of the words
# that revision publishes (see the header). Append the revision in both files, and print
# the hash for the new entry with `pnpm -C apps/web legal:hashes` — the frontend suite
# fails until it is there, and fails if a revision was added whose words did not move.
DOCUMENTS: tuple[LegalDocumentSpec, ...] = (
    LegalDocumentSpec(
        slug="privacy",
        title="Privacy Policy",
        blocking=True,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                True,
                "Speech-leg residency and the model-training promise corrected against "
                "the speech vendor's published terms and privacy policy: an Indian "
                "VENDOR is not India-only PROCESSING, and its terms permit training on "
                "inputs and outputs absent a signed order form.",
            ),
            Revision(
                "3",
                True,
                "The in-app assistant became an agent that reads a client's own records "
                "and proposes changes, and gained a store of what it was asked and what "
                "it learned. A new category of stored personal data, a new processing "
                "purpose and a widened description of what the dashboard language leg "
                "receives; the owner's switch for staff knowledge curation stated too.",
            ),
            Revision(
                "4",
                False,
                "Published. The set came out of draft on 2 September 2026: every "
                "placeholder in the bundle was filled, the entity narration and the "
                "internal blocker names came out of the prose, and the pending-review "
                "banner came off. Non-material — nothing anybody agreed to changed "
                "meaning, and the review-state flip re-demands the set on its own.",
            ),
            Revision(
                "5",
                False,
                "The published principal place of business was reduced to the city, "
                "state and country: the street lines were the founder's home address "
                "and no identification duty asks for them. Non-material — the "
                "identification is narrower, and nothing anybody agreed to changed "
                "meaning.",
            ),
            Revision(
                "6",
                True,
                "The second voice quality brought a second speech vendor into the "
                "notice. Section 6 states what that vendor's own published privacy "
                "policy permits it to do with what it receives and what it receives "
                "(the words an agent speaks, as text, a turn at a time — never the "
                "caller's audio, transcript or recording); section 8 states that where "
                "it processes has not been established and names no country for it; and "
                "voice synthesis is no longer described as running wholly on the Indian "
                "provider. MATERIAL — a new recipient of caller-derived text is a new "
                "disclosure, not a clarification.",
            ),
            Revision(
                "7",
                True,
                "Section 9 publishes two retention periods the notice had never "
                "disclosed and one it enforced in silence. An uploaded campaign contact "
                "list and a promised call-back — a name, a number and a note about "
                "someone who may never have been dialled — previously aged out never, "
                "and now expire on the lead and transcript clocks; and what an agent "
                "remembers about a CALLER between calls was enforced at 180 days while "
                "appearing in no published table. MATERIAL, conservatively: nothing here "
                "is a new use of anybody's data and every period either shortens a "
                "retention or names one already running, but a reader of revision 6 "
                "could not have known an uploaded list was kept indefinitely or that "
                "their callers were remembered for six months, and what is kept about "
                "you is exactly what a person agrees to.",
            ),
            Revision(
                "8",
                True,
                "The speech vendor no longer synthesises the agent's voice. It still "
                "hears every call and still reads the first pass over the transcript, so "
                "nothing this notice says about what it receives or what its own terms "
                "permit changed; the cheaper voice quality passed to a third company, and "
                "BOTH voice qualities are now spoken by companies whose processing "
                "location has not been established. Two things a reader of revision 7 was "
                "told are WITHDRAWN rather than reworded: that voice synthesis ran on the "
                "Indian provider for agents on the first quality, and that a client could "
                "keep an unplaceable synthesiser away from their callers by keeping every "
                "agent on the other quality. MATERIAL — where an agent's voice is made, "
                "and whether there is a choice that keeps it with a company whose "
                "published position somebody has read, are both things a reader agreed "
                "to; and nobody here has been able to open a page the new company "
                "publishes.",
            ),
            Revision(
                "9",
                True,
                "A client may now verify their own identity through DigiLocker with a "
                "licensed intermediary (D-635). Section 4 states what that route "
                "collects: the intermediary handles the Aadhaar, WHYB Voice receives the "
                "confirmation, the intermediary's reference, the name confirmed and the "
                "date, and no Aadhaar number or identity document is received or stored "
                "by either route. MATERIAL — an intermediary may now stand between the "
                "client and us on this path, and a new party in a data flow is a new "
                "disclosure rather than a clarification. The section 29 reasoning is "
                "unchanged and the twelve-digit refusal now covers three more fields.",
            ),
            Revision(
                "10",
                False,
                "The voice-platform wording from the Bolna era is replaced by the owned "
                "runtime it describes (D-639 deleted Bolna): the call runs as a program of "
                "ours on Pipecat Cloud in a region whose country is not established, over "
                "the telephone carrier Vobiz, which states no processing location; carrier "
                "callbacks are accepted from the carrier's published addresses, with its "
                "call record as the record of truth; and the carrier's copies are named "
                "among those an erasure reports as unconfirmed. NON-MATERIAL, the "
                "founder's call (2 Oct 2026): a factual correction of vendor wording, and "
                "no right or obligation changes. No residency claim is added.",
            ),
            # The founder's call (3 Oct 2026), D-668.
            Revision(
                "11",
                False,
                "Call recording wording (D-668): our copies of call recordings are kept "
                "for 90 days and then deleted; Vobiz records the call, we copy the "
                "recording into our own storage, and Vobiz's copy is deleted one day after "
                "ours is saved, never kept beyond its own limit of up to 30 days; an "
                "erasure deletes the carrier's recordings through its published deletion "
                "and its call records remain a written request. NON-MATERIAL, the "
                "founder's call (3 Oct 2026): no right or obligation changes.",
            ),
            # D-679.
            Revision(
                "12",
                True,
                "Vendor names are removed (D-679): the notice describes sub-processors by "
                "category and says a named list is available on request. Every disclosure is "
                "kept without the name: the speech provider's cross-border transfers and "
                "training terms, the carrier's recording, object storage outside India, the "
                "language model's United States region and the three model providers. Adds "
                "that a deployment may run the call on a hosted voice platform that states "
                "storage in India and a language-model step that may be processed outside "
                "India. MATERIAL: how recipients are disclosed changes.",
            ),
            # D-687.
            Revision(
                "13",
                True,
                "Calls run on the hosted voice platform since 7 Oct 2026, so sections 6 and 8 "
                "describe it as the live path, with its India and no-training statements "
                "reported as its own (including that it may train on its pay-as-you-go plan "
                "unless switched off); the speech provider reads transcripts after the call "
                "and hears calls only on our own call program; the cheaper voice is the "
                "platform's own and the dearer one a separate company; the platform's own "
                "recording retention is stated. MATERIAL: a new training position on the "
                "live call path.",
            ),
            # D-692.
            Revision(
                "14",
                True,
                "D-692: section 4's KYC entry now says what verification keeps: the "
                "business document (encrypted, kept while the account is open), the owner "
                "ID file until review or 30 days, the masked number, the name check and the "
                "provider reference; the outbound pledge record replaces the DLT "
                "registration row. MATERIAL: a stored document class that revision 13 said "
                "we never hold.",
            ),
            Revision(
                "15",
                True,
                "Section 4's DigiLocker route now says we receive the whole record the owner "
                "chose (which can include date of birth, gender, address and contact details, "
                "a photo link and the full PAN), read it in memory and keep only the name on "
                "it, whether that name matches the OWNER the client named (not the business) "
                "and the masked number; the kept list gains that name. MATERIAL: a reader "
                "learns we receive more than revision 14 said.",
            ),
            # D-696.
            Revision(
                "16",
                False,
                "D-696: section 4's upload route takes the owner's PAN card only, no longer "
                "an Aadhaar copy (Aadhaar regulation 16C(1)), and says our reviewer matches "
                "the PAN, name and date of birth at the Income Tax 'Verify Your PAN' "
                "service; the kept list gains that the PAN check matched, who checked and "
                "when, and says the date of birth is never stored. NOT MATERIAL: we collect "
                "less than revision 15 described, so nobody needs to accept again.",
            ),
            # D-694 G-1, D-698.
            Revision(
                "17",
                True,
                "D-694/D-698: the in-app assistant runs first on the provider whose "
                "developer service names no region, only while its no-training plan is "
                "recorded, with the East US 2 provider as its fallback; and it now makes the "
                "changes a person asks for — reversible ones at once with an Undo, anything "
                "that calls, spends, publishes, deletes or changes do-not-call only on a "
                "confirm. MATERIAL: a new place where what a client types is processed, and "
                "'nothing it suggests takes effect on its own' stopped being true.",
            ),
            # D-700.
            Revision(
                "18",
                False,
                "D-700: section 7 says a client can have its agent act in the client's own "
                "accounts during a call (CRM, spreadsheet, calendar, WhatsApp, Razorpay "
                "payment links, its own API), that those companies are the client's "
                "processors acting on its instruction, what reaches them, and that a "
                "WhatsApp or payment link needs the caller's messaging consent. NOT "
                "MATERIAL: nothing we do on our own account changed; each flow runs only "
                "when a client connects its own account and switches it on.",
            ),
            # D-703.
            Revision(
                "19",
                False,
                "D-703: 'Identity and sign-in' says a person may sign in with Google, what "
                "Google tells us (name, email, whether it is verified, a fixed account "
                "identifier) and that Google learns of the sign-in. NOT MATERIAL: an option "
                "a person chooses; nothing changes for an account that does not use it.",
            ),
            Revision(
                "20",
                False,
                "'Information from your Google account': what each Google feature uses, and "
                "that our use follows Google's API Services User Data Policy including "
                "Limited Use (required for OAuth app verification). NOT MATERIAL: it narrows "
                "how we may use data the notice already described.",
            ),
            # D-727, D-715, D-722.
            Revision(
                "21",
                True,
                "Section 6 and the dearer voice quality's entry say that company has "
                "received the agent's spoken words since 11 October 2026, which can include "
                "personal data a caller gave, where revision 20 said nothing had been sent "
                "to it. Also business-neutral examples (no symptom or appointment slot; a "
                "calendar booking). MATERIAL: caller personal data now reaches a company the "
                "previous revision said received nothing.",
            ),
            # D-763.
            Revision(
                "22",
                False,
                "D-763: sections 3, 6, 8, 9, 10.1 and 12.4 drop our own call program, its "
                "telephone carrier, its hosting platform and the second voice-synthesis "
                "company, none of which the live deployment used; incoming callbacks are the "
                "hosted voice platform's signed ones. NOT MATERIAL: fewer recipients, and "
                "nothing anybody receives changes.",
            ),
            # D-781.
            Revision(
                "23",
                True,
                "D-781: section 3.2 says a person can attach files to the in-app assistant, "
                "sent whole and unredacted to its language-model provider, not reviewed or "
                "scanned, and deleted with the conversation and within 30 days; section 8 "
                "says they go to the same providers and places. MATERIAL: new personal data "
                "reaches a provider, unredacted.",
            ),
            # D-788.
            Revision(
                "24",
                True,
                "D-788: sections 3.2, 4.2, 4.3, 6, 8, 9, 10.1 and 12.4 say the in-app assistant is "
                "off until the account owner turns it on, then sends what is typed, attached and "
                "read in the account (phone numbers, contact details, full transcripts) unmasked "
                "to its providers, its standby only masked text; that an erasure deletes stored "
                "turns holding the number; and that all WHYB Voice staff can see all client data. "
                "MATERIAL: caller personal data reaches providers unmasked.",
            ),
            # D-798.
            Revision(
                "25",
                False,
                "D-798: sections 9 and 12 say the hosted voice platform keeps its copy of a "
                "call no longer than the client's shorter recording or transcript period, "
                "capped by its plan, that we ask it to delete each call's content when our "
                "period ends and on an erasure, and that a person's contact entry there is "
                "erased only in the client's own workspace. NOT MATERIAL: less is kept, and "
                "no new recipient or use.",
            ),
            Revision(
                "26",
                False,
                "Section 12.3 lists everything the subject access export carries: the "
                "do-not-call entry, calling lists, promised call-backs, hand-off notes and "
                "caller memories. NOT MATERIAL: the person is told more of what is already "
                "held.",
            ),
            Revision(
                "27",
                False,
                "D-971: section 9's caller-memory row says an assistant does not announce on "
                "the call that it keeps a note, and that the business's own privacy notice "
                "says so. NOT MATERIAL: nothing new is kept, used or shared.",
            ),
            Revision(
                "28",
                False,
                "Section 12.3 adds what the subject access export now also carries: the "
                "details each call captured, the objections raised on it, and the automated "
                "follow-ups the number is in. NOT MATERIAL: the person is told more of what "
                "is already held.",
            ),
            # D-1124, D-1125.
            Revision(
                "29",
                True,
                "Calls run on our own call program: sections 6, 8, 9, 10 and 12 say the speech "
                "company hears every caller live and speaks the cheaper voice, our model "
                "answers on our account, a backup voice platform runs calls only while switched "
                "to, and the former platform may hold past calls until it deletes them. "
                "MATERIAL: an existing sub-processor receives the caller's live voice, and the "
                "carrier is new.",
            ),
            Revision(
                "30",
                True,
                "D-1127: the product and the supplier are named WHYB Voice, and every contact "
                "address is the one mailbox on the new domain. MATERIAL: who the client "
                "contracts with, and how to reach them, are named differently.",
            ),
            Revision(
                "31",
                False,
                'Section 8 writes "company" and "voice patterns" in ordinary letters. NOT '
                "MATERIAL: no word changes, only its capitals.",
            ),
            Revision(
                "32",
                False,
                "Words written in capitals for emphasis are in ordinary letters. NOT MATERIAL: no "
                "word changes.",
            ),
            Revision(
                "33",
                False,
                "D-1204: section 12 says that a one-way code of each owner is kept when we close "
                "an account for breaking our rules. NOT MATERIAL: nothing changes for an account "
                "that is open.",
            ),
            Revision(
                "34",
                False,
                "D-1231: section 9, its table and section 12 say that a client's knowledge "
                "content is deleted when their whole account is erased. NOT MATERIAL: less is "
                "kept, and no new recipient or use.",
            ),
            Revision(
                "35",
                False,
                "D-1213: section 4 says what DigiLocker sends us and what we keep when an "
                "owner verifies with it directly, with no company in between. NOT "
                "MATERIAL: less is received than before, and no document.",
            ),
            Revision(
                "36",
                False,
                "D-1213: section 4 names DigiLocker's reference where it still said an "
                "intermediary's. NOT MATERIAL: the same reference is kept.",
            ),
            Revision(
                "37",
                True,
                "D-1173, D-1151: sections 6 to 8 and the erasure list say that the phone carrier "
                "turns callers' words into text and speaks some voices, on terms that let it use "
                "both, anonymised and combined, to improve its services. MATERIAL: an "
                "existing company receives more.",
                notified_on=date(2026, 12, 27),
                summary=_CARRIER_HEARS,
            ),
            Revision(
                "38",
                True,
                "D-1252: section 5 says that the two call notices are one setting of the "
                "account, and the entry on where data is kept that our call program runs in "
                "the cloud service in Mumbai. MATERIAL: where calls are handled is said "
                "differently.",
                notified_on=date(2026, 12, 27),
                summary=_AS_WE_WORK_TODAY,
            ),
            Revision(
                "39",
                True,
                "D-1313: the row about a contact list says "
                "that a photo or a scanned page of a list of people is read by the language model "
                "provider. "
                "MATERIAL: an existing company receives more.",
                notified_on=date(2026, 12, 28),
                summary=_LIST_PHOTOS,
            ),
            Revision(
                "40",
                False,
                "D-1323: we do not let our providers train their AI on personal data. "
                "Section 3.2 says who handles Google information and that it is deleted on "
                "request. "
                "NOT MATERIAL: a client is promised more, and nobody receives anything new.",
            ),
            Revision(
                "41",
                True,
                "D-1333: section 3.2 says that a connected Google Calendar is kept the same as our "
                "bookings, and what we read and change in it. MATERIAL: we read more of a "
                "client's calendar than when they are free.",
                notified_on=date(2026, 12, 29),
                summary=_CALENDAR_BOTH_WAYS,
            ),
            Revision(
                "42",
                True,
                "D-1363: the in-app assistant is on from the start and the account owner can turn "
                "it off: sections 3.2, 4.2, 6, 8 and 10 no longer say that it waits for the "
                "owner's tick. MATERIAL: what a client is told of when their account is read.",
                notified_on=date(2026, 12, 30),
                summary=_ASSISTANT_ON,
                instructs_assistant=True,
            ),
            Revision(
                "43",
                True,
                "D-1364: section 8 says that the email-delivery provider receives, in a lead alert "
                "or a daily summary, the lead's name, phone number and the call summary. MATERIAL: "
                "an existing company receives more.",
                notified_on=date(2026, 12, 30),
                summary=_NUMBER_IN_EMAILS,
            ),
            Revision(
                "44",
                True,
                "D-1380: section 7 says that a client can have its own people told on WhatsApp, "
                "from our number, who is being put through to them. MATERIAL: an existing "
                "company receives more.",
                notified_on=date(2026, 12, 31),
                summary=_CALLER_TOLD_TO_TEAM,
            ),
            Revision(
                "45",
                True,
                "D-1378: sections 4.3 and 10 say that our staff can make changes when they view "
                "a client's screens; section 12.3 names bookings and team notes in a person's "
                "copy; section 12.4 says that an erasure searches the assistant's notes by "
                "number; section 13 no longer says that a date is at the top. MATERIAL: what the "
                "client is assured of about our staff is narrower.",
                notified_on=date(2026, 12, 31),
                summary=_WHAT_IS_TRUE_TODAY,
            ),
            Revision(
                "46",
                False,
                "D-1381: section 3.2 also says Google's Limited Use sentence in Google's words. "
                "NOT MATERIAL: the promise beside it already said the same.",
            ),
            Revision(
                "47",
                True,
                "D-1383: section 12.3 names bookings and team notes in what an erasure reaches; "
                "section 12.4 says that a complaint still being answered keeps the person's "
                "number, and which limit is not on a caller's certificate. MATERIAL: an erasure "
                "is said to leave one more thing for a time.",
                notified_on=date(2026, 12, 31),
                summary=_STAFF_AND_ERASURE,
            ),
            Revision(
                "48",
                False,
                "D-1410: section 8 says that one provider runs the in-app assistant's model, with "
                "the post-call extraction company as its standby, and describes no backup voice "
                "platform. NOT MATERIAL: fewer companies receive the same data for the same use.",
            ),
        ),
        effective_date="2027-01-01",
    ),
    LegalDocumentSpec(
        slug="terms",
        title="Terms of Service",
        blocking=True,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                True,
                "Speech-leg residency and the model-training promise corrected against "
                "the speech vendor's published terms and privacy policy: an Indian "
                "VENDOR is not India-only PROCESSING, and its terms permit training on "
                "inputs and outputs absent a signed order form.",
            ),
            Revision(
                "3",
                True,
                "The in-app assistant became an agent that reads a client's own records "
                "and proposes changes, and gained a store of what it was asked and what "
                "it learned. A new category of stored personal data, a new processing "
                "purpose and a widened description of what the dashboard language leg "
                "receives; the owner's switch for staff knowledge curation stated too.",
            ),
            Revision(
                "4",
                False,
                "Published. The set came out of draft on 2 September 2026: every "
                "placeholder in the bundle was filled, the entity narration and the "
                "internal blocker names came out of the prose, and the pending-review "
                "banner came off. Non-material — nothing anybody agreed to changed "
                "meaning, and the review-state flip re-demands the set on its own.",
            ),
            Revision(
                "5",
                False,
                "The published principal place of business was reduced to the city, "
                "state and country: the street lines were the founder's home address "
                "and no identification duty asks for them. Non-material — the "
                "identification is narrower, and nothing anybody agreed to changed "
                "meaning.",
            ),
            Revision(
                "6",
                True,
                "Clause 6.1 gained the credit-lot promise: each purchase of credit is "
                "priced at the per-minute rates shown for that purchase when it was "
                "made, one rate for each voice quality an agent can speak in, and those "
                "rates hold for that purchase's credit until it is spent, whatever the "
                "rate card does afterwards; credit does not expire and is spent oldest "
                "purchase first. The clause's rate language went plural, because there "
                "are now two. MATERIAL — a new operative fee term changes what somebody "
                "agreed to about what they pay.",
            ),
            Revision(
                "7",
                True,
                "Clause 5 gains two obligations the client did not have before: the "
                "advance written notice to their own telecom access provider that these "
                "calls are dialled automatically, and the per-number confirmation that "
                "their business is the sender before an ordinary ten-digit line may "
                "dial. Clause 4 widens to say a withdrawn notice stops outbound as a "
                "lapsed registration does. MATERIAL — a client who accepted revision 6 "
                "agreed to a document that never named the thing now refusing every "
                "outbound call they make.",
            ),
            Revision(
                "8",
                False,
                "Clause 4's staff paragraph now says that what staff add to the agents' "
                "knowledge goes to the agents once it has been read, without review by the "
                "owner or by WHYB Voice (D-658). Non-material — the terms never promised a "
                "review, staff curation is still off until the owner turns it on, and "
                "nothing anybody agreed to changes meaning.",
            ),
            Revision(
                "9",
                False,
                "The definition of Engine, the dependency sentence and the erasure "
                "sentence stop describing a third-party voice platform (Bolna, deleted by "
                "D-639): the engine is our own call program on a third-party hosting "
                "platform, and the copies an erasure certificate names include the "
                "telephone carrier's. NON-MATERIAL, the founder's call (2 Oct 2026): "
                "factual vendor wording only, and no right or obligation changes.",
            ),
            # D-679.
            # D-679, D-681.
            Revision(
                "10",
                True,
                "Call time is billed in 30-second steps, each part-step rounded up, and an "
                "unanswered call is not charged (section 6.1, D-681): MATERIAL, because it "
                "changes how calls are charged. Also, the definition of Engine and the "
                "dependency clause say suppliers are listed by category on the sub-processor "
                "list with a named list on request (D-679).",
            ),
            # D-687.
            Revision(
                "11",
                False,
                '"Engine" and clause 9\'s dependency sentence name the hosted voice platform '
                "that runs calls since 7 Oct 2026 as well as our own call program. "
                "NON-MATERIAL: a definition and a description; no right or obligation moves.",
            ),
            # D-692.
            Revision(
                "12",
                True,
                "D-692: outbound calling rests on verification and the no-cold-calls "
                "pledge, not DLT registrations; WHYB Voice is no longer described as the "
                "client's telemarketer; numbers rented through WHYB Voice are described, and "
                "released on closure. MATERIAL: the client's outbound obligations change.",
            ),
            # D-699.
            Revision(
                "13",
                True,
                "D-699: clause 11 says unused credit is forfeited when the account closes; "
                "clause 6.3 adds auto-recharge (one approval, a monthly limit, notice before "
                "each charge) and what a payment dispute pauses. MATERIAL: a client loses "
                "money they might have expected back.",
            ),
            # D-707.
            Revision(
                "14",
                True,
                "D-707: clause 6.1 puts every account on one pricing model, prepaid credit at "
                "the published card with no setup fee, and adds an optional monthly platform "
                "fee paid separately whose non-payment pauses outbound calling after seven "
                "days; invoices under earlier arrangements are honoured as issued. Clause 11 "
                "drops the managed engagement. MATERIAL: what a client pays changes.",
            ),
            # D-762.
            Revision(
                "15",
                False,
                "D-762: clause 5 no longer asks the client to give its telecom access "
                "provider advance written notice of automated dialling, and clause 4 no "
                "longer stops outbound calling on a withdrawn notice; clause 5 points to the "
                "disclosure of how automated calls are placed, accepted with the pledge. "
                "NOT MATERIAL: the client is asked for less, and the disclosure is accepted "
                "through pledge version 2.",
            ),
            # D-763.
            Revision(
                "16",
                False,
                "D-763: the 'Engine' definition names only the hosted voice platform, and "
                "the erasure exceptions name that platform's copies instead of a telephone "
                "carrier's. NOT MATERIAL: our own call program, which the definition also "
                "named, is removed.",
            ),
            # D-781.
            Revision(
                "17",
                True,
                "D-781: clause 5 makes the client responsible for files its people attach to "
                "the in-app assistant (the right to share them, notice and consent), and says "
                "they are not reviewed or scanned and are sent as they are; clause 14.2 adds "
                "them to the client's indemnity. MATERIAL: a new obligation and a wider "
                "indemnity.",
            ),
            # D-788.
            Revision(
                "18",
                True,
                "D-788: clauses 4 and 5 make the owner's tick the client's instruction to send "
                "assistant content unmasked, list what the client is responsible for and what "
                "WHYB Voice is not, beside our own duties; clause 7 discloses that all WHYB Voice "
                "staff can see all client data; clause 14.2 widens the indemnity. MATERIAL: new "
                "obligations and a wider indemnity.",
            ),
            # D-897: D-840 switched on by the founder, 27 Oct 2026.
            Revision(
                "19",
                True,
                "D-840: clause 6.1 says credit bought from 27 October 2026 lasts 12 months from "
                "the day it is added unless a different term is agreed in writing, unused "
                "credit then lapses and is not refunded, and the date is shown at purchase and "
                "on the Billing page; credit bought before keeps its terms and does not expire; "
                "free credit does not lapse; a correction of a lapsed purchase adds new credit "
                "or counts the lapsed credit first. MATERIAL: credit a client buys can be lost.",
            ),
            # D-1125.
            Revision(
                "20",
                False,
                "'Engine', the rented-number sentence, clause 9 and the exit clause name our own "
                "call program, a backup voice platform and a telephone carrier. NOT MATERIAL: a "
                "definition and a description; no right or obligation moves.",
            ),
            Revision(
                "21",
                True,
                "D-1127: the product and the supplier are named WHYB Voice, and every contact "
                "address is the one mailbox on the new domain. MATERIAL: who the client "
                "contracts with, and how to reach them, are named differently.",
            ),
            Revision(
                "22",
                False,
                "D-1131: clause 6.2 names the monthly document an invoice, not a bill of "
                "supply (CGST Rule 49 is for registered suppliers), and drops the address and "
                "tax-estimate lines the document never printed. NOT MATERIAL: no right, price "
                "or obligation moves.",
            ),
            Revision(
                "23",
                False,
                "D-1182, D-1183: clause 6.1 says the rate is the same whatever amount is bought, "
                "unless a lower one was agreed, in place of 'larger packs carry bonus credit'. NOT "
                "MATERIAL: no pack has carried a bonus since D-547 (7 September 2026), and an "
                "agreed rate is only ever lower.",
            ),
            Revision(
                "24",
                False,
                "Words written in capitals for emphasis are in ordinary letters. NOT MATERIAL: no "
                "word changes.",
            ),
            Revision(
                "25",
                True,
                "Clause 14.3: for thirty days after the account closes we send the client a copy "
                "of their data when they write to us. It said they could export it themselves, "
                "and nobody can sign in to a closed account.",
                notified_on=date(2026, 12, 26),
                summary=_COPY_ON_REQUEST,
            ),
            Revision(
                "26",
                False,
                "D-1231: clause 14.3 says that knowledge content is deleted with the account, "
                "and names two records of the client's words that stay. NOT MATERIAL: less is "
                "kept than before, and nothing new is.",
            ),
            Revision(
                "27",
                False,
                "D-1236: clause 14.3 says that published follow-up messages are deleted with the "
                "account, and no longer names two records that stayed. NOT MATERIAL: less is kept.",
            ),
            Revision(
                "28",
                False,
                "D-1239: clause 6.1 says credit bought lasts at least 12 months and lapses on the "
                "date shown for it. NOT MATERIAL: the term promised stays the least a client gets.",
            ),
            Revision(
                "29",
                False,
                "D-1323: the summary of the Data Processing Addendum says that our providers do "
                "not train their AI on personal data. NOT MATERIAL: nobody receives anything new.",
            ),
            Revision(
                "30",
                False,
                "D-1348: the content a client puts in names a website it asks us to read. NOT "
                "MATERIAL: the client already warranted its rights to what it puts in.",
            ),
            Revision(
                "31",
                True,
                "D-1363: clause 5 says the in-app assistant is on from the start, by the client's "
                "instruction in these terms, and that the account owner can turn it off; clauses 4 "
                "and 14.2 follow. D-1379: clause 5 names the confirmation that a list was not "
                "bought. MATERIAL: accepting is now the instruction the owner's tick was.",
                notified_on=date(2026, 12, 30),
                summary=_ASSISTANT_ON,
                instructs_assistant=True,
            ),
            Revision(
                "32",
                True,
                "D-1378: clause 6.1 says how a call that plays a recorded message is charged. "
                "MATERIAL: it changes how those calls are said to be charged.",
                notified_on=date(2026, 12, 31),
                summary=_MESSAGE_CALL_PRICE,
            ),
            Revision(
                "33",
                True,
                "D-1383: clause 4 says that our staff can let a client's staff add knowledge, "
                "recorded under their own name. MATERIAL: the clause said that nobody at WHYB "
                "Voice could.",
                notified_on=date(2026, 12, 31),
                summary=_STAFF_AND_ERASURE,
            ),
            Revision(
                "34",
                True,
                "D-1410: clause 6.1 says that the AI model is ours to choose and is included, and the "
                "definition of the engine no longer names a backup platform. MATERIAL: the clause "
                "said that a client could choose a model and what that could cost.",
                notified_on=date(2027, 1, 1),
                summary=_FEWER_COMPANIES,
            ),
        ),
        effective_date="2027-01-01",
    ),
    LegalDocumentSpec(
        slug="acceptable-use",
        title="Acceptable Use",
        blocking=True,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                False,
                "Published. The set came out of draft on 2 September 2026: every "
                "placeholder in the bundle was filled, the entity narration and the "
                "internal blocker names came out of the prose, and the pending-review "
                "banner came off. Non-material — nothing anybody agreed to changed "
                "meaning, and the review-state flip re-demands the set on its own.",
            ),
            Revision(
                "3",
                True,
                "Section 2.9 adds a precondition to all outbound dialling the policy "
                "never carried — the sender's own advance notice to their access "
                "provider — and 2.10 adds the thirty-minute limit on a call placed off "
                "a lead delivery. Section 2.2 now refuses a transactional campaign "
                "outright, where it had described transactional as a classification a "
                "client could pick, and conditions dialling from an ordinary ten-digit "
                "number on a per-number sender confirmation. MATERIAL — each is a new "
                "obligation rather than a clarification, and the old 2.2 told clients "
                "to do something the product now refuses.",
            ),
            # D-692.
            Revision(
                "4",
                True,
                "D-692: section 2.1 replaces the three DLT registrations with business "
                "verification and the no-cold-calls pledge, and section 2.2 drops the "
                "number-series and sender-confirmation rules. MATERIAL: what the client "
                "must do before an outbound call changes.",
            ),
            # D-696.
            Revision(
                "5",
                False,
                "D-696: section 2.1's upload route takes the owner's PAN card only, no "
                "longer an Aadhaar copy. NOT MATERIAL: the client is asked for less and no "
                "obligation moves.",
            ),
            # D-762.
            Revision(
                "6",
                False,
                "D-762: section 2.9 no longer requires the client's advance notice to its "
                "access provider; it discloses how automated calls are placed, what WHYB Voice "
                "keeps for each call and that it may share it with a telecom provider or "
                "regulator that asks, in the words the owner accepts with pledge version 2. "
                "NOT MATERIAL: the client is asked for less, and the disclosure is accepted "
                "through the pledge.",
            ),
            # D-783.
            Revision(
                "7",
                False,
                "D-783: section 2.8 no longer says a person reviews the first campaign of a "
                "self-serve or trial account before it runs; that review was removed. NOT "
                "MATERIAL: it described a step on WHYB Voice's side, and the client is asked "
                "for nothing new.",
            ),
            Revision(
                "8",
                True,
                "D-1127: the product and the supplier are named WHYB Voice, and every contact "
                "address is the one mailbox on the new domain. MATERIAL: who the client "
                "contracts with, and how to reach them, are named differently.",
            ),
            Revision(
                "9",
                False,
                "Words written in capitals for emphasis are in ordinary letters. NOT MATERIAL: no "
                "word changes.",
            ),
            Revision(
                "10",
                True,
                "D-1252: section 2.6 says that TRAI's rules of September 2026 require "
                "automated calls to be declared to the phone company; it called them a "
                "draft. MATERIAL: a duty of the client is named.",
                notified_on=date(2026, 12, 27),
                summary=_AS_WE_WORK_TODAY,
            ),
            Revision(
                "11",
                True,
                "D-1379: section 2.5 asks for one confirmation before a campaign starts, that its "
                "list is the client's customers, people who contacted them or agreed to be called "
                "and was not bought, in place of a source and a date for each list; section 2.7 "
                "follows. MATERIAL: what whoever starts a campaign says, and that we keep it.",
                notified_on=date(2026, 12, 30),
                summary=_LIST_CONFIRMED,
            ),
        ),
        effective_date="2026-12-30",
    ),
    LegalDocumentSpec(
        slug="dpa",
        title="Data Processing Addendum",
        blocking=True,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                True,
                "Speech-leg residency and the model-training promise corrected against "
                "the speech vendor's published terms and privacy policy: an Indian "
                "VENDOR is not India-only PROCESSING, and its terms permit training on "
                "inputs and outputs absent a signed order form.",
            ),
            Revision(
                "3",
                True,
                "The in-app assistant became an agent that reads a client's own records "
                "and proposes changes, and gained a store of what it was asked and what "
                "it learned. A new category of stored personal data, a new processing "
                "purpose and a widened description of what the dashboard language leg "
                "receives; the owner's switch for staff knowledge curation stated too.",
            ),
            Revision(
                "4",
                False,
                "Published. The set came out of draft on 2 September 2026: every "
                "placeholder in the bundle was filled, the entity narration and the "
                "internal blocker names came out of the prose, and the pending-review "
                "banner came off. Non-material — nothing anybody agreed to changed "
                "meaning, and the review-state flip re-demands the set on its own.",
            ),
            Revision(
                "5",
                False,
                "The published principal place of business was reduced to the city, "
                "state and country: the street lines were the founder's home address "
                "and no identification duty asks for them. Non-material — the "
                "identification is narrower, and nothing anybody agreed to changed "
                "meaning.",
            ),
            Revision(
                "6",
                True,
                "Clause 2 gained the second vendor whose published terms permit training "
                "on what it receives; clause 5 narrowed its own warranty for the one "
                "register row whose data-processing agreement nobody has established can "
                "be entered without an enterprise contract; clause 9 stopped saying "
                "voice synthesis runs wholly on the Indian provider and records that "
                "where the second vendor processes has not been established. MATERIAL — "
                "a narrowed warranty and a new recipient both change what somebody "
                "agreed to.",
            ),
            Revision(
                "7",
                True,
                "Clause 2's voice-synthesis bullet no longer names the company that hears "
                "the call: it was removed from the synthesis leg, and the cheaper voice "
                "quality passed to a third company of whose published position we have "
                "read nothing — every one of its own sites refuses a connection from the "
                "environment this software is built in. Clause 5 gains a SECOND exception "
                "to its warranty for that company, on the stronger ground that we cannot "
                "say whether it offers a data-processing agreement at all. Clause 9 stops "
                "saying voice synthesis runs on the Indian provider for the first voice "
                "quality and WITHDRAWS the sentence that keeping your agents on that "
                "quality kept your callers' data away from an unplaceable vendor — there "
                "is no longer a quality that does. MATERIAL — a narrowed warranty and a "
                "withdrawn assurance both change what somebody agreed to.",
            ),
            Revision(
                "8",
                False,
                "Three sentences said we had read nothing at all of the company that "
                "speaks the cheaper voice quality. It does publish a price list and it "
                "has now been read, so the claim narrows to what is true: a not-finding "
                "had been written down as a fact about the vendor and had reached a "
                "client-facing document. NON-MATERIAL — the operative words are "
                "verbatim. We still represent nothing about whether it offers a "
                "data-processing agreement, still name no country, and its training and "
                "retention position is still not stated.",
            ),
            Revision(
                "9",
                False,
                "Bolna-era voice-platform wording replaced (D-639 deleted Bolna): clause "
                "9 says the call runs as a program of ours on a hosting platform in a "
                "region whose country is not established, with its audio through a "
                "telephone carrier that states no processing location; the erasure "
                "paragraph names the carrier's copies; Annex B.4 describes the carrier's "
                "callbacks rather than a voice platform's webhooks. NON-MATERIAL, the "
                "founder's call (2 Oct 2026): factual vendor wording, and no right or "
                "obligation changes.",
            ),
            # The founder's call (3 Oct 2026), D-668.
            Revision(
                "10",
                False,
                "Call recording wording (D-668): an erasure deletes the carrier's "
                "recordings through its published deletion and its call records remain a "
                "written request; clause 8 states call recordings are kept for 90 days. "
                "NON-MATERIAL, the founder's call (3 Oct 2026): no right or obligation "
                "changes.",
            ),
            # D-679.
            Revision(
                "11",
                True,
                "Clause 5 and Annex C authorise sub-processors by the categories on the "
                "sub-processor page plus a named list available on request, and a new company "
                "in an existing category is notified like a new category (D-679). Clause 9 "
                "says each category's location rather than each named vendor's, and corrects "
                "a stale sentence that still said one voice quality is synthesised by the "
                "speech provider (untrue since 18 Sep 2026). MATERIAL: the authorisation "
                "clause changes.",
            ),
            # D-687.
            Revision(
                "12",
                True,
                "Clause 5's warranty that every sub-processor is engaged under a written "
                "contract gains an exception for the hosted voice platform that now runs "
                "every call, whose data-processing agreement is offered and not recorded as "
                "signed; clause 2 relays its training statement as its own; clause 9 "
                "describes it as the live call path. MATERIAL: a narrowed warranty.",
            ),
            # D-727, D-715, D-722.
            Revision(
                "13",
                True,
                "Clauses 2, 5 and 9 say the dearer voice quality's company has received the "
                "words of agents on that quality since 11 October 2026, where revision 12 "
                "said nothing had been sent to it; clause 5 still does not represent a "
                "data-processing agreement with it. Annex A says 'preferred time' instead of "
                "'appointment preference'. MATERIAL: a sub-processor without a recorded "
                "agreement now processes the Client's personal data.",
            ),
            # D-763.
            Revision(
                "14",
                False,
                "D-763: clauses 2, 5, 6 and 9 drop our own call program, its telephone "
                "carrier, its hosting platform and the second voice-synthesis company, none "
                "of which the live deployment used, and the callback bullet describes the "
                "hosted voice platform's signed callbacks. NOT MATERIAL: fewer "
                "sub-processors, and no warranty narrows.",
            ),
            # D-781.
            Revision(
                "15",
                True,
                "D-781: clause 2 and Annex A say files a client's user attaches to the "
                "in-app assistant are the client's instruction, sent whole and unredacted to "
                "its language-model provider, not reviewed or scanned, the client responsible "
                "as Data Fiduciary, our security and deletion duties unchanged. MATERIAL: the "
                "description of the processing and the client's duties change.",
            ),
            # D-788.
            Revision(
                "16",
                True,
                "D-788: clause 1 lists the client's responsibilities, what WHYB Voice is not "
                "responsible for and our own duties; clause 2 makes the owner's tick the "
                "instruction to send assistant content unmasked, its standby only masked text; "
                "clause 3 replaces need-to-know with all WHYB Voice staff seeing all client data; "
                "clause 8 and Annexes A and B follow. MATERIAL: the description of the processing "
                "and the client's duties.",
            ),
            # D-798.
            Revision(
                "17",
                False,
                "D-798: the erasure callout says we ask the hosted voice platform to delete "
                "each call's content, erase the person's contact entry only in the client's own "
                "workspace there, and record the platform's copy as deleted once it confirms. "
                "NOT MATERIAL: the processor deletes more, and nothing the client agreed to "
                "moves.",
            ),
            # D-927.
            Revision(
                "18",
                False,
                "D-927: Annex B.5 says backups are continuous WAL archiving plus a nightly "
                "encrypted base backup held with the object-storage provider, where it said an "
                "encrypted offsite dump. NOT MATERIAL, the founder's call (29 Oct 2026): the "
                "offsite dump never ran, and B.5 already said backup and recovery are designed "
                "rather than proven.",
            ),
            # D-1124, D-1125.
            Revision(
                "19",
                True,
                "Clauses 2, 5, 7, 8 and Annex B describe our own call program, the speech "
                "company hearing callers and speaking the cheaper voice, a backup voice "
                "platform and the former one; clause 5's exceptions name the carrier, the cloud "
                "service, the backup platform and the speech company. MATERIAL: sub-processors "
                "receive the caller's live voice without a data-processing agreement.",
            ),
            Revision(
                "20",
                True,
                "D-1127: the product and the supplier are named WHYB Voice, and every contact "
                "address is the one mailbox on the new domain. MATERIAL: who the client "
                "contracts with, and how to reach them, are named differently.",
            ),
            Revision(
                "21",
                False,
                "Words written in capitals for emphasis are in ordinary letters. NOT MATERIAL: no "
                "word changes.",
            ),
            Revision(
                "22",
                True,
                "Clause 8: for thirty days after the account closes we send the client a copy "
                "of their data when they write to us. It said they could export it themselves, "
                "and nobody can sign in to a closed account.",
                notified_on=date(2026, 12, 26),
                summary=_COPY_ON_REQUEST,
            ),
            Revision(
                "23",
                False,
                "D-1231: clauses 6 and 8 say that knowledge content is deleted when the whole "
                "account is erased. NOT MATERIAL: less is kept, and no new recipient or use.",
            ),
            Revision(
                "24",
                True,
                "D-1173, D-1151: clauses 2, 5, 6 and the transfers clause say that the phone "
                "carrier hears callers and speaks some voices, on what terms, and that no "
                "data-processing agreement with it is in place. MATERIAL: an existing company "
                "receives more.",
                notified_on=date(2026, 12, 27),
                summary=_CARRIER_HEARS,
            ),
            Revision(
                "25",
                True,
                "D-1252: clause 5 says that each company works under its own published "
                "terms and that none has signed a data-processing agreement, and that our "
                "call program runs on the cloud service; Annex B.5 no longer names a second "
                "review and a separate staging system, which do not exist. MATERIAL: what "
                "the client is assured of is narrower.",
                notified_on=date(2026, 12, 27),
                summary=_AS_WE_WORK_TODAY,
            ),
            Revision(
                "26",
                False,
                "D-1323: we do not let our providers train their AI on personal data, and no "
                "date is printed. NOT MATERIAL: a client is promised more, and nobody receives "
                "anything new.",
            ),
            Revision(
                "27",
                True,
                "D-1348, D-1349: the nature of the processing says that the client's own words, "
                "files and websites are read by the language model provider. MATERIAL: an "
                "existing company receives more.",
                notified_on=date(2026, 12, 30),
                summary=_WHAT_IS_ADDED,
            ),
            Revision(
                "28",
                True,
                "D-1363: clause 2 makes accepting the instruction to let the in-app assistant read "
                "the account, on from the start until the account owner turns it off; clause 1 and "
                "Annexes A and B follow. MATERIAL: the documented instruction changes.",
                notified_on=date(2026, 12, 30),
                summary=_ASSISTANT_ON,
                instructs_assistant=True,
            ),
            Revision(
                "29",
                True,
                "D-1378: clause 3 and Annex B say that our staff can make changes when they view "
                "the client's screens; Annex A names bookings and calendar entries, and what is "
                "not masked before the language model provider reads it. MATERIAL: what the "
                "client is assured of is narrower, and an existing company receives more.",
                notified_on=date(2026, 12, 31),
                summary=_WHAT_IS_TRUE_TODAY,
            ),
            Revision(
                "30",
                True,
                "D-1383: Annex A says that an agent's instructions are not masked either; Annex B "
                "says that our staff can let the client's staff add knowledge; clause 6 says that "
                "a complaint still being answered keeps the person's number. MATERIAL: what the "
                "client is assured of is narrower.",
                notified_on=date(2026, 12, 31),
                summary=_STAFF_AND_ERASURE,
            ),
            Revision(
                "31",
                True,
                "D-1410: clause 2 no longer lists the choice of a model among the client's "
                "instructions; the warranty about the language model is about one provider our code "
                "declares; nothing is said of a backup voice platform. MATERIAL: what is warranted "
                "is worded differently.",
                notified_on=date(2027, 1, 1),
                summary=_FEWER_COMPANIES,
            ),
        ),
        effective_date="2027-01-01",
    ),
    LegalDocumentSpec(
        slug="subprocessors",
        title="Sub-processors",
        blocking=False,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                True,
                "Speech-leg residency and the model-training promise corrected against "
                "the speech vendor's published terms and privacy policy: an Indian "
                "VENDOR is not India-only PROCESSING, and its terms permit training on "
                "inputs and outputs absent a signed order form.",
            ),
            Revision(
                "3",
                True,
                "The in-app assistant became an agent that reads a client's own records "
                "and proposes changes, and gained a store of what it was asked and what "
                "it learned. A new category of stored personal data, a new processing "
                "purpose and a widened description of what the dashboard language leg "
                "receives; the owner's switch for staff knowledge curation stated too.",
            ),
            Revision(
                "4",
                True,
                "Cartesia was added as the voice-synthesis sub-processor for the second "
                "voice quality, in its own row beside its existing contingency one, with "
                "a section recording what its published terms allow and the three things "
                "about it nobody has established — where it processes, its retention on "
                "a non-enterprise plan, and whether its data-processing agreement can be "
                "signed without an enterprise contract. MATERIAL — a new sub-processor "
                "is the event the DPA's notification clause exists for, and a client may "
                "object to it.",
            ),
            Revision(
                "5",
                True,
                "The platform the call itself now runs on was added: the conversation "
                "moved into a container of ours on a third party's compute, which puts a "
                "new company on the path the caller's AUDIO travels, and no row named "
                "it. Its row and section 3.7 record what nobody has established about it "
                "— the operating entity, where its region is, what its terms permit, "
                "its retention, whether a data-processing agreement can be entered, and "
                "its own sub-processors — rather than filling any of it in, because "
                "its documentation cannot be read from the environment this is built in. "
                "The carrier row is widened in the same revision: under the same design "
                "the carrier now carries the call audio and not only the numbers and the "
                "call records. MATERIAL — a new sub-processor on the call path is "
                "the event the DPA's notification clause exists for, and it is the most "
                "sensitive category in the product.",
            ),
            Revision(
                "6",
                True,
                "Three recipients that were in the product and on no page, found by "
                "auditing the register FROM THE CODE rather than by re-reading its rows. "
                "The knowledge store and search service an operator can select from the "
                "ops console at runtime, which then holds every passage of the knowledge "
                "a client publishes; a third voice-synthesis vendor, chosen per agent, "
                "receiving the words the agent speaks; and an unnamed row for a tracing "
                "collector, whose address is a setting that could point at a monitoring "
                "vendor. All three are switched off, which is not the same as "
                "undisclosed: a register that omits a recipient one setting away from "
                "being live is the failure the notification clause exists for. MATERIAL "
                "— new sub-processors are what a client may object to.",
            ),
            Revision(
                "7",
                True,
                "No row is added and none is removed; what moved is which vendor does "
                "what. The speech vendor's entry loses voice synthesis — it still hears "
                "every call and still reads the transcript first, and nothing in its "
                "location, what it receives, or the section on what its terms permit "
                "narrowed by a word. The third voice-synthesis vendor, disclosed one "
                "revision ago as a quality nobody could choose, becomes the vendor of the "
                "cheaper of the two qualities. The section written for one synthesis "
                "vendor now covers both, and its closing assurance — that a client could "
                "keep every agent on the other voice quality and that vendor would then "
                "receive nothing of theirs — is WITHDRAWN, because both qualities are now "
                "spoken by companies whose published position nobody here has read. "
                "MATERIAL — re-assigning the most sensitive leg in the product from a "
                "vendor whose terms are set out on this page to one whose pages cannot be "
                "opened at all tells a client something new about who processes what.",
            ),
            Revision(
                "8",
                False,
                "The register row and section 3.6 said that company publishes no price. "
                "It does; the page had not been found, and the not-finding was written "
                "down as a fact about the vendor. The correction is stated in the cell "
                "itself, as this register states its other corrections, because a client "
                "may have read revision 7, and the true reason the quality still cannot "
                "be sold is restated: a list price is not an invoice. NON-MATERIAL — no "
                "row is added or removed, nothing about who receives what changes, and "
                "no assurance is withdrawn.",
            ),
            Revision(
                "9",
                False,
                "The carrier row names Vobiz as the carrier in use, on WHYB Voice's own "
                "account, with Plivo as a switchable fallback; Exotel, a candidate with "
                "no adapter, is dropped, as are the sentences saying no carrier was "
                "chosen. Vobiz's processing location is stated as not stated by the "
                "vendor, and its console's 30-day recording window is recorded. The Bolna "
                "row is removed (D-639 deleted it from the product; no client data is in "
                "production) and section 3.1 now describes the owned runtime. "
                "NON-MATERIAL, the founder's call (2 Oct 2026): no new sub-processor is "
                "added and no assurance is withdrawn.",
            ),
            # The founder's call (3 Oct 2026), D-668.
            Revision(
                "10",
                False,
                "The Vobiz row and section 3.1 say Vobiz records the call and we copy the "
                "recording into our own storage, kept 90 days; Vobiz's copy is deleted one "
                "day after ours is saved. NON-MATERIAL, the founder's call (3 Oct 2026): "
                "no new sub-processor is added and no assurance is withdrawn.",
            ),
            # D-678.
            Revision(
                "11",
                True,
                "The hosted voice platform is added as the one that runs the whole call (speech, "
                "language model, voice, numbers and recording) on a deployment switched to "
                "it, with its published storage location and its own named "
                "sub-processors. MATERIAL: a new sub-processor.",
            ),
            # D-679.
            Revision(
                "12",
                True,
                "The register becomes a table of sub-processor categories with no vendor "
                "named except the payment gateway and services a client connects itself; a "
                "named list is available on request and is what clause 5 notices are given "
                "against (D-679). Every location, receipt, status, training, retention and "
                "cross-border fact is kept at category level. MATERIAL: the form of the "
                "authorised list changes.",
            ),
            # D-687.
            Revision(
                "13",
                False,
                "The Status column follows the live deployment: the hosted voice platform is "
                "Core, and the carrier on our own account, live speech recognition and the "
                "in-call language models are configured, not enabled. The platform's written "
                "DPA and training statements are reported as its statements, it holds our "
                "admin-cloned voices, and the dearer voice reaches its company through the "
                "platform on our account. NON-MATERIAL: no company is added.",
            ),
            # D-692.
            Revision(
                "14",
                True,
                "D-692: adds the identity-verification category (DigiLocker), configured, "
                "not enabled until its credentials are set. MATERIAL: a new sub-processor.",
            ),
            Revision(
                "15",
                True,
                "The identity-verification row now says we receive the whole record the owner "
                "chose (which can include date of birth, gender, address and contact details, "
                "a photo link and the full PAN), read it in memory and keep only the name, a "
                "masked number and the reference. MATERIAL: we receive more than revision 14 "
                "said.",
            ),
            # D-694 G-1, D-698.
            Revision(
                "16",
                True,
                "D-694/D-698: the language-model row says the in-app assistant runs first on "
                "the provider that names no region (while its no-training plan is recorded) "
                "with the default provider as its fallback, and section 3.5 says the "
                "assistant can make changes. MATERIAL: a new place where assistant traffic "
                "is processed.",
            ),
            # D-699.
            Revision(
                "17",
                True,
                "D-699: the payments row says Razorpay also takes automatic top-ups on an "
                "approval the client gives, refunds and chargebacks, and receives the "
                "approving member's name, email and mobile for automatic top-ups. MATERIAL: "
                "a sub-processor receives personal data for a new purpose.",
            ),
            # D-700.
            Revision(
                "18",
                False,
                "D-700: the integrations row names Zoho, HubSpot and Razorpay beside Google "
                "and Meta as services a client connects to its own account, says they are "
                "the client's processors acting on its instruction and what each receives, "
                "and that only the owner connects them. NOT MATERIAL: no company processes "
                "data for us that did not before; each acts only for a client that "
                "connects it.",
            ),
            # D-703.
            Revision(
                "19",
                False,
                "D-703: Sheets is reached through the Google account the client connects and "
                "only the spreadsheets it picks, instead of a document shared with our "
                "service account. NOT MATERIAL: the client's own processor, acting for it, "
                "with narrower access than before.",
            ),
            # D-727, D-715, D-722.
            Revision(
                "20",
                True,
                "The text-to-speech row is ENABLED for the dearer quality since 11 October "
                "2026 (paid and trial accounts): it receives the agent's spoken words, which "
                "can include personal data a caller gave, where revision 19 said nothing had "
                "been sent; section 3.6 agrees. The row also says that company holds one "
                "voice clone our staff made from a staff member's own voice with written "
                "consent, offered as a voice option (no caller or client data in it). The "
                "integrations row says a calendar booking rather than an appointment. "
                "MATERIAL: caller personal data now reaches a company the previous revision "
                "said received nothing.",
            ),
            # D-763.
            Revision(
                "21",
                False,
                "D-763: removes the speech-to-text category, the carrier on our own account "
                "and its fallback, the container hosting platform, the contingency voice "
                "platform and the second voice-synthesis company; post-call extraction "
                "carries the extraction company's location, and section 3.7 covers only the "
                "hosted voice platform. NOT MATERIAL: none was used on the live deployment, "
                "and nobody who stays receives more.",
            ),
            # D-781.
            Revision(
                "22",
                True,
                "D-781: the object-storage and language-model rows and section 3.5 say files "
                "a client's user attaches to the assistant are stored privately and sent whole "
                "and unredacted, not reviewed or scanned, and deleted within 30 days. "
                "MATERIAL: a sub-processor receives personal data for a new purpose.",
            ),
            # D-788.
            Revision(
                "23",
                True,
                "D-788: the language-model and post-call extraction rows and section 3.5 say the "
                "assistant sends phone numbers, contact details and full transcripts unmasked once "
                "the owner turns it on, its standby only masked text, and that the first "
                "provider's paid terms do not use the content to improve its products. MATERIAL: "
                "providers receive more personal data.",
            ),
            # D-798.
            Revision(
                "24",
                False,
                "D-798: the voice-platform row and section 3.7 say we set its call retention "
                "to the client's shorter recording or transcript period, capped by its plan, and "
                "ask it to delete each call's content when our period ends and on an erasure. "
                "NOT MATERIAL: the platform keeps less, and no new recipient or use.",
            ),
            Revision(
                "25",
                False,
                "The email row names lead alerts and account notices rather than a hot-lead "
                "notification, which named a stage many businesses do not have. NOT MATERIAL: "
                "the same recipient receives the same data for the same purpose.",
            ),
            # D-1124, D-1125.
            Revision(
                "26",
                True,
                "Our own call program runs every call: the telephony, voice-platform, "
                "text-to-speech, post-call extraction, language-model, hosting and knowledge rows "
                "and sections 3.1, 3.3, 3.4, 3.6 and 3.7 say who receives what; the backup "
                "platform is configured, not enabled; the former platform is a Former row until "
                "its deletion is recorded. MATERIAL: new sub-processors and more data to an "
                "existing one.",
            ),
            Revision(
                "27",
                False,
                "D-1127: the product and the supplier are named WHYB Voice, with the one "
                "mailbox on the new domain. NOT MATERIAL: no company receives data it did not "
                "receive before.",
            ),
            Revision(
                "28",
                False,
                "Words written in capitals for emphasis are in ordinary letters. NOT MATERIAL: no "
                "word changes.",
            ),
            Revision(
                "29",
                False,
                "D-1213: the identity row says that DigiLocker's answer comes from the "
                "Government of India, which is not our sub-processor. NOT MATERIAL: no "
                "company receives data it did not receive before.",
            ),
            Revision(
                "30",
                True,
                "D-1173, D-1151: the telephony, voice-platform, post-call extraction and "
                "text-to-speech rows and sections 3.1, 3.4, 3.6 and 3.7 say that the phone carrier "
                "hears callers and speaks some voices, and what its terms permit. MATERIAL: an "
                "existing sub-processor receives more.",
                notified_on=date(2026, 12, 27),
                summary=_CARRIER_HEARS,
            ),
            Revision(
                "31",
                True,
                "D-1252: the voice-platform row and section 3.7 say that the cloud service "
                "runs our call program now, and stands in once we run it on our own server. "
                "MATERIAL: a company named as not in use receives every call.",
                notified_on=date(2026, 12, 27),
                summary=_AS_WE_WORK_TODAY,
            ),
            Revision(
                "32",
                True,
                "D-1313: the language-models and integrations rows say "
                "that a photo or a scanned page of a list of people is read by the language model "
                "provider, and that a list is read from a Google Sheet. "
                "MATERIAL: an existing company receives more.",
                notified_on=date(2026, 12, 28),
                summary=_LIST_PHOTOS,
            ),
            Revision(
                "33",
                False,
                "D-1323: we do not let our providers train their AI on personal data, and no "
                "date is printed. NOT MATERIAL: a client is promised more, and nobody receives "
                "anything new.",
            ),
            Revision(
                "34",
                False,
                "D-1333: what is read from and written to a connected Google Calendar is named "
                "as revision 41 of the privacy notice names it. NOT MATERIAL: owners were told of "
                "it by that notice, and nobody receives anything new.",
            ),
            Revision(
                "35",
                True,
                "D-1348, D-1349: the language-models row says that the client's own words, files "
                "and websites are read, and what is masked first. MATERIAL: an existing company "
                "receives more.",
                notified_on=date(2026, 12, 30),
                summary=_WHAT_IS_ADDED,
            ),
            Revision(
                "36",
                True,
                "D-1363: the language-models row and section 3.5 say that the in-app assistant is "
                "on from the start and the account owner can turn it off. MATERIAL: an existing "
                "company receives it without the owner's tick.",
                notified_on=date(2026, 12, 30),
                summary=_ASSISTANT_ON,
            ),
            Revision(
                "37",
                True,
                "D-1364: the email-delivery row says that a lead alert or a daily summary carries "
                "the lead's phone number, whole. MATERIAL: an existing company receives more.",
                notified_on=date(2026, 12, 30),
                summary=_NUMBER_IN_EMAILS,
            ),
            Revision(
                "38",
                True,
                "D-1380: the messaging row says that our own number tells a client's people who is "
                "being put through to them. MATERIAL: an existing company receives more.",
                notified_on=date(2026, 12, 31),
                summary=_CALLER_TOLD_TO_TEAM,
            ),
            Revision(
                "39",
                True,
                "D-1378: the language-models row says which of a client's own words are not "
                "masked first. MATERIAL: an existing company receives more.",
                notified_on=date(2026, 12, 31),
                summary=_WHAT_IS_TRUE_TODAY,
            ),
            Revision(
                "40",
                False,
                "D-1381: the integrations row no longer says that Google Calendar waits for "
                "Google's approval. NOT MATERIAL: the calendar already works.",
            ),
            Revision(
                "41",
                True,
                "D-1383: the language-models row says that an agent's instructions are not masked "
                "first either. MATERIAL: an existing company receives more.",
                notified_on=date(2026, 12, 31),
                summary=_WHAT_IS_TRUE_TODAY,
            ),
            Revision(
                "42",
                True,
                "D-1410: one language-model provider, one phone carrier, no backup platform and no "
                "separate knowledge store; the search on a client's calls and leads is described; "
                "two companies for live information on calls are listed, not enabled. MATERIAL: new "
                "companies are named for the first time.",
                notified_on=date(2027, 1, 1),
                summary=_FEWER_COMPANIES,
            ),
        ),
        effective_date="2027-01-01",
    ),
    LegalDocumentSpec(
        slug="refunds",
        title="Refunds & Cancellation",
        blocking=False,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                False,
                "Published. The set came out of draft on 2 September 2026: every "
                "placeholder in the bundle was filled, the entity narration and the "
                "internal blocker names came out of the prose, and the pending-review "
                "banner came off. Non-material — nothing anybody agreed to changed "
                "meaning, and the review-state flip re-demands the set on its own.",
            ),
            Revision(
                "3",
                False,
                "The published principal place of business was reduced to the city, "
                "state and country: the street lines were the founder's home address "
                "and no identification duty asks for them. Non-material — the "
                "identification is narrower, and nothing anybody agreed to changed "
                "meaning.",
            ),
            Revision(
                "4",
                True,
                "Section 1 gained the same credit-lot promise the Terms now carry, which "
                "is what makes an unused balance in this policy a determinate amount: a "
                "top-up is spent at the rates it was bought at. MATERIAL — it changes "
                "what the refundable balance in a policy about money means.",
            ),
            # D-699.
            Revision(
                "5",
                True,
                "D-699: unused credit is forfeited when the account closes (and on an "
                "Acceptable Use termination) instead of refunded; a top-up taken in error "
                "is refundable up to its unspent part; section 6 says what a dispute pauses "
                "and holds. MATERIAL: a client loses money they might have expected back.",
            ),
            # D-707.
            Revision(
                "6",
                True,
                "D-707: section 1 describes one way of paying, prepaid credit, and the "
                "optional monthly platform fee; the managed engagement and its cancellation "
                "clause go, and a setup fee is non-refundable only where one was invoiced "
                "before 10 October 2026. MATERIAL: what a client pays changes.",
            ),
            # D-897: D-840 switched on by the founder, 27 Oct 2026.
            Revision(
                "7",
                True,
                "D-840: section 1 says credit bought from 27 October 2026 lapses 12 months after "
                "it is added, and section 4 lists lapsed credit among what is not refunded. "
                "MATERIAL: what an unused balance means changes.",
            ),
            Revision(
                "8",
                False,
                "D-1127: the product and the supplier are named WHYB Voice, with the one "
                "mailbox on the new domain. NOT MATERIAL: no term about money changes.",
            ),
            Revision(
                "9",
                False,
                "D-1131: a refund's corrected document is a corrected invoice, not a bill of "
                "supply. NOT MATERIAL: no term about money changes.",
            ),
            Revision(
                "10",
                False,
                "D-1239: credit bought lasts at least 12 months and lapses on the date shown for "
                "it, as clause 6.1 of the Terms says. NOT MATERIAL: it is the least a client gets.",
            ),
        ),
        effective_date="2026-12-26",
    ),
    LegalDocumentSpec(
        slug="grievance",
        title="Grievance Redressal",
        blocking=False,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                False,
                "Published. The set came out of draft on 2 September 2026: every "
                "placeholder in the bundle was filled, the entity narration and the "
                "internal blocker names came out of the prose, and the pending-review "
                "banner came off. Non-material — nothing anybody agreed to changed "
                "meaning, and the review-state flip re-demands the set on its own.",
            ),
            Revision(
                "3",
                False,
                "The published principal place of business was reduced to the city, "
                "state and country: the street lines were the founder's home address "
                "and no identification duty asks for them. Section 1 also stopped "
                "calling that address the place a legal notice is served — a city "
                "cannot be served on, and the Terms already route service to email. "
                "Non-material — the identification is narrower and the serving claim "
                "was one the Terms contradicted.",
            ),
            Revision(
                "4",
                False,
                "D-1127: the product and the supplier are named WHYB Voice, with the one "
                "mailbox on the new domain. NOT MATERIAL: the same officer answers, at a new "
                "address.",
            ),
            Revision(
                "5",
                False,
                "D-1323: no date is printed. NOT MATERIAL: nobody receives anything new.",
            ),
        ),
        effective_date="2026-12-29",
    ),
    LegalDocumentSpec(
        slug="cookies",
        title="Cookies & Tracking",
        blocking=False,
        revisions=(
            Revision("1", True, "First published draft of the client-facing legal set."),
            Revision(
                "2",
                False,
                "Published. The set came out of draft on 2 September 2026: every "
                "placeholder in the bundle was filled, the entity narration and the "
                "internal blocker names came out of the prose, and the pending-review "
                "banner came off. Non-material — nothing anybody agreed to changed "
                "meaning, and the review-state flip re-demands the set on its own.",
            ),
            Revision(
                "3",
                False,
                "The client session cookie's stated lifetime was corrected (D-539). It "
                "now lasts until the session row's own final expiry rather than until "
                "the browser closes, so it survives a phone putting the tab to sleep; "
                "the operator cookie is unchanged and still ends with the browser. "
                "Non-material — a factual description in a notice nobody accepts, and "
                "the server-side bounds it describes (12h/14d, 30min/8h) did not move.",
            ),
            # D-679.
            Revision(
                "4",
                False,
                "The edge network in front of the site is described by its role rather than "
                "named (D-679). Non-material: what is recorded and why did not change.",
            ),
            Revision(
                "5",
                False,
                "An operator may switch 'Stay signed in' on for their own account (D-766); "
                "their console cookie then lasts until the session's final expiry and the "
                "session takes the client bounds (12h idle, 14d). Non-material: it "
                "describes operator sessions, and nothing a client accepted changed.",
            ),
            Revision(
                "6",
                False,
                "Section 3 lists every item the signed-in dashboards keep in browser "
                "storage (dismissals, opt-ins, caller-notice blanks, steps in progress, "
                "operator support access); the notice had said the session mark was the "
                "only one. Non-material: no tracking was added and nothing accepted changed.",
            ),
            Revision(
                "7",
                False,
                "D-1127: the product and the supplier are named WHYB Voice, with the one "
                "mailbox on the new domain. NOT MATERIAL: the same cookies and stored items, "
                "under new names.",
            ),
            Revision(
                "8",
                False,
                "D-1184: section 3 names what the business set-up form keeps in the browser until "
                "it is finished. NOT MATERIAL: no tracking was added and nothing accepted changes.",
            ),
            Revision(
                "9",
                False,
                "D-1303: a client's sign-in on a phone lasts 3 days between uses. NOT MATERIAL: "
                "the 14-day end is unchanged and nothing accepted changes.",
            ),
        ),
        effective_date="2026-12-28",
    ),
)

#: The four a client must accept. Derived, never a second list to keep in step.
BLOCKING_SLUGS: tuple[str, ...] = tuple(doc.slug for doc in DOCUMENTS if doc.blocking)

#: Every slug this server will accept a row for. A POST naming anything else is refused
#: before it reaches the table, which is what keeps the ledger's `document_slug` a closed
#: vocabulary without a CHECK constraint that a new document would have to migrate past.
ACCEPTABLE_SLUGS: frozenset[str] = frozenset(BLOCKING_SLUGS)


def announced_on(released: date) -> date:
    """The IST day the email about what was released on `released` goes to the owners.

    From the release days alone, so the email, the day an agreement binds and the day the console
    says to accept by are the same for everybody and never disagree. A release on the very day a
    week's email goes waits for the next: that email may have left already."""
    last: date | None = None
    days = {rev.notified_on for spec in DOCUMENTS for rev in spec.revisions if rev.notified_on}
    for day in sorted(days):
        if day > released:
            break
        if last is None or day < WEEKLY_FROM or day - last >= EMAIL_EVERY:
            last = day
        elif day >= last:
            last += EMAIL_EVERY
    return released if last is None else last


def document(slug: str) -> LegalDocumentSpec | None:
    """Resolve a slug. A linear scan over eight entries rather than a dict, for the
    reason `apps/web/src/lib/legal/index.ts::legalDocument` gives: the argument comes off
    a URL or a request body, and a keyed lookup with such a value is the prototype hazard
    `lib/lookup.ts` exists to refuse."""
    return next((doc for doc in DOCUMENTS if doc.slug == slug), None)


def reacceptance_required(spec: LegalDocumentSpec, accepted_version: str | None) -> bool:
    """Must this organisation accept `spec` again before it may operate?

    The whole versioning rule, in one predicate, so the gate, the screen and the tests
    cannot each have their own reading of it:

    * **Never accepted** — yes. There is nothing to compare.
    * **Accepted the current version** — no.
    * **The REVIEW STATE changed** — yes, always. A provisional acceptance of an
      unreviewed draft is not an acceptance of the lawyer-reviewed document that replaced
      it; the client agreed to something whose blanks were visible on the page. This is
      what makes the `PENDING_LEGAL_REVIEW` flip re-demand the whole set without a
      special case anywhere.
    * **A revision this file does not know** — yes. A row naming a revision that is not
      in the history is one we cannot prove was superseded only by cosmetic changes, and
      the safe answer to "we cannot tell" is to ask again. (It is reachable: a revision
      deleted from the history by a later edit, or a database restored across a rollback.)
    * **Otherwise** — yes iff any revision AFTER the accepted one is material. Stepping
      over two cosmetic revisions is still no; one material revision anywhere in the
      chain is yes, even if the newest revision is cosmetic.
    """
    if accepted_version is None:
        return True
    if accepted_version == spec.current_version:
        return False
    accepted_revision, accepted_provisional = _split(accepted_version)
    if accepted_provisional != PENDING_LEGAL_REVIEW:
        return True
    known = [rev.revision for rev in spec.revisions]
    if accepted_revision not in known:
        return True
    index = known.index(accepted_revision)
    return any(rev.material for rev in spec.revisions[index + 1 :])


def awaiting_acceptance(spec: LegalDocumentSpec, accepted_version: str | None) -> list[Revision]:
    """The material revisions published since this account accepted, oldest first; empty when the
    acceptance names a version we cannot place, which `reacceptance_required` asks for anew."""
    if accepted_version is None:
        return []
    accepted = _split(accepted_version)[0]
    known = [rev.revision for rev in spec.revisions]
    if accepted not in known:
        return []
    return [rev for rev in spec.revisions[known.index(accepted) + 1 :] if rev.material]


def binds_now(spec: LegalDocumentSpec, accepted_version: str | None, *, today: date) -> bool:
    """Does an acceptance this account still owes stop it today (D-1230)? An account that agreed
    to the version before goes on under it until the notice of the new one has run out. One that
    never agreed, or whose acceptance we cannot place, has nothing to go on under."""
    if not reacceptance_required(spec, accepted_version):
        return False
    waiting = awaiting_acceptance(spec, accepted_version)
    if not waiting or is_provisional(accepted_version or "") != PENDING_LEGAL_REVIEW:
        return True
    return any(rev.binds_from is None or rev.binds_from <= today for rev in waiting)


def accept_by(spec: LegalDocumentSpec, accepted_version: str | None, *, today: date) -> date | None:
    """The last IST day to accept before it stops anything; None when nothing is owed, or when it
    stops already."""
    if not reacceptance_required(spec, accepted_version) or binds_now(
        spec, accepted_version, today=today
    ):
        return None
    first = min(
        rev.binds_from
        for rev in awaiting_acceptance(spec, accepted_version)
        if rev.binds_from is not None
    )
    return first - timedelta(days=1)


def reached_revision(spec: LegalDocumentSpec, accepted_version: str, revision: str) -> bool:
    """Is `accepted_version` `revision` of `spec` or a later one, by position in the history?

    The review state is ignored: a provisional acceptance was still an acceptance of the
    words that revision carried. A revision the history does not know answers no, for
    `reacceptance_required`'s reason: we cannot tell what was on the screen.
    """
    known = [rev.revision for rev in spec.revisions]
    accepted = _split(accepted_version)[0]
    if accepted not in known or revision not in known:
        return False
    return known.index(accepted) >= known.index(revision)


def told_revision(slug: str, revision: str) -> tuple[LegalDocumentSpec, date]:
    """The document and the release day of a change its owners are emailed about. One that is not
    there, or that nobody is told of, is a mistake in the code that asks: it raises."""
    return next(
        (spec, rev.notified_on)
        for spec in DOCUMENTS
        for rev in spec.revisions
        if spec.slug == slug and rev.revision == revision and rev.notified_on is not None
    )


def assistant_instructions() -> list[tuple[LegalDocumentSpec, Revision]]:
    """Each document that tells us to let the in-app assistant read the account, with the first
    revision that does."""
    return [
        (spec, first)
        for spec in DOCUMENTS
        if (first := next((rev for rev in spec.revisions if rev.instructs_assistant), None))
    ]


def changed_since(spec: LegalDocumentSpec, accepted_version: str | None) -> bool:
    """Has the document moved since this acceptance, materially or not? Drives the
    banner; `reacceptance_required` drives the gate."""
    return accepted_version is not None and accepted_version != spec.current_version


__all__ = [
    "ACCEPTABLE_SLUGS",
    "BLOCKING_SLUGS",
    "DOCUMENTS",
    "EMAIL_EVERY",
    "NOTICE",
    "PENDING_LEGAL_REVIEW",
    "PRE_REVIEW_SUFFIX",
    "WEEKLY_FROM",
    "LegalDocumentSpec",
    "Revision",
    "accept_by",
    "announced_on",
    "assistant_instructions",
    "awaiting_acceptance",
    "binds_now",
    "changed_since",
    "document",
    "is_provisional",
    "reacceptance_required",
    "reached_revision",
    "told_revision",
    "version_of",
]
