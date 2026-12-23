# The UI pass over every screen: start here

Written 22 Dec 2026 for a session that starts from a fresh clone. It gathers what the founder has decided about the
interface, so nothing below needs asking again. Where it disagrees with a newer row in `docs/ROADMAP.md` or with the
code, the newer one wins.

## Read first
1. `CLAUDE.md`, above all hard rules 5, 6, 12 and 13.
2. `docs/design/KIT.md`: one component per problem, and the feedback every action gives.
3. `docs/design/redesign-whyb/HOW-TO-CONVERT.md`, `reference.png` and `map/`: the WHYB look, which piece goes where, the
   spacing already decided, and each screen's keep list.
4. `docs/design/REDESIGN-2.md`, `docs/UX-DOCTRINE.md`, `docs/design/UI-COMPONENTS.md`, `docs/design/UIARC-COMPONENTS.md`.
5. ROADMAP rows D-655, D-657, D-661, D-679, D-771, D-1129, D-1178.

## The audit (22 Dec 2026)
`audit/TRACKER.md` lists every fault found on every screen with its status, `audit/MAP.md` the order to fix them in, and the numbered
files hold the measurements, causes, fixes and a map of each area.

## Skills
Every design skill is in `.claude/skills` and comes with the clone. Read the `SKILL.md` files before UI work and say in
the report which one shaped which choice.
- Always: `web-design-engineer`, `no-ai-design-slop`, `audit-ai-design-slop`, `emil-design-eng`, the `critique-*` set.
- By need: `form-design`, `loading-states`, `feedback-patterns`, `error-handling-ux`, `ux-writing`, `spacing-system`,
  `responsive-layout-patterns`, `mobile-native`, `break-ui`, `animate`, `data-visualization`.
- React and Next.js changes: `vercel-react-best-practices`, `nextjs-app-router-patterns`.
- Public marketing pages only: `design-taste-frontend`.

The repository wins where a skill disagrees: TanStack Query, no Server Actions, and the tokens in `globals.css` and
`look.css` are the brand.

## What the founder has decided
**Who it is for.** Owners of small Indian businesses, not technical, often on a phone. They act; they do not read.
- One short line per item, about eight words. Every problem has a button that does the next thing. Explanations sit
  behind a tap. A state is a chip or a number, not a sentence.
- Plain words. No machine names, no jargon, no name of a company we buy from (clients see only Clear and Studio).
  Accounts the client connects themselves are named.
- Neutral to the kind of business: no clinic assumptions in defaults, examples or copy.

**The look.** `redesign-whyb/reference.png`: white panels on a cool tint, a 1px line, 12px corners, no resting shadow, deep
green for the main button and the chosen row, soft chips for results. Light only.
- Green is kept, with more colour where colour means something. Never large dark panels.
- No features, details, figures, filters or notices may disappear in a redesign. Moving is fine.
- Padding faults are the complaint raised most often. Even padding, buttons whose words are centred and stay on one line
  where there is room, equal column widths in lists of the same kind, and nothing cut off or touching an edge.
- The sidebar lists sections only, never the agents by name (22 Dec 2026).
- The logo stays in the top bar (founder, 22 Dec 2026, asked again and answered in the UI session). The balance lives in
  the sidebar, not in the top bar.
- Original work: never copy a competitor's layout or words.

**Campaigns.** The set-up sections keep their coloured fold tabs on tinted cards, with Collapse all and Expand all. The
campaign screens are in `LEFT_ALONE` and do not take the WHYB look. Fix padding, alignment and clipping there; do not
restyle them.

**Integrations (D-1178).** The Integrations page is the only place an account is connected or shared settings change. An
agent's page only allows an integration or not. A campaign or inbound line switches it on or off and may customise it.

**Admin.** Every feature stays, with fewer words and calmer screens. The client list is a table at every width.

**Leave alone.** What an agent says about being an AI or about recording, legal pages and their wording, Telugu and Hindi
wording, prices, and anything about GST. Report a fault there instead of changing it.

**No hardcoding.** Word lists, client names and policy numbers belong in data or console settings.

## Known traps
- `hidden sm:inline-flex` on top of a constant that already holds `inline-flex` never hides. Write `max-sm:hidden`.
- A `grid` with only responsive columns needs a base `grid-cols-1`.
- A page's own column split uses `page-lg:`, not `lg:`, because Pip's side panel takes width.
- In table cells use `break-words`, not `[overflow-wrap:anywhere]`.
- Layers use the `z-<layer>` utilities; `tests/zIndex.test.ts` refuses raw numbers.
- Every mutation goes through `useActionFeedback`, a working button is an `ActionButton`, and a failed read says so. Three
  guard tests enforce it.

## See the screens
```
pnpm install --frozen-lockfile
node docs/design/ui-pass/preview/mock.cjs 8071 &          # sample answers for every GET, from the OpenAPI file
NEXT_PUBLIC_API_BASE_URL=http://localhost:8071 pnpm -C apps/web exec next dev -p 3071
```
Client: `/c/sri-clinic`. Admin: `/admin`. The sample API saves nothing: a write answers 409. The `x-ui-scenario` header or
`?ui-scenario=` on an API request picks another state, such as `empty`, `broken` or `staff`; `paying+saves` lets every write succeed. The kit is at `/look-kit`.

`node docs/design/ui-pass/preview/padding.mjs <url> 1440,1024,375` measures padding, clipping and boxes in boxes. It covers only
screens that wear the look. Its browser comes from `pnpm -C apps/web exec playwright-core install --with-deps chromium`,
or set `CHROMIUM` to one that is installed.

## Checks before a commit
`pnpm -C apps/web typecheck`, `lint`, `test`, and `test:a11y-browser` before a pull request. Split the test run into parts if it
is slow. Update a test whose screen changed; write no test that only proves something was removed. Never edit
`coverage_baseline.json`.

## Shipping
Work on a branch and open a pull request to `main`. Never push to `main` or `production`: a push to `production` deploys the live
site, and each release needs the founder's own yes.

### The founder's plan for this pass (22 Dec 2026)

This replaces "one pull request, not merged" for this pass.

1. Every fault in `audit/TRACKER.md` is fixed, completely and correctly, however small.
2. Then it all goes to `main` and `production` (the push is the release). The founder gave the yes for this release, and asked not to
   wait for the test run: the tests run in the background after the push, and what they find is fixed and released.
3. Then three more audit waves over the whole app (the founder cut it from five on 23 Dec). Each wave finds what is left, and it is fixed.
4. Then it is released again the same way.

**All four steps are done (23 Dec 2026, `HANDOFF.md` has the versions).**

**The founder said yes again on 23 Dec 2026: push and deploy while the tests run.** Merge `origin/main` in first. The release after the audit waves needs its own yes.

### One price for every pack (D-1182, 23 Dec 2026)

Every credit pack has the same price: one for Clear, one for Studio. Screens show the price of a minute once, read from the API; a pack shows its
amount and its minutes. No words that a bigger pack is cheaper, and no label saying which pack a price is for. Kept: the price each purchase was
bought at, the operator's override for one client, and the 30-day notice of a price change. Branch `feat/one-price-every-pack` owns
`RateCardPanel.tsx`, `opsRateCard.ts`, `openapi.json`, `schema.d.ts`, `opsRateCard.test.tsx`, `fixtures/rateCard.ts`, `apps/api/billing/**`,
`apps/api/ops/config_routes.py` and `apps/workers/rate_card_notice.py`: in a merge, `main`'s version of these wins. `feat/regulated-callers` (D-1181)
changes `CampaignsListScreen`, `NewCampaignScreen`, `blockerCopy` and the admin `KycScreen`: keep its changes.

The open questions are in `QUESTIONS.md`; the second checks, with what became of each row, in `audit/check/`.

Before each push: types are clean and the production build works (a build that fails would only stop the deploy), and `main` is merged in.
Still never touched without the founder: the server, legal wording, the two notices, Telugu and Hindi wording, prices, GST.
