# Live information on calls (D-1164)

An agent can check the weather and the web for a caller. It is off until you finish this list, and no call
changes before that. You type every key yourself. Your own calls can be tested after step 3.

## 1. Web search: Brave Search

1. Open https://api-dashboard.search.brave.com and make an account for WHYB Voice. It needs a card.
2. Choose the **Search** plan, not **Answers**. On 20 Dec 2026 it was $5 for 1,000 searches, with $5 of credit
   each month. It is prepaid: buy the smallest amount, and leave automatic top-up off if it is offered.
3. Make an API key.
4. Admin console, **Platform configuration**, **Credentials and keys**, **Live information on calls**: paste it into
   `brave_search_api_key`, then **Test**. The test is one real search, about half a rupee.
5. **Platform configuration**, **Live information on calls**, **Cost of one web lookup**: the price in rupees. At $5 for
   1,000 and ₹95 a dollar that is 0.4750. Use the rate your card is charged.

### Ask Brave these two questions in writing

To searchapi-support@brave.com (the address on their help page). Keep the answer.

> We run AI phone agents for small businesses in India. When a caller asks for a public fact, our server sends
> one query to LLM Context, and the agent says a one-sentence answer aloud. We do not store your results.
>
> 1. Section 3(c) asks that each End User is bound by a written agreement. Our customers, the businesses, are
>    bound by one. Is the person who phones a business an End User who must also be bound?
> 2. We keep the call's transcript, which includes the sentence our agent said. Is that sentence a Search Result
>    under section 3(b), or may we keep it?

Testing on your own account can go on meanwhile. Wait for the answers before switching it on for clients.

## 2. Weather: Open-Meteo

1. Open https://open-meteo.com/en/pricing and take **API Standard** (1 million calls a month). The free service is
   for non-commercial use only. Its price was not readable on the page on 20 Dec 2026; an older announcement says
   $29 a month. Check it at checkout before paying.
2. The key comes from them after payment. Paste it into `open_meteo_api_key`, beside the Brave key. There is no
   Test button for this one: their key travels in the address. A test call proves it.
3. **Weather plan, a month**: what they charge, in rupees.

Either company works without the other. With only one set up, the agent says it cannot check the rest.

## 3. Try it on your own phone

1. Calls must run on our own call loop, and the call loop must be on the same release as the API or a newer one.
2. **Live information on calls**, **Test lookups on chosen accounts**: choose an account you own.
3. In that account: the agent, **Actions**, **Live information**: switch it on.
4. Ring it. Ask for tomorrow's weather in a village, the gold rate today, and the date of the next festival. Then ask
   the price of something the business sells: that must come from the business, never the web.
5. The same page shows the lookups and their cost a moment later.

## 4. Before it is on for every client

1. Brave's two answers are in.
2. The privacy pages say it. The internal register has both companies
   (`docs/legal/SUBPROCESSOR-REGISTER.md`); the public page has no row for this use yet, and its words are yours
   to approve. Clients then get the 30 days' notice the data agreement promises.
3. The weather data's licence (CC BY 4.0) asks for a credit. A call cannot show one, so a public page must say:
   "Weather data by Open-Meteo.com (CC BY 4.0)". It names a company, so it is yours to approve as well.
4. Switch on **Clients have been told about lookups**, then **Look public facts up on calls**. Each owner still
   switches it on for each agent.

## Limits, all on the same page

| Setting | Starts at |
|---|---|
| Lookups on one call | 2 |
| Lookups for one client in a month | 300 |
| Longest a lookup may take | 1,500 milliseconds |
| Most to spend on web lookups in a month | ₹1,000, over every client |

The cost is ours and never reaches a client's bill or allowance. At the monthly limit every lookup stops, one
alarm is raised, and agents say they cannot check.

## When something is wrong

- **Agents say they cannot check.** Read the panel on top of the page: the limit, a missing key or price, or the
  engine. `public_lookup_source_refused` names the company that refused us: test its key, then its credit.
- **Stop it at once:** switch **Look public facts up on calls** off and empty the test accounts. The next call is
  not offered it.
