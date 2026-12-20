# What each outside service lets us know about our account there (read 20 Dec 2026)

Evidence for D-1168. "Read" is VERIFIED-VENDOR-DOCS from the page named. "Nothing found" means the pages
named say nothing of one, not that a company confirmed there is none. No provider was called.

| Service | Reads the balance by API | Tells us unasked | Own email | What we use | How fresh | What we cannot know |
|---|---|---|---|---|---|---|
| Google Gemini | No: "you can only manage your Prepay credit balance in AI Studio" (aistudio.google.com/docs/billing) | No. Cloud Billing budgets send spend to Pub/Sub "multiple times per day" (docs.cloud.google.com/billing/docs/how-to/budgets-programmatic-notifications): a cost, not a balance, and neither page says whether Prepay is covered | Not stated | Our estimate from a typed balance; a refusal on any path; one word asked when in doubt | Our ledger at once, worked out hourly; every 10 minutes when low | The true balance. Spend of other projects on the same billing account |
| Sarvam | Nothing found: Credits Left is a page (docs.sarvam.ai/api/platform/billing) | Nothing found; a banner on its dashboard | Nothing found | The same three | The same | The true balance. Its prices per minute are published ones, so the estimate is rougher |
| Cartesia | Usage, not balance: `GET /usage/credits`, admin key only (docs.cartesia.ai/api-reference/usage/credits) | Only call events of its own agents | Nothing found | Their count with an admin key, else ours; the plan's size is typed | Hourly | The plan's size, and whether overages are on |
| Plivo | Yes, `GET /v1/Account/{id}/` (already read) | Nothing found | Yes: at $250, $100 and $10, and three levels of your own (plivo.com/docs/faq/billing-and-invoices/payments) | Their balance | 5 minutes | Nothing more |
| Pipecat Cloud | No: the REST specification has no spend endpoint (own-loop-findings/2026-12-11); the command line shows it | Yes, signed: `spend.threshold_reached` at 80 and 90%, `spend.limit_reached`, `spend.limit_cleared`, `service.suspended`, `service.resumed` (docs.pipecat.ai/pipecat-cloud/guides/webhook-events) | Not stated | Its webhook; whether our agent is available | At once | A limit raised there is announced by nothing: a call that runs afterwards shows it. No limit set, no warning |
| Bolna (backup) | Yes, wallet in dollars, `GET /user/me` (bolna-findings/2026-12-02) | Nothing found | Nothing found | Their balance | Hourly | Nothing more |
| Gnani | Nothing found (docs.gnani.ai/resources/limits-and-billing) | Nothing found | Nothing found | What is typed, believed for a week | As typed | Everything between |
| Brave Search | Monthly request quota in headers, only on plans that have one; no credit balance (api-dashboard.search.brave.com/documentation/guides/rate-limiting) | Nothing found | Nothing found | Our estimate; its 402 `CREDIT_EXHAUSTED` | Hourly, the refusal at once | The true balance |
| Open-Meteo | Nothing found on its docs page | Nothing found | Nothing found | A typed date | As typed | Requests left on the plan |
| Our WhatsApp (Meta) | Not money: `health_status` says whether the number may send, payment among the reasons (developers.facebook.com/docs/whatsapp/cloud-api/health-status), and `debug_token` when our token stops | Account alerts we already receive are for clients' accounts | Nothing found | Both reads; error 131042 on a send | 6 hours, 10 minutes when wrong | When the card expires |
| Resend | Emails used today (free plan only) and this month, in headers of every answer (resend.com/docs/api-reference/rate-limit) | `email.failed`, a quota among its reasons, already received | Nothing found | The headers; the event; any 429 | Hourly | What a paid plan allows: typed |
| Hostinger | Yes: `GET /api/billing/v1/subscriptions`, each with its next charge or end (developers.hostinger.com) | Nothing found | Nothing found | The subscriptions | 6 hours, 10 minutes when near | Whether the card will be accepted |
| Our domain | Yes, from the .com registry without a key (rdap.verisign.com) | No | By the seller | The registry's date | 6 hours | Whether it renews by itself |
| Cloudflare, R2 among its products | Registrar and usage with a token; not used: the domain's date comes from the registry | Yes, a webhook proved by our secret, for usage-based billing (developers.cloudflare.com/notifications) | Yes | Its webhook; a typed date | At once | Usage between notices |
| Object storage, Azure OpenAI | Not looked at further: billed afterwards to a card | | | A typed date | As typed | Everything between |
| Razorpay | Not on the list. `GET /v1/banking_balances` is for its payout product (razorpay.com/docs/api/x), which we do not use; it pays us, and holds nothing we spend | | | | | |

## Credit or too many requests

| Service | No credit | Too many requests |
|---|---|---|
| Gemini | 402 `payment_required`, "Your Prepay credit balance is depleted", do not retry (aistudio.google.com/docs/api-errors). The body says `RESOURCE_EXHAUSTED` as a rate limit does (discuss.ai.google.dev/t/185524, 28 Sep 2026). Until about September 2026 it came as a 429 with "Your prepayment credits are depleted" (t/169541): both are read as no credit. No page gives a `RetryInfo` for either | 429 `RESOURCE_EXHAUSTED` |
| Sarvam | 402 `insufficient_quota_error`; also 429 `seat_budget_exhausted_error`, which waiting does not clear | 429 `rate_limit_exceeded_error`, `model_rate_limit_exceeded_error` |
| Cartesia | `quota_exceeded`, its status not stated | 429 `concurrency_limited` |
| Brave | 402 `CREDIT_EXHAUSTED`, `USAGE_LIMIT_EXCEEDED` | 429 `RATE_LIMITED` |

Gemini's tax: the AI Studio balance was 77.27 rupees after November and -12.26 on 20 December, with 75.87
spent before tax. 75.87 x 1.18 = 89.53, which is the whole difference: credit pays the 18%.
