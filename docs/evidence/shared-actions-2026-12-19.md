# One set of actions for every agent: research and recommendation (19 Dec 2026)

**Asked by the founder:** clients with several agents must not set up WhatsApp and the other
integrations again for each one. **Status: approved the same day with one change and
built as D-1155. The change: the Integrations page only connects accounts; choosing and changing actions is on each
agent's own page.**

## What is true today (read in the code at ea1511872)

- The ACCOUNT is connected once: `integration_credentials` belongs to the client, and any agent may use it.
- The ACTION is set up again for every agent: `action_tools.agent_id` is required, and the row holds the
  template, the calendar, hours, amounts and field mapping (`apps/api/actions/{models,schema}.py`).
- Removing an account sets `action_tools.credential_id` to NULL, so its actions are refused when used.
- An Inbound line can already leave out some of its agent's actions (`InboundLineActionsIn.off`).
- `MAX_TOOLS_PER_AGENT` is 100, far above every vendor's advice below.
- With no WhatsApp connected, the action's form shows typed template, language and phone number id boxes
  (`KindFields.tsx`, `MetaTemplateFields`); with one connected it already offers approved messages.

## What others do (pages read 19 Dec 2026; vendors' documentation, not measured results)

| Question | Found |
|---|---|
| Where a connection lives | Once for the workspace or team: Retell, Make, Zendesk, Vapi |
| Shared actions | ElevenLabs tools are workspace records an agent points at; Vapi tools are reused by several assistants |
| New agents | No agent platform read documents switching a connection on for new agents by itself |
| Override | Google Ad Manager marks inherited and overridden settings apart and offers "Clear override" |
| Reconnect | Zapier: reconnecting applies to everything using it. Make lists the scenarios that use a connection |
| Who uses it | Intercom has a "Used by" list; ElevenLabs calls its own list a minimum |
| Several accounts | Retell binds each tool to one connection; Google Calendar names a calendar for each event |
| How many tools | OpenAI: fewer than 20. Gemini: 10 to 20. Anthropic: accuracy falls past 30 to 50 |
| Risky actions | OWASP: the fewest tools needed, and a person approves high-impact ones |

Sources: docs.retellai.com/integrations/overview, help.make.com/connect-an-application,
elevenlabs.io/docs/eleven-agents/customization/tools/tool-configuration/editing-tools, docs.vapi.ai/tools,
help.zapier.com/hc/en-us/articles/8496290788109, support.google.com/admanager/answer/9697602,
intercom.com/help/en/articles/6298282, developers.openai.com/api/docs/guides/function-calling,
aistudio.google.com/docs/function-calling, platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool,
genai.owasp.org/llmrisk/llm062025-excessive-agency. Not read: Salesforce's help pages.

## Recommendation

1. An action belongs to the CLIENT and is set up once.
2. It is used by every agent (new ones too) or by the ones chosen. New agents getting it by themselves is our
   own choice; no platform read does it.
3. Anything that messages a customer or asks for money has no "every agent" choice: agents are ticked one by one.
4. One agent may differ. Only the changed settings are kept for it, marked "Only this agent", with "Use the shared one".
5. A broken account names the agents it stops; one reconnect repairs them all. Removing one in use lists them first.
6. A warning when an agent has more than 15 actions (our choice, inside the 10 to 20 advice).
7. An Inbound line keeps its own choice of which of its agent's actions are off.
8. Existing set-ups stay as they are: each becomes a shared action used only by the agent that has it. Two that
   are the same are offered for joining, never joined by themselves.

## Open before building

- Undoing a wrong edit for all agents at once (ElevenLabs warns that an edit applies everywhere).
- WhatsApp: Meta now separates a "Messaging account" (templates, billing) from a "WhatsApp account" (one number).
  Check our calls against developers.facebook.com before sharing templates between numbers.
- Order of merging with feat/client-whatsapp, which has the integrations screens open.
