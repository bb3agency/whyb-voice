"use client";

/**
 * INTEGRATIONS USED ON CALLS: the business's shared set-ups, which of them an agent may use,
 * and the connected accounts behind them. What one campaign or line does differently is
 * `jobIntegrations.ts` (D-1178).
 *
 * Every type here comes off the generated `schema.d.ts`, never a hand-written mirror, so a
 * server change to the tool or credential shape surfaces as a `tsc` error rather than a
 * runtime surprise (the same doctrine as `integrations.ts` and `whatsappAlerts.ts`).
 *
 * Every switch is the SERVER's state, and a change reaches a live agent at once (D-700): this
 * module does not try to recompute "is it live".
 */

import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";

import { accountAction, withAccountCode } from "./accountCode";
import { apiRequest, type Session } from "./client";
import { goneIsDone } from "./gone";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type ActionsSettings = Schemas["ActionsSettingsOut"];
export type ActionTool = Schemas["ToolOut"];
export type ActionToolInput = Schemas["ToolFields"];
/** A saved set-up, with what the change did to the agents that use it. */
export type SetupSaved = Schemas["SetupSavedOut"];
/** Set up once for the business (D-1155). */
export type ActionSetup = Schemas["SetupOut"];
export type AgentRef = Schemas["AgentRef"];
export type CredentialUsage = Schemas["CredentialUsageOut"];
export type ActionParam = Schemas["ParamIn"];
export type IntegrationCredential = Schemas["CredentialOut"];
export type NewCredential = Schemas["CreateCredentialIn"];
export type TestResult = Schemas["TestActionOut"];
export type ConnectOut = Schemas["ConnectOut"];
export type ConnectionsStatus = Schemas["ConnectionsStatusOut"];
export type CredentialTest = Schemas["CredentialTestOut"];
export type ActionRun = Schemas["InvocationOut"];

/** The accounts a client connects by signing in to them, not by pasting a key. */
export type OAuthKind = "google_calendar" | "google_sheets" | "zoho_crm" | "hubspot";
export type SheetsPicker = Schemas["SheetsPickerOut"];
/** The free and taken times in one tab of the owner's sheet (D-1427). */
export type SheetTimes = Schemas["SheetTimesOut"];

/** A short-lived token and key for Google's file picker on the owner's own connection. */
export function openSheetsPicker(session: Session, credentialId: string): Promise<SheetsPicker> {
  return apiRequest<SheetsPicker>(
    session,
    `/v1/integrations/google-sheets/${encodeURIComponent(credentialId)}/picker`,
    { method: "POST" },
  );
}

/** A campaign or an inbound line. */
export interface JobRef {
  kind: "campaign" | "line";
  id: string;
}

export const actionKeys = {
  /** Every agent's actions: one set-up serves several, so a change to one page can change another. */
  all: (org: string) => ["actions", org] as const,
  agent: (org: string, agentId: string) => ["actions", org, agentId] as const,
  credentials: (org: string) => ["actions", "credentials", org] as const,
  connections: (org: string) => ["actions", "connections", org] as const,
  setups: (org: string) => ["actions", org, "setups"] as const,
  /** Every campaign's and line's own version: a shared change can reach any of them. */
  jobs: (org: string) => ["actions", org, "job"] as const,
  tabs: (org: string, credentialId: string, spreadsheetId: string) =>
    ["actions", "sheet-tabs", org, credentialId, spreadsheetId] as const,
  times: (org: string, credentialId: string, spreadsheetId: string, asked: string) =>
    ["actions", "sheet-times", org, credentialId, spreadsheetId, asked] as const,
  log: (org: string, agentId: string, toolId: string) =>
    ["actions", org, agentId, "log", toolId] as const,
};

const agentPath = (agentId: string) => `/v1/agents/${encodeURIComponent(agentId)}/actions`;
const CREDS_PATH = "/v1/integrations/credentials";

/** The master switch + every configured tool + whether calendar can be offered. `org:read`. */
export function useAgentActions(session: Session, agentId: string): UseQueryResult<ActionsSettings> {
  return useQuery({
    queryKey: actionKeys.agent(session.orgSlug, agentId),
    queryFn: () => apiRequest<ActionsSettings>(session, agentPath(agentId)),
  });
}

/** Connected accounts and saved keys — fingerprints only, never the secret. */
export function useCredentials(session: Session): UseQueryResult<IntegrationCredential[]> {
  return useQuery({
    queryKey: actionKeys.credentials(session.orgSlug),
    queryFn: () => apiRequest<IntegrationCredential[]>(session, CREDS_PATH),
  });
}

/** Which sign-in connections this deployment can offer, and where a sheet is shared. */
export function useConnectionsStatus(session: Session): UseQueryResult<ConnectionsStatus> {
  return useQuery({
    queryKey: actionKeys.connections(session.orgSlug),
    queryFn: () =>
      apiRequest<ConnectionsStatus>(session, "/v1/integrations/connections/status"),
  });
}

export function useCreateCredential(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewCredential) => {
      const confirmAction = accountAction(session, "create_credential");
      return withAccountCode(confirmAction, "Saving a key for your agent to use.", () =>
        apiRequest<IntegrationCredential>(session, CREDS_PATH, {
          method: "POST",
          body,
          confirmAction,
        }),
      );
    },
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: actionKeys.credentials(session.orgSlug) }),
  });
}

/** Put a new key in place of a saved one. Every action that uses it carries on with the new one. */
export function useReplaceCredential(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: Schemas["RotateCredentialIn"] & { id: string }) => {
      const confirmAction = `rotate_credential:${id}`;
      return withAccountCode(confirmAction, "Replacing a key your agent uses.", () =>
        apiRequest<IntegrationCredential>(session, `${CREDS_PATH}/${encodeURIComponent(id)}/rotate`, {
          method: "POST",
          body,
          confirmAction,
        }),
      );
    },
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: actionKeys.credentials(session.orgSlug) }),
  });
}

/** What an account coming or going changes: the actions that use it, and the destinations it
 *  writes, which say whether their account is there. */
function accountsChanged(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ["actions"] });
  void client.invalidateQueries({ queryKey: ["endpoints"] });
}

/**
 * Disconnect an account. Every action using it leaves the live agents at once and, if a
 * caller still reaches one, the agent says it cannot do that right now.
 */
export function useDeleteCredential(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (credentialId: string) =>
      goneIsDone(
        apiRequest<void>(session, `${CREDS_PATH}/${encodeURIComponent(credentialId)}`, {
          method: "DELETE",
        }),
      ),
    onSuccess: () => accountsChanged(client),
  });
}

/** Prove a connection works without sending anything to anyone. */
export function useTestCredential(session: Session) {
  return useMutation({
    mutationFn: (credentialId: string) =>
      apiRequest<CredentialTest>(
        session,
        `${CREDS_PATH}/${encodeURIComponent(credentialId)}/test`,
        { method: "POST" },
      ),
  });
}

/** Begin a sign-in connection — answers the consent page to open in a popup. */
export function useOAuthConnect(session: Session) {
  return useMutation({
    mutationFn: (kind: OAuthKind) =>
      apiRequest<ConnectOut>(session, `/v1/integrations/oauth/${kind}/connect`, {
        method: "GET",
      }),
  });
}

/** Finish a sign-in connection with what the provider handed back to our callback page. */
export function useOAuthComplete(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      kind,
      code,
      state,
      accountsServer,
      replaces = null,
    }: {
      kind: OAuthKind;
      code: string;
      state: string;
      accountsServer: string | null;
      /** Reconnect: the connection whose sign-in this renews, in place. */
      replaces?: string | null;
    }) =>
      apiRequest<IntegrationCredential>(session, `/v1/integrations/oauth/${kind}/callback`, {
        method: "POST",
        body: { code, state, accounts_server: accountsServer, replaces },
      }),
    // Every agent's actions too: a reconnected account is what had stopped them.
    onSuccess: () => accountsChanged(client),
  });
}

function putEnabled(session: Session, agentId: string, toolId: string, enabled: boolean) {
  return apiRequest<ActionTool>(session, `${agentPath(agentId)}/${encodeURIComponent(toolId)}/enabled`, {
    method: "PUT",
    body: { enabled },
  });
}

/** One integration as an agent holds it: a half it has already, or one it has yet to take. */
export interface AllowedHalf {
  toolId: string | null;
  setupId: string | null;
}

/**
 * Whether an agent may use an integration at all. Booking is two set-ups behind one switch, so
 * one submission covers both in turn, and its pending state and its refusal describe the
 * switch. The refetch is awaited: a mutation that settled before the list came back let the
 * switch spring back and be pressed again.
 */
export function useAllowIntegration(session: Session, agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ halves, allowed }: { key: string; halves: readonly AllowedHalf[]; allowed: boolean }) =>
      inTurn(halves, async ({ toolId, setupId }) => {
        if (toolId) await putEnabled(session, agentId, toolId, allowed);
        else if (allowed && setupId) await postUse(session, agentId, setupId);
      }),
    onSettled: () => client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) }),
  });
}

const SETUPS_PATH = "/v1/action-setups";
const setupPath = (setupId: string) => `${SETUPS_PATH}/${encodeURIComponent(setupId)}`;

/** One after another: booking is two set-ups, and its second half needs the first to have landed. */
async function inTurn<T, R>(items: readonly T[], act: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  for (const item of items) done.push(await act(item));
  return done;
}

function postUse(session: Session, agentId: string, setupId: string) {
  return apiRequest<ActionTool>(session, `${agentPath(agentId)}/use/${encodeURIComponent(setupId)}`, { method: "POST" });
}

/** Everything the business has set up for calls, once each. */
export function useActionSetups(session: Session): UseQueryResult<ActionSetup[]> {
  return useQuery({
    queryKey: actionKeys.setups(session.orgSlug),
    queryFn: () => apiRequest<ActionSetup[]>(session, SETUPS_PATH),
  });
}

/** Save the halves of one shared set-up: a new one where `id` is null, else a change to it. */
export function useSaveSetups(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (halves: readonly { id: string | null; body: ActionToolInput }[]) =>
      inTurn(halves, ({ id, body }) =>
        id
          ? apiRequest<SetupSaved>(session, setupPath(id), { method: "PUT", body })
          : apiRequest<ActionSetup>(session, SETUPS_PATH, { method: "POST", body }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) }),
  });
}

/** One more agent may use it. Every half of a job at once. */
export function useUseSetup(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, setupIds }: { agentId: string; setupIds: readonly string[] }) =>
      inTurn(setupIds, (id) => postUse(session, agentId, id)),
    onSettled: () => client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) }),
  });
}

/** "Use the shared one": this agent drops the settings it kept for itself. */
export function useUseShared(session: Session, agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (toolIds: readonly string[]) =>
      inTurn(toolIds, (id) =>
        apiRequest<ActionTool>(session, `${agentPath(agentId)}/${encodeURIComponent(id)}/use-shared`, {
          method: "POST",
        }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) }),
  });
}

/** Keep one of two set-ups that are exactly the same. */
export function useMergeSetups(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (pairs: readonly { setupId: string; into: string }[]) =>
      inTurn(pairs, ({ setupId, into }) =>
        apiRequest<ActionSetup>(session, `${setupPath(setupId)}/merge/${encodeURIComponent(into)}`, {
          method: "POST",
        }),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) }),
  });
}

/** A new spreadsheet in the connected Google account's own Drive. */
export function useCreateSpreadsheet(session: Session) {
  return useMutation({
    mutationFn: ({ credentialId, title, worksheet }: { credentialId: string; title: string; worksheet: string }) =>
      apiRequest<Schemas["SpreadsheetOut"]>(
        session,
        `/v1/integrations/google-sheets/${encodeURIComponent(credentialId)}/spreadsheets`,
        { method: "POST", body: { title, worksheet } },
      ),
  });
}

/** A new sheet of free times in the connected Google account's own Drive, with its times in it. */
export function useMakeTimesSheet(session: Session) {
  return useMutation({
    mutationFn: ({ credentialId, ...body }: Schemas["NewSheetOfTimesIn"] & { credentialId: string }) =>
      apiRequest<Schemas["NewSheetOfTimesOut"]>(
        session,
        `/v1/integrations/google-sheets/${encodeURIComponent(credentialId)}/times-sheets`,
        { method: "POST", body },
      ),
  });
}

/** The tabs of a spreadsheet the owner chose, so a tab is picked and never typed. */
export function useSheetTabs(
  session: Session,
  credentialId: string,
  spreadsheetId: string,
): UseQueryResult<Schemas["SheetTabsOut"]> {
  return useQuery({
    queryKey: actionKeys.tabs(session.orgSlug, credentialId, spreadsheetId),
    queryFn: () =>
      apiRequest<Schemas["SheetTabsOut"]>(
        session,
        `/v1/integrations/google-sheets/${encodeURIComponent(credentialId)}/spreadsheets/${encodeURIComponent(spreadsheetId)}/tabs`,
      ),
    enabled: Boolean(credentialId && spreadsheetId),
    retry: false,
  });
}

/** What that tab holds now: its headings, which column is which, and the times to come. `columns`
 *  are the headings the owner chose; an empty one is matched from the headings. */
export function useSheetTimes(
  session: Session,
  sheet: { credentialId: string; spreadsheetId: string; worksheet: string },
  columns: Readonly<Record<"day" | "time" | "name" | "phone", string>>,
): UseQueryResult<SheetTimes> {
  const asked = new URLSearchParams({ worksheet: sheet.worksheet });
  for (const [part, heading] of Object.entries(columns)) if (heading) asked.set(`${part}_heading`, heading);
  return useQuery({
    queryKey: actionKeys.times(session.orgSlug, sheet.credentialId, sheet.spreadsheetId, asked.toString()),
    queryFn: () =>
      apiRequest<SheetTimes>(
        session,
        `/v1/integrations/google-sheets/${encodeURIComponent(sheet.credentialId)}/spreadsheets/${encodeURIComponent(sheet.spreadsheetId)}/times?${asked.toString()}`,
      ),
    enabled: Boolean(sheet.credentialId && sheet.spreadsheetId && sheet.worksheet),
    // Another column of the same tab: what was read stays on screen until the new answer.
    placeholderData: (held, was) => (was?.queryKey[4] === sheet.spreadsheetId ? held : undefined),
    retry: false,
  });
}

/** One for every agent, new ones too, or stop giving it to new ones. */
export function useSetEveryAgent(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ setupIds, enabled }: { setupIds: readonly string[]; enabled: boolean }) => {
      const answers = await inTurn(setupIds, (id) =>
        apiRequest<Schemas["EveryAgentOut"]>(session, `${setupPath(id)}/every-agent`, {
          method: "PUT",
          body: { enabled },
        }),
      );
      const once = (names: string[]) => [...new Set(names)];
      return { has_own: once(answers.flatMap((a) => a.has_own)), left: once(answers.flatMap((a) => a.left)) };
    },
    onSettled: () => client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) }),
  });
}

/** Delete a set-up no agent has switched on. */
export function useDeleteSetup(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (setupIds: readonly string[]) =>
      inTurn(setupIds, (id) => goneIsDone(apiRequest<void>(session, setupPath(id), { method: "DELETE" }))),
    onSettled: () => client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) }),
  });
}

/** Which agents use each connected account: "Used by Varsha and Kiran", and what removing one stops. */
export function useCredentialUsage(session: Session): UseQueryResult<CredentialUsage[]> {
  return useQuery({
    queryKey: [...actionKeys.credentials(session.orgSlug), "usage"],
    queryFn: () => apiRequest<CredentialUsage[]>(session, `${CREDS_PATH}/usage`),
  });
}

/**
 * Run an action once with sample values. It executes the REAL external call — a WhatsApp
 * test really sends, a booking really books — so the screen must say so. A WhatsApp or
 * payment-link test goes only to one of the business's own numbers (`testPhone`). With `job`,
 * it runs as that campaign or line set it up.
 */
export function useTestAction(session: Session, agentId: string, job?: JobRef) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      toolId,
      values,
      testPhone,
    }: {
      toolId: string;
      values: Record<string, unknown>;
      testPhone: string | null;
    }) => {
      const body = { values, test_phone: testPhone };
      const held = job
        ? `/v1/job-integrations/${job.kind}/${encodeURIComponent(job.id)}/actions`
        : agentPath(agentId);
      return apiRequest<TestResult>(session, `${held}/${encodeURIComponent(toolId)}/test`, { method: "POST", body });
    },
    onSuccess: (_result, { toolId }) =>
      void client.invalidateQueries({
        queryKey: actionKeys.log(session.orgSlug, agentId, toolId),
      }),
  });
}

/** The most recent runs of one action: when, from where, and the outcome. */
export function useActionLog(
  session: Session,
  agentId: string,
  toolId: string,
  enabled: boolean,
): UseQueryResult<ActionRun[]> {
  return useQuery({
    queryKey: actionKeys.log(session.orgSlug, agentId, toolId),
    queryFn: () =>
      apiRequest<ActionRun[]>(
        session,
        `${agentPath(agentId)}/${encodeURIComponent(toolId)}/log`,
      ),
    enabled,
  });
}

export const PROVIDER_LABELS: Record<string, string> = {
  aisensy: "AiSensy",
  meta_cloud: "WhatsApp Cloud API",
  interakt: "Interakt",
  custom: "Other (your own API)",
  google: "Google Calendar",
  google_calendar: "Google Calendar",
  google_sheets: "Google Sheets",
  zoho: "Zoho CRM",
  zoho_crm: "Zoho CRM",
  hubspot: "HubSpot",
  razorpay: "Razorpay",
  sheet: "Google Sheet",
  api: "Your own API",
  custom_api: "Your own API key",
  leadsquared: "LeadSquared",
};

/** What an outcome code means, in the client's words, for the run log and test results. */
export const RUN_STATUS_LABELS: Record<string, string> = {
  delivered: "Message sent",
  link_sent: "Payment link sent",
  not_delivered: "Sent, but WhatsApp could not deliver it",
  booked: "Booked",
  checked: "Checked the free times",
  found: "Found",
  not_found: "Not found",
  row_added: "Row added",
  row_updated: "Row updated",
  crm_saved: "Saved to CRM",
  no_credential: "Account not connected",
  credential_unusable: "Account needs reconnecting",
  auth_failed: "Account refused the connection",
  auth_unavailable: "Account was busy, try again",
  not_opted_in: "Caller has not agreed to WhatsApp",
  consent_not_asked: "Caller was not asked about WhatsApp",
  caller_declined: "Caller said no to WhatsApp",
  reask_locked: "Caller said no recently, not asked again",
  blocked: "Number may not be contacted",
  slot_taken: "Slot already taken",
  no_such_time: "Not one of your times",
  no_name: "No name given",
  timeout: "Took too long",
  sheet_not_shared: "Sheet not chosen for WHYB Voice",
  trial_payment_links: "Not on a free trial",
  amount_outside_rules: "Amount outside your limits",
  link_not_sent: "Payment link made but not sent",
  link_not_created: "Payment link could not be made",
  booking_failed: "Booking did not go through",
  calendar_error: "Calendar could not be read",
  calendar_not_found: "Calendar was not found",
  calendar_read_only: "Calendar cannot be changed",
  crm_error: "CRM did not accept it",
  lookup_failed: "Look-up did not work",
  sheet_error: "Sheet could not be updated",
  sheet_tab_missing: "The tab is not in the sheet",
  sheet_column_missing: "A column is missing from the sheet",
  sheet_heading_missing: "A heading was not found in the sheet",
  sheet_read_only: "Sheet cannot be changed",
  sheet_times_too_many: "The tab has too many rows",
  sheet_too_large: "The sheet is too big to use",
  sheet_busy: "Sheet was busy, trying again",
  crm_busy: "CRM was busy, trying again",
  calendar_busy: "Another booking was being made",
  misconfigured: "Action set up incompletely",
  missing_template_value: "A message detail is missing",
  no_amount: "No amount given",
  no_recipient: "No one to send it to",
  no_call: "Only works during a call",
  no_caller_number: "Caller's number not known",
  no_start_time: "No time given",
  no_end_time: "No end time given",
  unreadable_time: "Time not understood",
  time_in_past: "That time has passed",
  outside_hours: "Outside your booking hours",
};

/** The one thing to do about an outcome the owner can fix, under its label. */
export const RUN_STATUS_NEXT: Record<string, string> = {
  no_credential: "Connect the account on Integrations, then choose it here.",
  credential_unusable: "Disconnect the account on Integrations and connect it again.",
  auth_failed: "Disconnect the account on Integrations and connect it again.",
  auth_unavailable: "Run the test again in a minute.",
  sheet_not_shared: "Choose the spreadsheet again in Google's file picker.",
  sheet_column_missing: "Add the column to row 1 of the sheet, spelled as here.",
  sheet_heading_missing: "Give the heading its name again in row 1, or choose the columns again.",
  sheet_read_only: "Let this Google account make changes to it, or choose another sheet.",
  sheet_times_too_many: "Move the days that are over to another tab.",
  sheet_tab_missing: "Name the tab in Google Sheets as it is here, or choose the tab again.",
  sheet_too_large: "Use a smaller sheet, or move older rows to another tab.",
  sheet_busy: "Run the test again in a minute.",
  crm_busy: "Run the test again in a minute.",
  calendar_busy: "Run the test again in a minute.",
  calendar_error: "Check the calendar ID, and that this Google account can edit it.",
  calendar_not_found: "Choose the calendar again.",
  calendar_read_only: "Let this Google account make changes to it, or choose another calendar.",
  booking_failed: "Check that this Google account can edit the calendar.",
  link_not_created: "Check your Razorpay keys on Integrations.",
  trial_payment_links: "Payment links work once your plan is paid.",
  amount_outside_rules: "Try an amount inside your limits, or change the limits.",
  outside_hours: "Try a time inside your booking hours.",
  time_in_past: "Try a time in the future.",
  unreadable_time: "Give the date and time as YYYY-MM-DDTHH:MM.",
  timeout: "It took too long to answer. Check the address answers quickly.",
  misconfigured: "Open Change and fill in what is missing.",
  no_caller_number: "Give a test number above.",
};

export const RUN_SOURCE_LABELS: Record<string, string> = {
  in_call: "On a call",
  background: "After the agent moved on",
  after_call: "After the call",
  test: "Test",
};
