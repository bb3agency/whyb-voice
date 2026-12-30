"""THE SCREENS OF THE CLIENT CONSOLE — what exists, what it is CALLED, where it sits, and
who may open it.

═══ THE DEFECT. THE COPILOT DENIED A SCREEN THE CLIENT WAS STANDING ON. ═══

Verbatim, from a live dashboard, with the person on the money screen — which at the time
was one of FOUR of them, and was called "Calling credit". It is a single screen called
"Billing" now (D-525), and the fold is part of the fix: half of what made
this exchange possible was that "the billing page" had four candidates and no hub.

    Client:   I can't see any billing page?
    Copilot:  I cannot see a billing page either. You can add funds to your wallet on
              the Billing page.
    Client:   Take me to billing page
    Copilot:  I cannot take you to the billing page. I can only show you the current
              page, which is about calling credit.

Three failures in four lines. It DENIED a screen that exists (the client was on it — our
name for it is "Billing", theirs is "billing"). It then CONTRADICTED itself in one
breath by naming a capitalised "Billing page" that is not a screen in this product. And
it could not say where anything IS, because it had no way to know.

The cause was structural rather than a wording problem: the copilot was given SCREEN STATE
— the contents of the one page in front of the person (`prompt.SCREEN_OPEN`) — and nothing
whatever about the console's other screens. It could describe where the person WAS and had
no list to consult for anywhere else, so it did what a model with no list does and invented
a plausible name.

═══ WHAT THIS MODULE IS, AND THE ONE RULE THAT KEEPS IT HONEST ═══

An inventory of the client console's navigation, in the console's own words, rendered into
the STATIC part of the prompt (`prompt.SCREEN_DIRECTORY_BLOCK`).

**IT IS A SECOND COPY OF A LIST THAT LIVES IN TYPESCRIPT, AND THAT IS THE WHOLE RISK.**
The nav a client actually sees is `apps/web/src/lib/clientNav.ts`; a Python constant
restating it goes stale the first time somebody renames a screen — and stale navigation
knowledge is precisely the defect above, reintroduced with more confidence. So the copy is
GUARDED rather than trusted: `copilot/screens_test.py` parses `clientNav.ts` and asserts,
as an equality, that the route→name→group map here is the one the sidebar renders. Add a
screen, rename one, move one between groups, or delete one, and that test goes red until
this file is updated. It runs in the ordinary `uv run pytest`, so there is no separate
gate to remember and no generated artefact to regenerate.

Two things are NOT derived, deliberately, and each is checked in the way it can be:

* **The synonyms.** No frontend artefact knows that a client means this screen when they
  say "billing" — that is knowledge about PEOPLE, and there is nowhere truer to read it
  from. What the guard enforces is that every screen HAS the field, so a new screen cannot
  arrive with an empty vocabulary and be undiscoverable by the only words a client uses.
* **The permission.** A screen refuses a role in its own page component, not in the nav
  (the sidebar shows every entry to everybody — see `spend/page.tsx`, which says so). The
  guard reads the one shape that IS decidable: the whole-screen refusal
  `const refused = me.data !== undefined && !me.data.permissions.includes("X")`, which is
  how the seven gated screens in this console spell it. A screen with that line must
  declare X here; a screen without it must declare none. A control INSIDE a screen
  (`useWriteAccess`, the raw-transcript check) is deliberately not read: it does not stop
  the person opening the screen, and telling somebody they cannot go somewhere they can go
  is the same class of lie as this module exists to stop.

═══ WHY THE DIRECTORY IS STATIC AND THE VIEWER IS NOT ═══

`prompt.py`'s module docstring is the argument: the leading run of the prompt must be
byte-identical on every request or the provider's prompt cache never hits, so nothing
tenant-, screen- or person-specific may be interpolated into it. The directory is the same
for every client in the product, so it belongs in the cached prefix and costs nothing after
the first request of a deployment.

WHO IS ASKING is not the same for every request, so it goes in the volatile block beside
the live business state (`context.render_live`, `<viewer>`), which is where per-request
facts already sit. The directory carries a `who` marker per screen — "everyone" or "the
account owner" — and the viewer element carries the person's role and, by NAME, the screens
their role cannot open. So the model has both halves and neither one moved the cache.

═══ IT NOW NAVIGATES TOO, AND THIS SECTION USED TO SAY IT COULD NOT (D-524) ═══

What it said, and what was true when it said it: there was no `navigate_to` tool and the
copilot could not move anybody (D-523). The client's second message was *"take me to billing
page"*, so the deferral was closed rather than kept: `copilot/navigation.py` is the one tool
that opens a screen, and THIS FILE IS ITS INVENTORY — `find_screen` resolves a name or a
client's own word to a `Screen`, `Screen.permission` is what refuses a destination the person
would be turned away from, and `Screen.route` is the only thing that ever becomes a
destination. A model-authored path is the open redirect that design exists to make
impossible, which is why the tool takes a NAME.

The route strings below are still for MATCHING ONLY and are never spoken: `/c/{slug}/billing`
is an internal address, and the prompt says so in the words the founder has banned across the
product ("no route paths, no code identifiers"). What changed is that one of them may now be
COPIED — verbatim, by us, out of this tuple — onto the wire for a browser to act on. It is
still never said out loud.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from apps.api.copilot.identity import ASSISTANT_NAME
from apps.api.core.rbac import ROLE_PERMISSIONS, Permission
from apps.api.tenancy.own_words import OwnWords, capitalised, in_use

#: The sidebar entry a screen sits under, whose other screens are tabs or rows beside it (D-1205).
#: `None` is a screen that is an entry of its own, described as "in the left sidebar" rather
#: than "under <entry>".
Group = str | None

KNOWLEDGE: Final = "Knowledge"
INBOUND: Final = "Inbound"
CALLS: Final = "Calls"
#: The two entries a business reads under its own words (`called`).
PEOPLE: Final = "People"
BOOKINGS: Final = "Bookings"
PERFORMANCE: Final = "Performance"
BILLING: Final = "Billing"
SETTINGS: Final = "Settings"


@dataclass(frozen=True, slots=True)
class Screen:
    """One screen of the client console, as the assistant is allowed to talk about it."""

    #: The route TEMPLATE, exactly as the console declares it to the copilot
    #: (`useCopilotSurface({ route: "/c/{slug}/billing" })`) and exactly as `clientNav.ts`
    #: spells it with the slug substituted out. The matching key, never spoken.
    route: str
    #: What the sidebar calls it. THE name — the client's screen is called this and
    #: nothing else, and an assistant that says "Billing" is naming a screen that does not
    #: exist.
    name: str
    #: The sidebar group heading it sits under, or `None` for the primary group.
    group: Group
    #: One short sentence: what a person does here. Client-facing language, because it is
    #: the sentence the model will paraphrase back to them.
    summary: str
    #: The words a CLIENT uses for it when they do not know our name. This is the half the
    #: defect was actually about: "billing", "payment", "top up", "recharge", "wallet" all
    #: mean Billing, and no artefact in the frontend knows that.
    #:
    #: Lower case, no duplicates, and deliberately SHORT — enough to bridge a person's word
    #: to ours, not a thesaurus. Every screen must have at least one, which is what stops a
    #: new screen arriving undiscoverable (`screens_test.py`).
    aliases: tuple[str, ...]
    #: The permission the screen's own page requires to show anything, or `None` when every
    #: client role may open it. Derived-and-checked: see the module docstring.
    permission: Permission | None = None
    #: What the menu called it before (D-1205). Found by Find and by Pip's `open_screen`, and not
    #: in Pip's directory: nobody new learns these words, and its prompt has no room for them.
    formerly: tuple[str, ...] = ()


def called(name: str, words: OwnWords | None = None) -> str:
    """A screen's or an entry's name as this account's menu shows it: its people and its
    bookings go by the business's own words (`clientNav.inAccountWords`). `words` when they are
    not those of the run being answered."""
    own = words or in_use()
    if name == PEOPLE:
        return capitalised(own.people)
    return capitalised(own.bookings) if name == BOOKINGS else name


def spoken(name: str) -> str:
    """How two spellings of a screen's name are compared: "Credits & billing" is
    "credits and billing", whatever its case and spaces."""
    return " ".join(name.replace("&", " and ").split()).casefold()


#: THE INVENTORY. Order is the sidebar's, top to bottom, because that is the order a person
#: scanning the screen will find them in and therefore the order to describe them in.
#:
#: `clientNav.ts` is the source of truth for route/name/group; `screens_test.py` fails if
#: this list and that file disagree about any of the three.
CLIENT_SCREENS: Final[tuple[Screen, ...]] = (
    Screen(
        route="/c/{slug}",
        name="Dashboard",
        group=None,
        summary="The account at a glance — today's calls, what needs doing, and the balance.",
        aliases=("home", "overview", "main page"),
    ),
    Screen(
        route="/c/{slug}/attention",
        name="Needs attention",
        group=None,
        summary="The daily queue: people and calls waiting for a person to do something.",
        aliases=("to do", "queue", "pending", "inbox"),
        permission="leads:read",
    ),
    Screen(
        route="/c/{slug}/agents",
        name="Agents",
        group=None,
        summary="The AI voice agents and whether each is live.",
        aliases=(
            "bots",
            "ai agents",
            "voice agents",
            "assistants",
            "receptionist",
            "test my agent",
            "call handling",
            "pause before replying",
            "hang up",
            "background sound",
        ),
    ),
    Screen(
        route="/c/{slug}/knowledge",
        name="Knowledge",
        group=KNOWLEDGE,
        summary=(
            "Everything the agents can tell callers: facts and answers, files, links and whole "
            "websites, what each says in short, whether to use it on calls, the questions they "
            "could not answer, and the company training."
        ),
        aliases=(
            "what your agents know",
            "knowledge base",
            "faq",
            "training",
            "documents",
            "sources",
            "website",
            "our site",
            "website pages",
            "use on calls",
        ),
        formerly=("What your agents know",),
    ),
    Screen(
        route="/c/{slug}/settings/business",
        name="Business details",
        group=KNOWLEDGE,
        summary="The business's hours, address, what it offers, common questions, "
        "staff, how callers go ahead, people who take calls and languages — what every "
        "agent says. "
        "Every answer on one page, or one question at a time, every question skippable.",
        aliases=(
            "business profile",
            "business setup",
            "onboarding",
            "getting started",
            "opening hours",
            "address",
            "prices",
            "escalation contacts",
        ),
        formerly=("Business profile",),
    ),
    Screen(
        route="/c/{slug}/campaigns",
        name="Campaigns",
        group=None,
        summary=(
            "Outbound calling campaigns — each its own script, settings and notes in one "
            "agent's voice; start or stop any time, watch it run."
        ),
        aliases=("outbound", "calling list", "dialer", "broadcast"),
    ),
    Screen(
        route="/c/{slug}/inbound",
        name="Inbound",
        group=INBOUND,
        summary="What each number says when called, and in whose voice.",
        aliases=("incoming calls",),
    ),
    Screen(
        route="/c/{slug}/phone-number",
        name="Phone numbers",
        group=INBOUND,
        summary=(
            "Two sections: the numbers WHYB Voice provides (getting one, which agent answers "
            "it, calls at once, the save-our-number message), and the business's existing "
            "number forwarded to one of them (phone codes, the forwarding test)."
        ),
        aliases=(
            "phone number",
            "forwarding",
            "existing number",
            "call forwarding",
            "forward my number",
            "test forwarding",
        ),
    ),
    Screen(
        route="/c/{slug}/settings/line-protection",
        name="If a line fails",
        group=INBOUND,
        summary="What happens to callers if an agent cannot take calls, the backup phone "
        "calls go to, and anything that went wrong with a line lately.",
        aliases=("line protection", "backup number", "fallback phone", "line down", "outage"),
        formerly=("Line protection",),
    ),
    Screen(
        route="/c/{slug}/appointments",
        name=BOOKINGS,
        group=None,
        summary=(
            "Who is coming and when, by day: who said yes, who has arrived, who needs you, the "
            "calls before and after their time, and adding one person or a list."
        ),
        aliases=("appointments", "who is coming", "visits", "arrivals"),
    ),
    Screen(
        route="/c/{slug}/calls",
        name="Calls",
        group=CALLS,
        summary="Every call, with its recording, transcript and outcome.",
        aliases=("call logs", "call history", "recordings", "transcripts"),
        formerly=("Call logs",),
    ),
    Screen(
        route="/c/{slug}/callbacks",
        name="Call-backs",
        group=CALLS,
        summary="Call-backs an agent promised a caller, and when they are due.",
        aliases=("callback", "call back", "promised calls", "call me back"),
    ),
    Screen(
        route="/c/{slug}/make-a-call",
        name="Make a call",
        group=CALLS,
        summary=(
            "Have an agent call one person now or at a time you pick, by number or from "
            "their page or a call, and see the calls placed this way."
        ),
        aliases=("call one person", "single call", "one call", "call a number", "quick call"),
        permission="calls:place",
    ),
    Screen(
        route="/c/{slug}/leads",
        name=PEOPLE,
        group=PEOPLE,
        summary="The people the agents talked to, and what was captured about each one.",
        aliases=("leads", "contacts", "customers", "enquiries", "crm", "prospects"),
    ),
    Screen(
        route="/c/{slug}/follow-ups",
        name="Follow-ups",
        group=PEOPLE,
        summary=(
            "Steps each person goes through on their own after they arrive or a call (calls, "
            "waits, WhatsApp, handing to a teammate): turn one on, pause or adjust it, start it "
            "for picked people, see where each one is."
        ),
        aliases=(
            "follow ups",
            "followup",
            "workflow",
            "automation",
            "sequence",
            "drip",
            "nurture",
            "lead journey",
        ),
        permission="leads:read",
    ),
    Screen(
        route="/c/{slug}/lead-sources",
        name="Sources and hours",
        group=PEOPLE,
        summary=(
            "Where new people come from and how they are called: agent, timing, hours, holidays, "
            "who is waiting."
        ),
        aliases=(
            "lead sources",
            "where leads came from",
            "calling hours",
            "holidays",
            "after hours",
            "retries",
            "answering machine",
            "imports",
            "indiamart",
        ),
        formerly=("Lead sources & hours", "Leads & hours"),
    ),
    Screen(
        route="/c/{slug}/settings/lead-details",
        name="What is noted",
        group=PEOPLE,
        summary="What every call writes down for a person: the standard details and this "
        "business's own, which the owner can add, rename or remove.",
        aliases=(
            "lead details",
            "lead fields",
            "captured details",
            "lead columns",
            "what the agent writes down",
            "extraction fields",
            "variables",
        ),
        formerly=("Lead details",),
    ),
    Screen(
        route="/c/{slug}/performance",
        name="Performance",
        group=PERFORMANCE,
        summary="How the calling is going — connect rate, outcomes, busiest hours.",
        aliases=("analytics", "reports", "stats", "metrics", "results"),
        permission="calls:read",
    ),
    Screen(
        route="/c/{slug}/improve",
        name="Improve",
        group=PERFORMANCE,
        summary=(
            "What would make results better across every campaign and line: number health, "
            "the weekly summary, campaigns compared, repeated mistakes and Pip's fixes."
        ),
        aliases=("improve results", "weekly summary", "compare campaigns", "spam", "what works"),
        permission="leads:read",
    ),
    Screen(
        route="/c/{slug}/quality",
        name="Practice calls",
        group=PERFORMANCE,
        summary="Sampled calls reviewed for how well the agent handled them.",
        aliases=("quality", "qa", "call quality", "reviews", "scoring"),
        formerly=("Quality",),
    ),
    Screen(
        route="/c/{slug}/integrations",
        name="Integrations",
        group=None,
        summary="Connections to other apps this account uses.",
        aliases=("api", "webhooks", "connections", "crm sync", "zapier"),
    ),
    Screen(
        route="/c/{slug}/billing",
        name="Billing",
        group=BILLING,
        # THE SCREEN THE DEFECT WAS ABOUT, and it is now ONE screen instead of four
        # (D-525). It was "Billing", and Usage, Spend and Invoice sat beside it —
        # four sidebar entries all answering a piece of "what am I paying?", which is
        # exactly the shape that made the assistant look foolish: asked for "the billing
        # page" it had four candidates, no hub, and no way to know which piece the client
        # meant. Folding them into tabs did more for this inventory than any alias could.
        #
        # The aliases are still the fix, and they now have to carry the four OLD screen
        # names too: a client who learnt the console before the fold will still ask for
        # "Usage" or "the invoice screen", and those words must land here rather than on a
        # denial. "billing" stays first because it is the word that was refused.
        summary=(
            "The one money screen: the prepaid balance and how long it lasts, adding "
            "credit, every charge and payment, and what this month has cost."
        ),
        aliases=(
            "billing",
            "payment",
            "top up",
            "recharge",
            "wallet",
            "balance",
            "add money",
            "credit",
            "buy credits",
            # The four folded screens, by their old names and by the questions they
            # answered. Each of these was a sidebar entry until D-525.
            "usage",
            "spend",
            "invoice",
            "bill",
            "receipt",
            "statement",
            "gst",
            "cost",
            "this month",
            "spending limit",
            "minutes used",
            "charges",
            "where the money went",
        ),
        # `wallet:read`, which staff HOLD — see the page's own header. The owner-only
        # figures refuse per TAB inside the screen, which is why the whole-screen
        # permission is the wallet one and not `billing:read`: sending a staff member
        # away from the screen would take the balance and the runway with it, and the
        # empty wallet is the thing that stops THEM dialling.
        permission="wallet:read",
        formerly=("Credits & billing",),
    ),
    Screen(
        route="/c/{slug}/ai-assist",
        name="AI usage",
        group=BILLING,
        # The noun stays "AI help": it is what the invoice and the ledger call the extra block.
        summary="This month's AI help: used, left, adding more.",
        aliases=("ai help", "ai allowance", "ai assistance"),
        permission="billing:read",
    ),
    Screen(
        route="/c/{slug}/settings",
        name="Settings",
        group=SETTINGS,
        summary="Each page below, the language of call notes, and an owner's billing address.",
        aliases=(
            "notes language",
            "billing address",
            "billing email",
            "invoice email",
        ),
    ),
    Screen(
        route="/c/{slug}/settings/your-words",
        name="Your words",
        group=SETTINGS,
        summary="What this business calls its people and its bookings, and its name for each "
        "stage. The owner can change any of them.",
        aliases=("rename leads", "stage names", "rename stages", "what we call customers"),
    ),
    Screen(
        route="/c/{slug}/settings/team",
        name="Team",
        group=SETTINGS,
        summary="Who can sign in, and what each may do.",
        aliases=("users", "members", "staff", "invite", "colleagues", "access"),
    ),
    Screen(
        route="/c/{slug}/settings/alerts",
        name="Alerts",
        group=SETTINGS,
        summary="What we send alerts about, and who hears.",
        aliases=("notifications", "emails", "reminders", "warnings"),
    ),
    Screen(
        route="/c/{slug}/settings/call-notices",
        name="Call notices",
        group=SETTINGS,
        summary="Whether calls say they are AI and recorded, one switch each for the account.",
        aliases=("ai notice", "recording notice", "disclosure", "call recording notice"),
    ),
    Screen(
        route="/c/{slug}/settings/models",
        name="AI model",
        group=SETTINGS,
        summary="Which AI model the agents think with, and what each costs a minute.",
        aliases=("model", "ai settings", "brain", "llm"),
    ),
    Screen(
        route="/c/{slug}/do-not-call",
        name="Do not call",
        group=SETTINGS,
        summary="Numbers never called again, adding one, and complaints about calls.",
        aliases=("dnc", "dnd", "blocklist", "opt out", "blacklist", "stop calling"),
    ),
    Screen(
        route="/c/{slug}/messaging-consent",
        name="Messaging consent",
        group=SETTINGS,
        summary="Who agreed to be messaged, and the record of it.",
        aliases=("sms consent", "whatsapp consent", "permission to message", "opt in"),
    ),
    Screen(
        route="/c/{slug}/agreements",
        name="Agreements",
        group=SETTINGS,
        summary="What the owner must accept before calling can start.",
        aliases=("contracts", "terms", "sign up documents", "paperwork", "consent forms"),
    ),
    Screen(
        route="/c/{slug}/verify-business",
        name="Verify your business",
        group=SETTINGS,
        summary=(
            "Where the owner verifies the business and their ID, accepts the no-cold-calls "
            "pledge and confirms calling numbers to unlock outbound calling, and sees what "
            "is on file and what still blocks it."
        ),
        aliases=(
            "kyc",
            "calling numbers",
            "confirm numbers",
            "declare numbers",
            "trai declaration",
            "upload documents",
            "digilocker",
            "pledge",
            "activation",
            "verification",
        ),
    ),
    Screen(
        route="/c/{slug}/data-rights",
        name="Data requests",
        group=SETTINGS,
        summary="Requests from people to see or delete what is held about them.",
        aliases=("data rights", "dpdp", "privacy requests", "deletion", "erasure", "data request"),
        formerly=("Data rights",),
    ),
    Screen(
        route="/c/{slug}/caller-notice",
        name="Privacy notice",
        group=SETTINGS,
        summary="The privacy notice this business shows its own callers.",
        aliases=("privacy policy", "privacy notice", "caller notice"),
        formerly=("Your privacy notice",),
    ),
    Screen(
        route="/c/{slug}/breach-playbook",
        name="If data leaks",
        group=SETTINGS,
        summary="What to do.",
        aliases=("data breach",),
    ),
    Screen(
        route="/c/{slug}/settings/close-account",
        name="Close this account",
        group=SETTINGS,
        summary="Leave for good.",
        aliases=("delete account",),
    ),
    Screen(
        route="/c/{slug}/assistant",
        name=ASSISTANT_NAME,
        group=None,
        summary=(
            f"{ASSISTANT_NAME}'s own page: past conversations, tasks, approvals waiting for "
            "you, routines, and all it did, with an Undo."
        ),
        aliases=("assistant", "approvals", "routines", "activity log", "tasks", "undo"),
    ),
    Screen(
        route="/c/{slug}/account",
        name="Your account",
        group=None,
        summary="Top right, from their own name: name, email, phone.",
        aliases=("password", "my email", "my number"),
    ),
)


@dataclass(frozen=True, slots=True)
class AgentTab:
    """One row of an agent's own page, and what an owner finds in it."""

    name: str
    holds: str


#: The rows of one agent's page, in the order the page shows them. A copy of `AGENT_TABS` in
#: `apps/web/.../agents/[agentId]/sections/agentSections.tsx`, held equal by `screens_test.py`,
#: because Pip once sent an owner to "the Training tab" for the script, which was on Script.
#: `holds` is what `AgentWorkspace.tsx` renders in each row (D-1205).
AGENT_PAGE_TABS: Final[tuple[AgentTab, ...]] = (
    AgentTab("Opening", "call notices, first words"),
    AgentTab("Voice", "voice, languages"),
    AgentTab("What it knows", "questions, mistakes, try it, facts, tests"),
    AgentTab("Actions", "what it does on calls"),
    AgentTab("Transfer to a person", "who takes a call, urgent calls"),
    AgentTab("Settings", "call handling, caller memory, alerts, AI model, name"),
)


def render_agent_tabs() -> str:
    """The agent page's rows as one line of the static directory."""
    tabs = "; ".join(f"{tab.name} ({tab.holds})" for tab in AGENT_PAGE_TABS)
    return f"An agent's page has its jobs, then these rows: {tabs}."


#: Pip's own page is opened from Ask Pip in the bar, and is no entry of the full sidebar.
PIP_ROUTE: Final = "/c/{slug}/assistant"
#: A person's own login is opened from their name at the end of the bar (`AccountMenu.tsx`), and is
#: no entry of the sidebar either.
OWN_ACCOUNT_ROUTE: Final = "/c/{slug}/account"


def where_is(screen: Screen) -> str:
    """The screen's location as a person would say it out loud.

    "Call-backs, under Calls in the left sidebar" — the sentence the
    founder asked for, composed in ONE place so the prompt, the tests and any future
    caller cannot each invent their own phrasing. No route, no identifier: the two things
    banned from client-facing text.
    """
    name = called(screen.name)
    if screen.route == PIP_ROUTE:
        return f"{screen.name}'s page, from Ask {screen.name} at the top of every screen"
    if screen.route == OWN_ACCOUNT_ROUTE:
        return f"{screen.name}, from your own name at the top right of every screen"
    # The first screen of an entry has the entry's own name.
    if screen.group is None or screen.group == screen.name:
        return f"{name}, in the left sidebar"
    return f"{name}, under {called(screen.group)} in the left sidebar"


def match_route(route: str) -> Screen | None:
    """The screen a route belongs to, or `None` when none owns it.

    TWO SPELLINGS ARRIVE HERE AND BOTH ARE LEGITIMATE. A screen that declares itself sends
    the TEMPLATE (`/c/{slug}/billing`, `lib/copilot/registry.ts`); a screen that has not
    declared itself gets the fallback surface, which sends the masked ADDRESS BAR
    (`/c/acme/billing`, or `/c/:hidden/billing` when the slug is not a plain name —
    `lib/copilot/fallback.ts`). Normalising the second path segment to `{slug}` makes one
    key of the two, which is the whole trick; without it the copilot would know where it
    was on declared screens and be lost on exactly the undeclared ones it can say least
    about.

    A DEEPER ROUTE RESOLVES TO ITS SCREEN, longest prefix wins — the rule `lib/nav.ts`
    already applies in the browser so the header and the sidebar agree, applied here so
    the assistant agrees with both. `/c/{slug}/calls/{callId}` is Calls; it is not
    nothing.
    """
    normalised = _normalise(route)
    best: Screen | None = None
    for screen in CLIENT_SCREENS:
        owns = normalised == screen.route or normalised.startswith(f"{screen.route}/")
        if owns and (best is None or len(screen.route) > len(best.route)):
            best = screen
    return best


def _normalise(route: str) -> str:
    """`/c/<anything>/rest` → `/c/{slug}/rest`. Everything else is returned unchanged."""
    parts = route.split("/")
    # ["", "c", "<slug>", ...] — anything shorter is not a client-console route at all.
    if len(parts) >= 3 and parts[1] == "c":
        parts[2] = "{slug}"
        return "/".join(parts)
    return route


def screens_closed_to(permissions: frozenset[str]) -> tuple[Screen, ...]:
    """The screens this permission set may NOT open, in sidebar order.

    Takes the permissions rather than the role name so that the answer comes from
    `core/rbac.ROLE_PERMISSIONS` — the enforcement's own table — and never from a role
    list this module would have to keep in step with it. It is also the reason an
    impersonating operator gets a truthful answer rather than a client-shaped guess.
    """
    return tuple(
        screen
        for screen in CLIENT_SCREENS
        if screen.permission is not None and screen.permission not in permissions
    )


def _open_to_staff(screen: Screen) -> bool:
    """May a member of staff open this screen? Read off `core/rbac.ROLE_PERMISSIONS`.

    **NOT "does it declare a permission at all", WHICH IS WHAT THIS LINE SAID FIRST AND WAS
    WRONG ON THE ONE SCREEN THE WHOLE CHANGE IS ABOUT.** Billing declares
    `wallet:read`, and `wallet:read` is a permission STAFF HOLD — the founder's 2 Sep 2026
    decision that everyone on a client's team can see why dialling stopped, while only the
    owner may buy. A directory that read "declares a permission" as "owner only" would have
    told a staff member that the screen they can open is shut to them: the same lie this
    module exists to stop, in the other direction, on the same screen.

    `ROLE_PERMISSIONS` is a module constant, so this stays a pure function of the source and
    the rendered directory remains byte-identical between requests.
    """
    return screen.permission is None or screen.permission in ROLE_PERMISSIONS["staff"]


def _directory_line(screen: Screen) -> str:
    """One screen, as one line of the static directory block.

    ONE LINE PER SCREEN, not XML: this block is OURS and static (unlike the screen state,
    which is untrusted and is XML for the provenance attributes it has to carry), and it is
    read by a model as a list. Where the screen sits is the group heading above its line,
    and "Owner only." appears only on the screens staff cannot open, so neither is repeated
    on every line of a prefix paid on every request (D-821). The route is the LAST field and
    sits in brackets the block's header names as the address, so the sentence a model
    composes from the earlier fields — name, purpose, words — never has it in.
    """
    owner = "" if _open_to_staff(screen) else " Owner only."
    return (
        f"- {screen.name} — {screen.summary} "
        f"Also asked for as: {', '.join(screen.aliases)}.{owner} [{screen.route}]"
    )


def _group_heading(group: Group) -> str:
    # Short, because it is paid on every request; the full phrase is `where_is`'s, and the
    # block's own example shows the model how to say it.
    return "In the left sidebar:" if group is None else f"Under {group}:"


def render_directory() -> str:
    """The whole directory, as it goes into the STATIC prompt prefix.

    A function rather than a constant for `prompt.set_fields_tool`'s reason: it is checked
    by mypy, it cannot be mutated by a previous request, and `prompt.py` interpolates its
    result exactly once at import.
    """
    rows: list[str] = []
    heading: Group | object = object()
    for screen in CLIENT_SCREENS:
        if screen.group != heading:
            heading = screen.group
            rows.append(_group_heading(screen.group))
        rows.append(_directory_line(screen))
    lines = "\n".join(rows)
    return (
        "--- THE SCREENS OF THIS CONSOLE (a complete list; nothing else exists) ---\n"
        "Every screen a client can open, in sidebar order. One not on this list does not "
        'exist. Each line: the name, what it is for, the words clients use, "Owner only." when '
        "staff cannot open it, and its address in brackets (for matching; never say this aloud).\n"
        f"{lines}\n"
        f"{render_agent_tabs()}\n"
        "\n"
        "HOW TO USE THIS LIST:\n"
        '- Asked WHERE something is, name it and where it sits: "Call-backs, under Calls '
        'in the left sidebar". Under Settings it is a row; elsewhere, a tab.\n'
        '- THEY WILL NOT USE OUR NAME FOR IT. Match their words against "Also asked for '
        "as\" (to pay, top up or recharge, or for an invoice or this month's cost, means "
        "Billing), then say our name and theirs. Never invent a screen name, "
        "never capitalise their word as if it were one, and never say a screen does not "
        "exist because they called it something else.\n"
        "- CHECK WHETHER THEY ARE ALREADY ON IT: the SCREEN STATE carries the address of "
        "their screen and the LIVE BUSINESS STATE names it. If so, say they are there and "
        "what to do on it.\n"
        '- YOU CAN TAKE THEM THERE. Asked to be taken somewhere ("take me to billing", '
        '"open my leads"), call open_screen with the screen\'s NAME from this list and say '
        "you are opening it, not that they have arrived (the console asks first if they "
        "have unsaved work). Asked only WHERE something is, do NOT move them.\n"
        "- NEVER SAY AN ADDRESS OUT LOUD, or any internal name: screen names and sidebar "
        "groups are the only place vocabulary you use.\n"
        "- SOME SCREENS ARE THE OWNER'S ONLY. The LIVE BUSINESS STATE names any screen this "
        "person's role cannot open. Never send them to one (open_screen refuses it): say "
        "the screen exists, that it is the account owner's, and what to ask the owner.\n"
        "--- END SCREENS ---"
    )


__all__ = [
    "AGENT_PAGE_TABS",
    "CLIENT_SCREENS",
    "AgentTab",
    "Screen",
    "match_route",
    "render_agent_tabs",
    "render_directory",
    "screens_closed_to",
    "where_is",
]
