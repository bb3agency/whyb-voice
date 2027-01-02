// Made-up sample data: Sri Clinic, Guntur. No real person, number or business.
// Scenarios: paying | trial | empty | staff | viewas | broken. The recorder sends the name in `x-ui-scenario`.
const G = require("./generate.cjs");
const F = require("./fixtures.json");
const { HAND, FIXTURE, ago, ahead, uuid, pick, phone, line, PEOPLE, STAFF, AGENTS, CLIENTS } = G;
const TENANT = uuid("tenant", 0);
const agentId = (i) => uuid("agent", i % 3);
const day = (n) => ago(24 * n).slice(0, 10);
const OUTCOMES = ["call_back_booked", "answered", "missed", "needs_you", "answered", "hung_up_early", "answered", "transferred"];
const STAGES = ["new", "contacted", "interested", "hot", "won", "lost"];

const OWNER = ["agents:read", "agents:write", "billing:read", "bookings:desk", "calls:place", "calls:read", "calls:read_raw", "copilot:use", "kb:write", "leads:dispatch", "leads:read", "leads:write", "org:manage", "org:read", "recordings:play", "wallet:read"];
const STAFF_PERMS = ["agents:read", "agents:write", "bookings:desk", "calls:read", "copilot:use", "leads:read", "leads:write", "org:read", "wallet:read"];
const ADMIN = [...OWNER, "copilot:admin", "admin:tenants", "admin:impersonate", "admin:operators", "ops:manage", "platform:config", "platform:secrets", "billing:comp"];

// ---- agents, calls, leads
const FIELDS = [
  { key: "reason", label: "Reason for the visit", type: "enum", required: true, enum_values: ["Dental check-up", "Eye test", "Health package", "Report"], reason: "So the desk knows which doctor to book" },
  { key: "preferred_day", label: "Preferred day", type: "date", required: false, enum_values: null, reason: "To offer the right slot" },
  { key: "new_patient", label: "New patient", type: "bool", required: false, enum_values: null, reason: "New patients come 15 minutes early" },
  { key: "area", label: "Area", type: "text", required: false, enum_values: null, reason: "To suggest the nearest branch" },
];
const AREAS = ["Arundelpet", "Brodipet", "Lakshmipuram", "Nallapadu", "Pattabhipuram"];
const dataOf = (i) => ({ reason: pick(FIELDS[0].enum_values, i), preferred_day: ahead(24 * (2 + (i % 5))).slice(0, 10), new_patient: i % 2 === 0, area: pick(AREAS, i) });
const agent = (i) => {
  const name = AGENTS[i % 3];
  const hello = [`Namaskaram, I am ${name}, the AI assistant at Sri Clinic. This call is recorded. How can I help?`, `Namaskaram, I am ${name}, an AI assistant calling from Sri Clinic. This call is recorded.`, `Namaskaram, ${name} here, the AI assistant at Sri Clinic, about your appointment. This call is recorded.`][i % 3];
  return { ...F.agentRow, id: agentId(i), name, direction: ["both", "outbound", "outbound"][i % 3], status: ["live", "live", "paused"][i % 3], purpose: ["support", "sales", "support"][i % 3], engine: "pipecat", opening_line: hello, first_words: hello, script_opening_line: hello, first_words_when_calling: hello, script_outbound_opening_line: hello, inbound_number_count: [2, 0, 0][i % 3], extraction_fields: FIELDS, reply_languages: ["te-IN", "en-IN"], language_primary: "te-IN", caller_memory_enabled: i === 0 };
};
HAND.AgentOut = (o, i) => ({ ...o, ...agent(i) });
HAND.AgentStatsOut = (o, i) => ({ ...o, agent_id: agentId(i), status: agent(i).status, calls_total: [86, 41, 23][i], calls_inbound: [80, 0, 0][i], calls_outbound: [6, 41, 23][i], calls_connected: [74, 27, 19][i], last_call_at: ago([1, 20, 68][i]), outcomes: { answered: [52, 18, 14][i], call_back_booked: [12, 6, 3][i], missed: [8, 11, 4][i], needs_you: [4, 2, 1][i] } });
HAND.AgentTodayOut = (o, i) => ({ agent_id: agentId(i), calls: [9, 4, 0][i], answered: [8, 2, 0][i], interested: [3, 1, 0][i] });
const SUMMARIES = ["Booked a dental check-up for Saturday morning.", "Asked about the fee for a root canal and wants it on WhatsApp.", "Nobody picked up.", "Wants to speak to the doctor about a report.", "Moved the eye test from Tuesday to Thursday.", "Hung up after the greeting.", "Asked for the clinic timings on Sunday.", "Put through to the front desk about a bill."];
const RESULTS = [["appointment_booked", "Appointment booked", "hot"], ["price_asked", "Asked the price", "interested"], [null, null, null], ["doctor_needed", "Needs the doctor", "contacted"], ["appointment_moved", "Appointment moved", "contacted"], [null, null, null], ["question_answered", "Question answered", "contacted"], ["billing_help", "Billing help", "contacted"]];
const CALLS = 32;
const call = (i) => {
  const k = i % 8, live = i === 0, missed = OUTCOMES[k] === "missed", inbound = i % 3 !== 1;
  const at = live ? ago(0.03) : ago(0.6 + i * 5.3), who = inbound ? 0 : 1 + (i % 2);
  return {
    id: uuid("call", i), agent_id: agentId(who), agent_name: AGENTS[who], direction: inbound ? "inbound" : "outbound", caller_e164: phone(i % 12), lead_id: uuid("lead", i % 12), lead_name: PEOPLE[i % 12], created_at: at, started_at: at,
    status: live ? "in_progress" : missed ? "no_answer" : "completed", live_state: live ? "live" : null, duration_s: live ? null : missed ? 0 : 48 + ((i * 37) % 260), outcome_tag: live ? null : OUTCOMES[k],
    summary: live ? null : SUMMARIES[k], headline: live ? null : SUMMARIES[k], summary_state: live ? "pending" : missed ? "empty" : "ready", sentiment: live || missed ? null : pick(["positive", "neutral", "negative"], i), credits_used_inr: live ? null : missed ? "0.00" : `${4 + (i % 9)}.50`,
    business_outcome: live ? null : RESULTS[k][0], business_outcome_label: live ? null : RESULTS[k][1], business_outcome_lead_status: live ? null : RESULTS[k][2], test_call: i === 14, follow_up_state: OUTCOMES[k] === "needs_you" ? "needs_you" : null,
    campaign: inbound ? null : { id: uuid("campaign", 0), name: "January health camp" }, inbound_line: inbound ? { id: uuid("line", 0), name: "Front desk" } : null,
    captured_preview: live || missed ? [] : [{ label: "Reason", value: dataOf(i).reason }, { label: "Area", value: dataOf(i).area }],
    callback: OUTCOMES[k] === "call_back_booked" && !live ? { id: uuid("callback", i % 6), due_at: ahead(5 + i), status: "scheduled", booked_by: "in_call", time_from: "caller", next_try_at: ahead(5 + i), blocked_reason: null, blocked_rule: null } : null,
  };
};
const turn = (idx, speaker, te, en, s) => ({ idx, speaker, text: te, text_en: en, lang: "te", likely_cut_off: false, play_from_ms: s * 1000, redacted: false, start_approximate: false, start_ms: s * 1000 });
HAND.CallSummaryOut = (o, i) => ({ ...o, played: null, ...call(i + 1) });
HAND.CallDetailOut = (o) => {
  const c = call(8);
  return {
    ...o, played: null, ...c, caller_id_hidden: false, has_recording: true, disclosure_played: true, language: "te-IN", forwarded_to_phone: false, forwarding_test: false, extraction: dataOf(8), extraction_valid: true, extraction_needs_review: {}, not_placed_reason: null, callback_requested: true,
    captured: FIELDS.map((f) => ({ key: f.key, label: f.label, type: f.type, value: dataOf(8)[f.key], core: false, current: true, source: "call", unlisted: null })),
    goal: { goal: "Book an appointment", reached: "yes", reason: "They agreed to Saturday at 10:30 am" }, next_step: "Keep the Saturday 10:30 am slot free.", next_step_by: "business", summary: "Booked a dental check-up for Saturday at 10:30 am and asked for a reminder the day before.", summary_local: "శనివారం ఉదయం 10:30 కి అపాయింట్‌మెంట్ బుక్ చేసుకున్నారు.", summary_language: "te-IN",
    transcript: [turn(0, "agent", "నమస్కారం, శ్రీ క్లినిక్.", "Namaskaram, Sri Clinic.", 0), turn(1, "caller", "పళ్ళ చెకప్ కావాలి.", "I need a dental check-up.", 5), turn(2, "agent", "శనివారం ఉదయం వీలవుతుందా?", "Would Saturday morning work?", 9), turn(3, "caller", "సరే, పదిన్నరకి.", "Yes, at half past ten.", 14), turn(4, "agent", "బుక్ చేశాను. ధన్యవాదాలు.", "It is booked. Thank you.", 19)],
    steps: ["Greet", "Find out the reason", "Offer a time", "Confirm"].map((name, j) => ({ step: j + 1, name, state: j === 1 ? "not_needed" : "reached", turn_idx: j })),
    moments: [{ at_ms: 5000, category: "details", importance: 2, kind: "field_captured", label: "Said why they called", precision: "exact", source: "derived", turn_idx: 1 }, { at_ms: 14000, category: "buying", importance: 3, kind: "booking_agreed", label: "Agreed to Saturday", precision: "exact", source: "model", turn_idx: 3 }],
    mistakes: [{ kind: "repeated_question", label: "Asked the same thing twice", instead: "Move on once the caller has answered.", fix: "in_script", turn_idx: 2 }], mistakes_shown: 1, translation_state: "ready",
    unclear_fields: [{ key: "area", kind: "unreadable", label: "Area", reason: "The caller's answer was not clear" }], signals: [{ kind: "lead_captured", occurred_at: c.started_at }],
  };
};
HAND.CapturedFieldOut = (o, i) => { const f = FIELDS[i % 4]; return { ...o, key: f.key, label: f.label, type: f.type, value: dataOf(i)[f.key], unlisted: null, current: true, source: "call", core: false }; };
const LEADS = 12;
const lead = (i) => ({
  id: uuid("lead", i), name: PEOPLE[i % 12], phone_e164: phone(i), status: STAGES[i % 6], status_set_by: i % 2 ? "person" : "system", source: pick(["inbound_call", "webhook", "campaign", "manual", "inbound_call", "outbound_call"], i), data: dataOf(i), call_count: 1 + (i % 4), is_repeat_caller: i % 4 > 0,
  created_at: ago(20 + i * 31), updated_at: ago(2 + i * 9), last_call_at: ago(2 + i * 9), first_call_id: uuid("call", i + 12), last_call_id: uuid("call", i), last_call_outcome: pick(OUTCOMES, i), last_call_headline: pick(SUMMARIES, i), last_call_business_outcome_label: pick(RESULTS, i)[1],
  next_callback_at: i % 3 === 0 ? ahead(6 + i) : null, next_step: pick(["Call back after 5 pm", "Send the price list", null, "Ask the doctor to call"], i), assigned_to: i % 3 === 1 ? uuid("user", 1) : null, assigned_to_name: i % 3 === 1 ? STAFF[1] : null, schema_version: 1,
});
// The server's own columns in its own order (`apps/api/crm/columns.py`); a request names the ones it wants.
const fixed = (list) => list.map(([key, label, type]) => ({ key, label, type, kind: "fixed" }));
const COLUMNS = [...fixed([["name", "Name", "text"], ["phone", "Phone", "text"], ["status", "Status", "enum"], ["owner", "Owner", "text"], ["source", "Source", "enum"], ["next_step", "Next step", "text"], ["last_call", "Last call", "text"]]), ...FIELDS.map((f) => ({ key: f.key, label: f.label, type: f.type, kind: "extraction" })), ...fixed([["calls", "Calls", "number"], ["created_at", "Created", "date"], ["updated_at", "Updated", "date"]])];
const leadColumns = (asked) => { const known = (asked || "").split(",").map((key) => COLUMNS.find((c) => c.key === key)).filter(Boolean); return known.length ? known : COLUMNS; };
HAND.LeadColumnOut = (o, i) => COLUMNS[i % COLUMNS.length];
HAND.LeadOut = (o, i) => ({ ...o, ...lead(i) });
HAND.LeadFacetsOut = () => ({ facets: [{ key: "reason", label: "Reason for the visit", values: FIELDS[0].enum_values.map((v, j) => ({ value: v, count: 5 - j })) }], omitted_field_count: 0 });
// The sample business is a clinic, and its screens speak its words (D-1334).
const CLINIC_STAGES = ["New", "Spoken to", "Wants a visit", "Booked", "Visited", "Not coming"];
const CLINIC_WORDS = { person: "patient", people: "patients", booking: "appointment", bookings: "appointments" };
HAND.OwnWordsOut = () => ({ ...CLINIC_WORDS, owner_set: [], suggested: CLINIC_WORDS, takes_bookings: true, arrived_is_won: true, stages: Object.fromEntries(STAGES.map((key, i) => [key, CLINIC_STAGES[i]])) });
HAND.AppointmentSettingsOut = (o) => ({ ...o, shown: true });
HAND.LeadStagesOut = () => ({ stages: STAGES.map((key, i) => ({ key, default_label: ["New", "Contacted", "Interested", "Hot", "Won", "Lost"][i], label: CLINIC_STAGES[i], named: i > 0 })) });
HAND.LeadNoteOut = (o, i) => ({ ...o, body: pick(["Prefers Saturday mornings.", "Asked for the female doctor.", "Daughter will come along."], i), author_name: pick(STAFF, i), edited_at: null, created_at: ago(5 + i * 20) });
HAND.LeadTimelineEventOut = (o, i) => ({ ...o, type: pick(["call", "status_changed", "note"], i), title: pick(["Call answered by Asha", "Moved to Interested", "Note added"], i), detail: pick(["Booked a dental check-up.", "From New", "Prefers Saturday mornings."], i), actor_kind: i ? "member" : "system", actor_name: i ? STAFF[0] : null, occurred_at: ago(3 + i * 26), moments: [], note: null, call_id: i ? null : uuid("call", 8) });
HAND.ExtractionField = (o, i) => ({ ...FIELDS[i % 4] });
HAND.LeadFieldsOut = (o) => ({ ...o, business_type: "clinic", business_type_label: "Clinic", need_key: "reason" });
HAND.ScheduledCallbackOut = (o, i) => ({ ...o, id: uuid("callback", i), agent_id: agentId(i % 2), phone_e164: phone(i), lead_id: i === 1 ? null : uuid("lead", i), name: i === 1 ? null : PEOPLE[i % 12], last_call_id: uuid("call", i), status: pick(["scheduled", "scheduled", "missed", "completed", "scheduled", "cancelled"], i), held: false, attempts: i % 3, requested_at: [0, 1, 4].includes(i % 6) ? ahead(4 + i * 5) : ago(i * 7), settled_at: pick([null, null, ago(12), ago(30), null, ago(40)], i), note: pick(["Wants the fee for a root canal", "After 5 pm only", null], i), explanation: pick(["Asha will call at this time.", "Ravi will call at this time.", "They did not pick up.", "They answered.", "Asha will call at this time.", "Cancelled by Kiran Kumar."], i), follow_up: null });

// ---- campaigns
const CAMPAIGNS = [["January health camp", "running"], ["Eye test reminders", "paused"], ["Dental offer follow-up", "completed"], ["New year greetings", "draft"], ["Report pick-up calls", "scheduled"]];
HAND.CampaignSummaryOut = (o, i) => ({ ...o, id: uuid("campaign", i), name: CAMPAIGNS[i % 5][0], status: CAMPAIGNS[i % 5][1], classification: "service", contacts: [240, 85, 120, 0, 60][i % 5], connected: [131, 40, 92, 0, 0][i % 5], created_at: ago(60 + i * 50), launched_at: i < 3 ? ago(40 + i * 50) : null, pause_reason: i === 1 ? "person" : null, launch_blockers: i === 3 ? 2 : i === 4 ? 0 : null, unconfirmed: i > 2, archived_at: null });
HAND.CampaignPageOut = (o) => ({ ...o, total: 5, archived_total: 1, status_counts: { running: 1, paused: 1, completed: 1, draft: 1, scheduled: 1 } });
HAND.ProgressOut = (o) => ({ ...o, ...F.progressFixture, id: uuid("campaign", 0), name: CAMPAIGNS[0][0], agent_id: agentId(1), agent_name: "Ravi", status: "running", launched_at: ago(40), contacts: { pending: 62, dialing: 1, connected: 131, no_answer: 44, failed: 1, dnc_blocked: 1 }, goal: "Book a seat at the January health camp", purpose: "Invite past patients to the health camp" });
HAND.WorkspaceOut = (o) => ({ ...o, ...F.workspaceFixture, campaign_id: uuid("campaign", 0), agent_id: agentId(1), status: "running", main_task: "Invite past patients to the health camp and book a seat.", script: F.agentScript.script });
HAND.CampaignResultsOut = (o) => ({ ...o, contacts: 240, outcomes: { connected: 131, no_answer: 34, busy: 8, voicemail: 2, failed: 1, do_not_call: 1, calling: 1, not_called: 62 }, tried: 177, pickup_rate: 0.74, calls: 214, connected_calls: 138, people_answered: 131, average_call_s: 96, talk_seconds: 13248, outcome_tags: { answered: 84, call_back_booked: 27, needs_you: 6, hung_up_early: 14, missed: 45 }, sentiment: { positive: 70, neutral: 49, negative: 12 }, leads: 41, hot_leads: 9, interested_leads: 22, opt_outs: 1, credits_spent_inr: "1012.50", business_outcomes_unset: 12 });
HAND.ContactResultOut = (o, i) => ({ ...o, name: PEOPLE[i % 12], phone_e164: phone(i), attempts: 1 + (i % 3), included: true, business_outcome_label: pick(RESULTS, i)[1], goal_reached: pick(["yes", "no", "unclear"], i), last_attempt_at: ago(4 + i), next_attempt_at: null, waiting_until: null, waiting_reason: null, will_retry: false });
HAND.CampaignLeadOut = (o, i) => ({ ...o, name: PEOPLE[i], status: STAGES[i % 6] });

// ---- numbers, inbound
HAND.NumberOut = (o, i) => ({ ...o, id: uuid("number", i), e164: line(i), agent_id: i < 2 ? agentId(0) : agentId(1), inbound_line_id: i < 2 ? uuid("line", i) : null, inbound_line_name: ["Front desk", "Dental branch", null][i], direction: ["both", "inbound", "outbound"][i], series: "standard", dlt_status: "registered", activated: true, answerable: i < 2, held: false, places_calls: i !== 1, releasable: i === 2, release_at: null, inr_per_month: "500.00", supplied_by_us: true });
HAND.TenantNumberCostOut = (o, i) => ({ ...o, e164: line(i), agent_id: agentId(i % 2), agent_name: AGENTS[i % 2], provider: "plivo", held_by: "Plivo", line_name: ["Front desk", "Dental branch", null][i], dlt_status: "registered", monthly_rental_usd: "3.00", answers: i < 2, usable_now: true, engine_linked: true, engine_owned: true, released: false, silent_reason: null, rent_currency: "USD" });
HAND.InboundLineOut = (o, i) => ({ ...o, id: uuid("line", i), name: ["Front desk", "Dental branch", "Night line"][i], agent_id: agentId(0), agent_name: "Asha", live: i < 2, awaits_put_live: false, main_task: ["Answer questions and book appointments", "Book dental visits", "Take messages after 9 pm"][i], numbers: i < 2 ? [{ id: uuid("number", i), e164: line(i) }] : [], script: F.agentScript.script, proposal: null, call_languages: ["te-IN", "en-IN"], actions_off: [], published_at: i < 2 ? ago(200) : null });
HAND.LineTodayOut = (o, i) => ({ line_id: uuid("line", i), answered: [7, 2, 0][i], missed: [1, 0, 0][i], call_back: [1, 1, 0][i], waiting: [1, 0, 0][i] });
HAND.LineCallOut = (o, i) => { const c = call(1 + i); return { id: c.id, status: c.status, outcome_tag: c.outcome_tag, started_at: c.started_at, duration_s: c.duration_s }; };
HAND.PhoneServiceOut = () => ({ state: "answering", since: ago(400) });

// ---- people, work
HAND.MeOut = (o, i, ctx) => ({
  ...o, realm: ctx.scenario === "viewas" ? "admin" : "client", role: ctx.scenario === "staff" ? "staff" : ctx.scenario === "viewas" ? "superadmin" : "owner", permissions: ctx.scenario === "staff" ? STAFF_PERMS : ctx.scenario === "viewas" ? ADMIN : OWNER, impersonating: ctx.scenario === "viewas", withheld_acts: [],
  name: ctx.scenario === "staff" ? STAFF[1] : STAFF[0], email: ctx.scenario === "staff" ? "kiran@sri-clinic.example.com" : "owner@sri-clinic.example.com", phone: "+919000000001", user_id: uuid("user", 0), organization: { id: TENANT, name: "Sri Clinic", slug: "sri-clinic", status: "active", vertical_template: "clinic" },
});
HAND.AdminMeOut = (o) => ({ ...o, role: "superadmin", permissions: ADMIN, email: "operator.one@example.com" });
HAND.SessionOut = (o, i, ctx) => ({ realm: /\/admin\//.test(ctx.path) ? "admin" : "client", subject_id: uuid("user", 0), mfa_complete: true, email_verified: true, idle_timeout_seconds: 36000, stay_signed_in: true });
const member = (i) => ({ name: STAFF[i % 3], email: ["owner", "kiran", "swathi"][i % 3] + "@sri-clinic.example.com", role: i ? "staff" : "owner", joined_at: ago(900 + i * 300) });
for (const n of ["MemberOut", "TeamMemberOut", "MemberContactOut"]) HAND[n] = (o, i) => { const m = member(i); for (const k of Object.keys(m)) if (k in o) o[k] = m[k]; if ("id" in o) o.id = uuid("user", i); if ("user_id" in o) o.user_id = uuid("user", i); if ("deactivated" in o) o.deactivated = false; return o; };
for (const n of ["InvitationOut", "PendingInviteOut"]) HAND[n] = (o, i) => ({ ...o, email: `new.person${i + 1}@sri-clinic.example.com`, role: "staff", expires_at: ahead(60 + i * 24), invited_at: ago(20 + i * 9) });
HAND.OperatorOut = (o, i) => ({ ...o, name: ["Operator one", "Operator two", "Operator three"][i], email: `operator.${["one", "two", "three"][i]}@example.com`, role: i ? "operator" : "superadmin", activated: i < 2 });
HAND.AttentionOut = (o) => ({ ...o, total: 3, counts: { call_needs_you: 1, lead_hot: 1, delivery_failed: 1 } });
const ATT = [["call_needs_you", "Arjun Mehta wants to speak to the doctor", "Called 2 hours ago about a report", "calls/" + uuid("call", 3)], ["lead_hot", "Rohit Singh is ready to book", "Asked for Saturday morning", "leads/" + uuid("lead", 3)], ["delivery_failed", "Clinic calendar did not get an update", "Tried 3 times since 9:00 am", "integrations"]];
HAND.AttentionItemOut = (o, i) => ({ ...o, id: `attention-${i}`, kind: ATT[i][0], title: ATT[i][1], detail: ATT[i][2], href: "/" + ATT[i][3], rule: null, occurred_at: ago(2 + i * 5) });
HAND.NotificationFeedOut = (o) => ({ ...o, unread: 2, attention_total: 3, seen_through: ago(10) });
HAND.NotificationOut = (o, i) => ({ ...o, id: `notification-${i}`, source: ["attention", "campaign", "milestone"][i], kind: ["call_needs_you", "campaign_finished", "calls_100"][i], title: [ATT[0][1], "Dental offer follow-up has finished", "Asha has answered 100 calls"][i], detail: [ATT[0][2], "92 of 120 people answered", null][i], tone: ["warning", "success", "info"][i], unread: i < 2, href: "/attention", link_label: "Open", occurred_at: ago(2 + i * 8) });
for (const n of ["AnnouncementOut", "AnnouncementAdminOut"]) HAND[n] = (o, i) => ({ ...o, message: ["Calls may connect a little slower on Sunday between 2 and 4 am.", "New: pause a campaign from your phone.", "The price list changes on 1 January."][i], tone: ["info", "success", "warning"][i], link_label: null, link_url: null, ends_at: ahead(90), starts_at: ago(8 + i * 40), ...("state" in o ? { state: ["showing", "finished", "scheduled"][i], ended_at: null, target_tenant_id: null, target_tenant_name: null } : {}) });
HAND.AnnouncementListOut = (o) => ({ items: o.items.slice(0, 1) });

// ---- figures
const dayCalls = (i) => [18, 22, 15, 9, 24, 27, 13][((i % 7) + 7) % 7];
HAND.DashboardDayOut = (o, i) => ({ ist_date: day(6 - i), total: dayCalls(i), completed: dayCalls(i) - 4, failed: 1, no_answer: i === 6 ? 2 : 3, in_flight: i === 6 ? 1 : 0 });
const week = (ctx, name) => Array.from({ length: 7 }, (_, i) => HAND[name]({}, i, ctx));
HAND.DashboardOut = (o, i, ctx) => ({ ...o, calls_today: 13, calls_7d: 128, calls_prev_7d: 109, calls_connected_7d: 101, calls_not_connected_7d: 27, leads_new_7d: 34, leads_new_prev_7d: 29, hot_leads_open: 6, avg_duration_s_7d: 142, after_hours_captured_7d: 17, after_hours_basis: "business_hours", minutes_used_month: "412.5", daily_7d: week(ctx, "DashboardDayOut"), outcome_split: { answered: 62, call_back_booked: 21, needs_you: 7, transferred: 5, hung_up_early: 6, missed: 27 }, sentiment_split: { positive: 58, neutral: 35, negative: 8 } });
HAND.RangeOut = (o) => ({ ...o, days: 7, from_date: day(6), to_date: day(0), timezone: "Asia/Kolkata" });
HAND.TimelineDayOut = (o, i) => ({ ist_date: day(6 - (i % 7)), calls: dayCalls(i), answered: dayCalls(i) - 4, leads: 3 + (i % 4) });
HAND.TimelineOut = (o, i, ctx) => ({ ...o, calls: 128, answered: 100, leads: 34, days: week(ctx, "TimelineDayOut") });
HAND.SummaryRowOut = (o, i) => ({ from_date: day(6 - i), to_date: day(6 - i), calls: dayCalls(i), answered: dayCalls(i) - 4, running: 0, leads: 3 + (i % 4), spent_inr: `${dayCalls(i) * 7}.50` });
HAND.ForecastOut = (o) => ({ ...o, weeks: 8, sure_pct: 80, month: "2027-01-01", calls: { low: 470, high: 620 }, calls_withheld: null, leads: { low: 110, high: 160 }, leads_withheld: null, spent_inr: { low: "3200", high: "4300" }, spend_withheld: null });
HAND.CallResultsOut = (o) => ({ ...o, calls: 128, spoke: 100, missed: 28, outcome_split: { answered: 52, call_back_booked: 21, needs_you: 9, hung_up_early: 18, missed: 28 }, sentiment_split: { positive: 48, neutral: 41, negative: 11 }, after_hours: 12, after_hours_basis: "business_hours" });
HAND.SummaryOut = (o, i, ctx) => ({ ...o, bucket: "day", calls: 128, answered: 100, running: 0, leads: 34, spent_inr: ctx.scenario === "staff" ? null : "899.50", spend_withheld: ctx.scenario === "staff" ? "no_billing_access" : null, rows: week(ctx, "SummaryRowOut") });
HAND.HeatmapOut = (o) => { const cells = []; for (let weekday = 0; weekday < 7; weekday++) for (let hour = 9; hour < 20; hour++) cells.push({ weekday, hour, count: (weekday * 3 + hour * 5) % 9 }); return { ...o, metric: "calls", cells, max_count: 8, total: cells.reduce((n, c) => n + c.count, 0) }; };
const STATS = [["calls", "128", "109", "17.4"], ["answered", "101", "88", "14.8"], ["answer_rate_pct", "78.9", "80.7", "-2.2"], ["leads", "34", "29", "17.2"], ["hot_leads", "6", "4", "50.0"], ["avg_duration_s", "142", "131", "8.4"], ["talk_minutes", "239.0", "192.0", "24.5"], ["interested_rate_pct", "31.0", "28.0", "10.7"], ["spent_inr", "899.50", "810.00", "11.0"]];
HAND.StatsOut = (o, i, ctx) => ({ ...o, spend_withheld: ctx.scenario === "staff" ? "no_billing_access" : null, metrics: STATS.map(([key, value, previous, change_pct]) => ({ key, value: key === "spent_inr" && ctx.scenario === "staff" ? null : value, previous, change_pct, higher_is_better: key !== "spent_inr" })) });
HAND.PerformanceOutcomeOut = (o, i) => { const r = RESULTS.filter((x) => x[0])[i]; return { key: r[0], calls: 90 - i * 12, source: "business" }; };
HAND.PerformanceOut = (o) => ({ ...o, days: 30, inbound: 342, outbound: 168, avg_duration_s: 142, connect_rate_pct: 79, qualify_rate_pct: 31, busiest_hours_ist: [10, 11, 18], funnel: { calls: 510, connected: 403, qualified: 125 }, outcomes: { answered: 250, call_back_booked: 84, needs_you: 28, transferred: 20, hung_up_early: 21, missed: 107 } });
HAND.CallGroupOut = (o, i) => ({ ...o, key: `group-${i}`, label: PEOPLE[i], number_tail: String(1010 + i), calls: 5 - i, answered: 4 - i, latest_at: ago(3 + i * 12), latest_business_outcome_label: pick(RESULTS, i)[1], latest_outcome: OUTCOMES[i], latest_status: "completed" });
HAND.DurationsOut = (o) => ({ ...o, bin_s: 60, bin_edges_s: [0, 60, 120, 180, 240], group_by: "agent", other_calls: 0, groups: AGENTS.map((label, i) => ({ key: agentId(i), label, calls: [61, 27, 13][i], counts: [[12, 20, 15, 8, 6], [9, 10, 5, 2, 1], [4, 5, 2, 1, 1]][i], median_s: [128, 96, 88][i], p90_s: [260, 190, 170][i], outcome_source: null })) });

// ---- money
const onTrial = (ctx) => ctx.scenario === "trial" || ctx.scenario === "empty";
const NEW = (ctx) => ctx.scenario === "empty";
const trialBlock = { active: true, status: "active", days: 7, started_at: ago(50), ends_at: ahead(118), days_remaining: 5, ended_at: null, test_calls_only: false, free_minutes: 20, minutes_left: 14 };
// Every pack has one price a minute (D-1182), so any pack gives it.
const minutesFor = (inr) => F.prepaidWallet.minutes_left.map((m) => ({ ...m, minutes: Math.floor(inr / Number(F.RATE_CARD.packs[0][`${m.voice_tier}_inr_per_min`])) }));
// The coming change is made up, to show its notice: one new price for every pack.
const NEXT_PRICE = { clear: 5, studio: 6.5 };
const nextPack = (k) => ({ ...k, clear_inr_per_min: NEXT_PRICE.clear.toFixed(4), studio_inr_per_min: NEXT_PRICE.studio.toFixed(4), effective_rate_inr_per_min: NEXT_PRICE.clear.toFixed(4),
  clear_minutes: Math.floor(k.total_credits / NEXT_PRICE.clear), talk_time_minutes: Math.floor(k.total_credits / NEXT_PRICE.clear), studio_minutes: Math.floor(k.total_credits / NEXT_PRICE.studio) });
HAND.VoiceTierCompareOut = (o, i) => { const v = i % 2 ? "studio" : "clear", price = String(F.RATE_CARD.packs[0][`${v}_inr_per_min`]), used = [212, 46][i % 2];
  return { ...o, tier: v, label: v === "clear" ? "Clear" : "Studio", offered: true, your_inr_per_min: price, from_inr_per_min: price, to_inr_per_min: price, minutes_this_month: `${used}.0`,
    charged_this_month_inr: (used * price).toFixed(2), minutes_left: Math.floor(3240 / price), best_for: v === "clear" ? "Everyday calls" : "Calls where the voice matters most",
    includes: v === "clear" ? ["Telugu, Hindi and English", "The same agents and knowledge"] : ["A more natural voice", "Telugu, Hindi and English"] }; };
HAND.RateCardChangeOut = (o) => ({ ...o, packs: F.RATE_CARD.packs.map(nextPack) });
HAND.WalletOut = (o, i, ctx) => ({ ...o, ...F.prepaidWallet, minutes_left: minutesFor(3240), tenant_id: TENANT, balance_inr: onTrial(ctx) ? "0.00" : "3240.00", paid_inr: onTrial(ctx) ? "0.00" : "12100.00", granted_inr: "100.00", low_balance_alert_chosen: true, payment_disputed: false, trial: onTrial(ctx) ? trialBlock : null, ...(onTrial(ctx) ? { minutes_left: null, runway: { ...F.prepaidWallet.runway, basis: "no_history", days: null, daily_burn_inr: null } } : {}) });
HAND.TrialPanelOut = (o, i, ctx) => ({ ...o, on_trial: onTrial(ctx), status: onTrial(ctx) ? "active" : null, can_call: true, blocked_reason: null, blocked_rule: null, answering_locked_reason: null, calls_today: ctx.scenario === "trial" ? 2 : 0, daily_cap: 20, days_remaining: onTrial(ctx) ? 5 : null, ends_at: onTrial(ctx) ? ahead(118) : null, free_minutes: onTrial(ctx) ? 20 : null, minutes_left: NEW(ctx) ? 20 : onTrial(ctx) ? 14 : null, minutes_used: ctx.scenario === "trial" ? 6 : 0, max_call_seconds: 300, needs_number: false, paid_test_calls: !onTrial(ctx), pledge_accepted: true, shared_line: onTrial(ctx) });
HAND.UsageTrialOut = (o, i, ctx) => ({ active: onTrial(ctx), days_remaining: onTrial(ctx) ? 5 : null, ends_at: onTrial(ctx) ? ahead(118) : null });
const LEDGER = [["Calls on 13 Dec", "-96.50", "3240.00", "call_usage"], ["Credit added", "2000.00", "3336.50", "topup"], ["Phone number, December", "-500.00", "1336.50", "number_rental"], ["Calls on 12 Dec", "-118.00", "1836.50", "call_usage"], ["Pip questions", "-12.00", "1954.50", "ai_assist"]];
for (const n of ["WalletEntryOut", "LedgerEntryOut"]) HAND[n] = (o, i) => { const e = LEDGER[i % 5]; return { ...o, ...("label" in o ? { label: e[0] } : {}), delta_inr: e[1], balance_after_inr: e[2], reason: e[3], ref: null, occurred_at: ago(10 + i * 20), ...("payment_ref" in o ? { payment_ref: i === 1 ? "pay_demo0001" : null } : {}) }; };
HAND.WalletPaymentOut = (o, i) => ({ payment_ref: `pay_demo000${i + 1}`, credited_inr: ["2000.00", "5000.00", "5100.00"][i], entries: 1, first_at: ago(30 + i * 400) });
HAND.TopUpAttemptOut = (o, i) => ({ ...o, amount_inr: ["2000.00", "5000.00", "1000.00"][i], outcome: ["credited", "credited", "failed"][i], receipt: `demo-${i + 1}`, pack_id: null, started_at: ago(30 + i * 100) });
HAND.TopUpCapabilityOut = () => ({ online_payments_available: true, provider_orders_available: true, min_topup_inr: "500.00", max_topup_inr: "50000.00" });
HAND.PlatformFeeOut = (o) => ({ ...o, enabled: true, amount_inr: "999.00", outbound_paused: false, grace_days: 7, exemption: null });
HAND.AdminPlatformFeeOut = (o) => ({ ...HAND.PlatformFeeOut(o), waiver: null });
HAND.FeeChargeOut = (o, i) => ({ ...o, amount_inr: "999.00", period: ["2026-12", "2026-11", "2026-10"][i], status: "paid", paid_at: ago(300 + i * 700), issued_at: ago(310 + i * 700), payment_method: "credits", grace_ends_at: ago(150 + i * 700) });
HAND.StatementSummaryOut = (o, i) => ({ ...o, month: ["2026-11", "2026-10", "2026-09"][i], invoice_number: `DEMO-2026-${11 - i}`, calls: 480 - i * 60, minutes_used: `${980 - i * 130}.0`, total_inr: `${6200 - i * 700}.00`, wallet_spent_inr: `${6200 - i * 700}.00`, credit_added_inr: "5000.00", credit_expired_inr: "0.00", closed: true, document_type: "statement" });
HAND.SpendDayOut = (o, i) => ({ date: day(6 - (i % 7)), calls_inr: `${dayCalls(i) * 7}.50`, ai_assist_inr: `${i}.00`, number_rental_inr: "0.00", adjustments_inr: "0.00", spent_inr: `${dayCalls(i) * 7 + i}.50` });
HAND.SpendSeriesOut = (o, i, ctx) => ({ ...o, from_date: day(6), to_date: day(0), days: week(ctx, "SpendDayOut"), by_agent: AGENTS.map((agent_name, j) => ({ agent_id: agentId(j), agent_name, calls_inr: ["612.00", "201.50", "86.00"][j] })) });
HAND.InvoiceLineItemOut = (o, i) => ({ description: ["Calls, Clear voice", "Calls, Studio voice", "Phone numbers"][i], qty: ["820.0", "160.0", "2"][i], unit_inr: ["4.50", "6.00", "500.00"][i], amount_inr: ["3690.00", "960.00", "1000.00"][i], sac: "998599" });
HAND.AutoRechargeOut = (o) => ({ ...o, enabled: true, amount_inr: "2000.00", threshold_inr: "500.00", monthly_cap_inr: "10000.00", month_charged_inr: "2000.00", mandate_status: "active", mandate_method: "upi", mandate_max_inr: "5000.00", max_debit_inr: "5000.00", pending_charge_inr: null, consecutive_failures: 0 });
HAND.LiveRateOut = () => ({ calls: 1, inr_per_min: "4.50" });

// ---- set up, records
HAND.GoLiveOut = (o, i, ctx) => onTrial(ctx)
  ? { ...o, due: true, dismissed_at: null, finished_at: null, owed_at: null, current: "verify", verify: "todo", number: "locked", numbers: 0, live_agents: 0, live_lines: 0, agreements: "todo", pledge: "todo", switch_on: "todo" }
  : { ...o, due: false, dismissed_at: null, finished_at: ago(800), owed_at: null, current: "done", verify: "done", number: "done", numbers: 3, live_agents: 2, live_lines: 2, agreements: "done", pledge: "done", switch_on: "done" };
HAND.FirstRunOut = (o, i, ctx) => ({ ...o, due: NEW(ctx), dismissed_at: null, finished_at: NEW(ctx) ? null : ago(2000), agent_id: NEW(ctx) ? null : agentId(0), brief: NEW(ctx) ? null : "Dental and eye clinic in Guntur, open 9 to 7.", line_id: NEW(ctx) ? null : uuid("line", 0), campaign_id: null, jobs: NEW(ctx) ? [] : ["answer_calls"], language_primary: NEW(ctx) ? null : "te-IN", languages_extra: [], documents: [], recordings_left: 5, documents_left: 5, build: { status: NEW(ctx) ? "idle" : "done", builds_left: 3, disclosure: null, steps: [] }, questions: { status: "idle", disclosure: null, items: [] }, default_agent: { name: "Asha", gender: "female", voice_id: "demo-voice-1" } });
HAND.LegalReadinessOut = () => ({ ...F.LEGAL_READY });
HAND.CopilotConsentOut = (o) => ({ ...o, status: "accepted", accepted_at: ago(500), withdrawn_at: null, can_accept: false, can_withdraw: true });
HAND.ClientMaintenanceOut = () => ({ state: "none", starts_at: null, ends_at: null, reason: null });
HAND.PinPageOut = (o) => ({ ...o, max_pins: 8, pins: o.pins.slice(0, 2).map((p, i) => ({ ...p, id: `pin-${i}`, title: ["Calls this week", "Calls by day"][i], position: i })) });
const weekDays = Array.from({ length: 7 }, (_, i) => day(6 - i));
HAND.PinCardOut = (o) => ({ pin: { ...o.pin, id: "pin-0", title: "Calls this week", position: 0 }, refused: null, spec: { ...o.spec, title: "Calls this week", kind: "bar", unit: "calls", columns: [{ ...o.spec?.columns?.[0], key: "day", label: "Day" }, { ...o.spec?.columns?.[1], key: "calls", label: "Calls" }], rows: weekDays.map((d, i) => [d, String(dayCalls(i))]), series: [{ ...o.spec?.series?.[0], key: "calls", label: "Calls", values: weekDays.map((_, i) => String(dayCalls(i))) }], x: { ...o.spec?.x, label: "Day", labels: weekDays }, window_from: day(6), window_to: day(0), counted: "Calls", total: "128", shown: 7, of: 7 } });
HAND.KnowledgeGapOut = (o, i) => ({ ...o, agent_id: agentId(0), agent_name: "Asha", topic_label: ["Sunday timings", "Insurance", "Parking"][i], topic_key: `topic-${i}`, example_question: ["Are you open on Sunday?", "Do you accept insurance?", "Is there parking?"][i], example_answer: "I will check and let you know.", status: ["open", "open", "taught"][i], call_count: 4 - i, occurrence_count: 5 - i, resolution: null, resolved_at: null });
for (const n of ["SourceOut", "UploadOut", "KnownItemOut"]) HAND[n] = (o, i) => ({
  ...o, name: ["Price list", "Doctors and timings", "Clinic website"][i], ...("status" in o ? { status: "ready", is_active: true, kind: "text" } : {}),
  ...("ingest_status" in o ? { ingest_status: "ready", read_state: "read", review_state: "approved", source_kind: ["pdf", "text", "url"][i], text_provenance: "file", filename: i ? null : "price-list.pdf", page_count: i ? null : 3, source_url: i === 2 ? "https://example.com/sri-clinic" : null, is_live: true, reaches_agents: true, ingest_detail: null, read_detail: null, change_detected_at: null, call_instructions: [] } : {}),
  ...("state" in o ? { state: "live", kind: ["file", "note", "website"][i], url: null } : {}),
});
for (const n of ["DncEntryOut", "GlobalEntryOut"]) HAND[n] = (o, i) => ({ ...o, phone_e164: phone(60 + i), scope: n === "DncEntryOut" ? "tenant" : "global", source: ["asked_on_call", "added_by_hand", "imported"][i], removable: true, ...("restorable" in o ? { restorable: i === 0 } : {}), added_at: ago(30 + i * 90) });
HAND.ActivityEntryOut = (o, i) => ({ ...o, action: ["agent.published", "member.invited", "campaign.launched"][i], actor_label: STAFF[i], actor_type: "user", object_type: ["agent", "member", "campaign"][i], at: ago(4 + i * 20) });
HAND.CallNotesOut = (o) => ({ ...o, total: 3 });
HAND.ClientAccountOut = (o, i) => ({ ...o, name: CLIENTS[i], slug: ["sri-clinic", "godavari-motors", "vidya-degree-college"][i], role: i ? "staff" : "owner" });
HAND.SignInOptionsOut = () => ({ google: true, self_serve_signup: true });

// ---- operator console
const SLUGS = ["sri-clinic", "godavari-motors", "vidya-degree-college", "amaravati-homes", "kaveri-dental-care"];
const TYPES = ["clinic", "automobile", "education", "real_estate", "clinic"];
for (const n of ["TenantSummary", "ClientHealthOut", "HeldTenantOut", "KycReviewItem", "ClientFilingOut", "UnfinishedOnboardingOut", "FleetTenantOut", "QaQueueClient", "OpenCallLineRequestOut", "FleetUndecidableOut", "TenantProfileOut"])
  HAND[n] = (o, i) => ({ ...o, name: CLIENTS[i % 5], ...("tenant_id" in o ? { tenant_id: uuid("tenant", i) } : {}), ...("slug" in o ? { slug: SLUGS[i % 5] } : {}), ...("status" in o ? { status: n === "KycReviewItem" ? "submitted" : "active" } : {}), ...("plan_tier" in o ? { plan_tier: "prepaid" } : {}), ...("vertical_template" in o ? { vertical_template: TYPES[i % 5] } : {}) });
const named = { ...HAND };
HAND.TenantSummary = (o, i) => ({ ...named.TenantSummary(o, i), id: uuid("tenant", i), calls_7d: [128, 64, 212, 0, 31][i % 5], leads: [214, 80, 460, 3, 55][i % 5], live_agents: [2, 1, 3, 0, 1][i % 5], credit_inr: ["3240.00", "210.00", "9800.00", "0.00", "1450.00"][i % 5], credit_unpacked_inr: "0.00", holds: i === 3 ? ["kyc_missing"] : [], capped: false, last_call_at: i === 3 ? null : ago(1 + i * 7), minutes_left: [{ voice_tier: "clear", label: "Clear", minutes: 720 - i * 130 }, { voice_tier: "studio", label: "Studio", minutes: 540 - i * 100 }] });
HAND.HeldTenantOut = (o, i) => ({ ...named.HeldTenantOut(o, i), holds: [["kyc_missing"], ["kyc_not_verified"], ["kyc_missing", "kyc_digilocker_required"]][i % 3] });
HAND.HealthSignalOut = (o, i) => ({ ...o, rule: ["deliveries_failing", "calls_stopped", "knowledge_waiting"][i % 3], causes: [], severity: i ? "warn" : "stop", waiting_on: i ? "client" : "calevate", count: 2 + i });
HAND.KycReviewItem = (o, i) => ({ ...named.KycReviewItem(o, i), owner_id_type: i % 2 ? "aadhaar" : "pan", digilocker_required: i === 2 });
HAND.CommercialTermsOut = (o) => ({ ...o, state: "set" });
HAND.ClosureOut = (o) => ({ ...o, status: "active", restorable: false, closed_at: null, closed_by: null, erase_after: null, erased_at: null, days_remaining: null, reason: null });
HAND.AdminKycOut = (o) => ({ ...o, recorded: true, status: "submitted", is_verified: false, entity_type: "private_limited", kyc_path: "company", owner_id_type: "pan", owner_id_masked: "XXXXX0000X", owner_name: STAFF[0], name_match: true, verified_name: "Meera Rao", rejection_reason: null, verified_at: null, digilocker_required: false, digilocker_outstanding: false, digilocker_required_reason: null, digilocker_required_at: null, digilocker_verified_at: null });
HAND.apps__api__compliance__kyc_routes__KycRecordOut = (o) => ({ ...o, recorded: true, is_verified: true, status: "verified", entity_type: "private_limited", kyc_path: "company", legal_business_name: "Sri Clinic Private Limited", gst_registered: true, gstin: "37AAAAA0000A1Z5", owner_id_type: "pan", owner_id_masked: "XXXXX0000X", submitted_at: ago(900), verified_at: ago(850), verified_name: "Meera Rao", name_match: true });
HAND.TrialStatusOut = (o) => ({ ...o, active: false, status: "ended", ended_reason: "paid", ended_at: ago(700), started_at: ago(900), ends_at: ago(732), days: 7, days_remaining: 0, free_minutes: 20, minutes_used: 14, erase_after: null, erasure_filed_at: null });
HAND.PaidStatusOut = (o) => ({ ...o, paid: true, paid_at: ago(700), via: "topup", reason: null, trial: "ended" });
HAND.OwnerStatusOut = () => ({ owner_present: true, invite_pending: false });
HAND.FeatureFlagOut = (o, i) => ({ ...o, flag: ["caller_memory", "whatsapp_follow_up", "calendar_booking"][i], description: ["Remember people who call again", "Send a WhatsApp message after a call", "Book into a calendar during a call"][i], consumed_by: "agents", enabled: i < 2, platform_default: i === 0, override: i === 1 ? true : null, source: i === 1 ? "tenant_override" : "platform_default", reason: i === 1 ? "Asked for on 2 December" : null, set_at: i === 1 ? ago(290) : null });
HAND.PlatformStateOut = (o) => ({ ...o, outbound_halted: false, halt_reason: null, load_shed_mode: "off", load_shed_reason: null });
HAND.TmRegistrationOut = (o) => ({ ...o, status: "active" });
HAND.EngineHealthOut = (o) => ({ ...o, engine: "pipecat", held: false, held_since: null, run_is_outage: false, run_since: null, alarm_open_since: null, consecutive_failures: 0, last_error: null, last_failure_at: null, last_kind: null, last_route: null, window_server_errors: 0, window_unreachable: 0, last_answer_at: ago(0.05) });
HAND.PaymentStatusOut = (o) => ({ ...o, provider: "razorpay", mode: "test", key_id_mode: "test", online_payments_available: true, unavailable_reason: null, alarms: [] });
HAND.RecentPaymentOut = (o, i) => ({ ...o, created_at: Math.floor(G.NOW / 1000) - 9000 * (i + 1), amount_inr: ["2000.00", "5000.00", "999.00"][i], status: ["captured", "captured", "failed"][i], method: ["upi", "card", "upi"][i], payment_id: `pay_demo000${i + 1}`, international: false });
HAND.DisputeOut = (o, i) => ({ ...o, status: ["open", "won", "lost"][i], phase: "chargeback", reason_code: "goods_not_received", payment_id: `pay_demo000${i + 4}`, tenant_id: uuid("tenant", i), dispute_id: `disp_demo000${i + 1}`, tenant_name: CLIENTS[i], hold_inr: null, amount_inr: ["999.00", "2000.00", "500.00"][i] });
HAND.QaSampleOut = (o, i) => ({ ...o, id: uuid("sample", i), tenant_id: uuid("tenant", i), tenant_name: CLIENTS[i], tenant_slug: SLUGS[i], agent_name: AGENTS[i], direction: i ? "outbound" : "inbound", verdict: [null, "clean", "concern"][i], reviewed_at: i ? ago(20) : null, outcome_tag: OUTCOMES[i], selection_seed: "demo", selection_rank: i + 1, target: 5, population: 128, week_start: "2026-12-07" });
HAND.QaQueuePage = (o) => ({ ...o, total: 3, waiting_total: 1, weeks: ["2026-12-07", "2026-11-30"] });
HAND.AlertEpisode = (o, i) => ({ ...o, code: ["outbox_stalled", "webhook_late", "backup_old"][i], service: ["workers", "voice-runtime", "workers"][i], stage: "open", detail: ["Nothing sent for 12 minutes", "Events arrive 40 seconds late", "Last backup is 26 hours old"][i], ids: {}, cleared_at: i ? ago(i * 10) : null });
HAND.FxRateOut = (o) => ({ ...o, basis: "published", state: "live", base_currency: "USD", quote_currency: "INR", effective_rate: "90.00", published_rate: "90.00", manual_rate: "90.00", manual_override: false, published_source: "Demo bank", max_age_days: 3 });
HAND.ConfigOut = (o) => {
  const sections = F.OPS_CONFIG_SECTIONS, proto = o.fields[0];
  const fields = sections.flatMap((s) => (s.subsections.length ? s.subsections : [{ id: "" }]).map((u, j) => {
    const key = `${s.id}_${u.id || j}`.replace(/\W/g, "_"), name = u.label || s.label;
    return { ...proto, key, env_var: key.toUpperCase(), label: `${name} setting`, description: `Controls ${name.toLowerCase()}.`, section: s.id, subsection: u.id || "", kind: ["str", "int", "bool"][j % 3], value: ["sample", 30, true][j % 3], default: ["sample", 20, false][j % 3], has_default: true, editable: true, nullable: false, options: [], source: j % 2 ? "default" : "database", applies: "immediately", engine_scope: null, used_by_current_engine: true, note: null, caveat: null, details: null, control: { ...proto.control, kind: ["text", "number", "switch"][j % 3], help: null, maximum: null, minimum: null, pattern: null, placeholder: null, risk: "low", risk_reason: null, source: null, step: null, unit: null, multiple: false, max_length: null, min_length: null } };
  }));
  return { ...o, sections, fields, config_version: 7, never_loaded: false, stale: false };
};
HAND.SecretOut = (o, i) => ({ ...o, key: ["google_api_key", "cartesia_api_key", "plivo_auth_token"][i], env_var: ["GOOGLE_API_KEY", "CARTESIA_API_KEY", "PLIVO_AUTH_TOKEN"][i], installed: i < 2, last_four: "0000", applies: "immediately", caveat: null, shadowed_by_env: false });
HAND.MaintenanceBoardOut = (o) => ({ ...o, current: null });
HAND.JourneysOut = () => ({ clients: F.JOURNEYS, total: F.JOURNEYS.length });
HAND.TeachQuestionOut = (o, i) => ({ ...o, key: `${o.key}-${i}`, question: pick(["Do you work on Sundays?", "Is there parking at the clinic?", "Do you accept insurance?"], i), topic: pick(["Timings", "Parking", "Insurance"], i) });
HAND.Measurement = () => ({ basis: "measured", passed: 18, total: 20 });
HAND.AgentReadinessOut = (o, i) => ({ ...o, agent_id: agentId(i), agent_name: AGENTS[i % 3], score: [85, 70, 60][i % 3], computed_at: ago(1) });

// ---- fixtures the web tests already keep for a screen, used as they are
Object.assign(FIXTURE, {
  AccountImproveOut: F.FULL_ACCOUNT_IMPROVE, NeedsYouOut: F.NEEDS_YOU, FixDetailOut: F.FIX_DETAIL, WeeklySummaryOut: F.WEEKLY_SUMMARY, TeachQuestionOut: F.CALLER_QUESTION, AlertPreferencesOut: F.alertPreferencesFixture, PushStatusOut: F.pushStatusFixture, CallWordsOut: F.CALL_WORDS, CallWordDetailOut: F.PRICING_DETAIL,
  HolderGiveTimeOut: F.GIVE_TIME_ON, ForwardingTestOut: F.SETTLED_TEST, HolderDiagnosisOut: F.FULL_DIAGNOSIS, EngineCatalogueOut: F.operatorEngineCatalogue, ForwardingOut: F.WITH_LINE, CodesOut: F.CODES, AdminForwardingOut: F.ADMIN_FORWARDING, LeadCallingOut: F.LEAD_CALLING_DEFAULT, InrLlmPricesOut: F.OPS_INR_LLM_PRICES, RateCardOut: F.OPS_RATE_CARD,
  CopilotQualityReport: F.pipQualityReport, ReplySpeedOut: F.REPLY_SPEED_FIXTURE, CostPerResultOut: F.COST_PER_RESULT, CreditPacksOut: { platform_fee_inr_per_month: "999.00", number_inr_per_month: "499.00", credit_expiry_months: 12, played_message_step_inr: "0.75", played_message_step_seconds: 30, ...F.RATE_CARD }, ReplyTimeReport: F.replyTimeReport, LanesOut: F.LANES, WalletLotsOut: F.walletLots, AgentCallHandlingOut: F.agentCallHandling, OrganizationCallHandlingOut: F.organizationCallHandling,
  AgentTurnDetectionOut: F.agentTurnDetection, ReplyLengthOut: F.agentReplyLength, AgentPromptLayersOut: F.agentPromptLayers, SpendOut: F.spendThisMonth, ScriptOut: F.agentScript, PendingOut: F.settledPending, ClientVoiceTuningOut: F.clientVoiceTuning, AgentReadinessOut: F.agentReadiness,
  LanguageOut: F.TELUGU_STYLE, SpokenStyleOut: F.STYLE_LIST, VoiceComparisonSetupOut: F.COMPARISON_SETUP, VoiceComparisonVoicesOut: F.COMPARISON_VOICES, VoiceComparisonSentencesOut: F.COMPARISON_SENTENCES, VoiceComparisonRoundsOut: F.COMPARISON_ROUNDS, VoiceComparisonRoundOut: F.COMPARISON_ROUND, VoiceLinesOut: F.VOICE_LINES,
  WhatsAppOverviewOut: F.WHATSAPP_CONNECTED, WhatsAppTemplateOut: F.TEMPLATES, AdminWhatsAppOut: F.ADMIN_WHATSAPP, CampaignResultsOut: F.resultsFixture, ScriptVersionsOut: F.scriptVersionsFixture, CampaignInsightsOut: F.insightsFixture, CampaignSettingsOut: F.settingsFixture, JobNotesOut: F.notesFixture,
  EngineSwitchOut: F.ENGINE_SWITCH, SwitchPreviewOut: F.SWITCH_PREVIEW, SetupVoicesOut: F.SETUP_VOICES, SetupAgentsOut: F.SETUP_AGENTS, ClientsToMoveOut: F.SWITCH_NUMBERS, CarrierBalanceOut: F.CARRIER_BALANCE, CopilotActionOut: [F.PENDING_APPROVAL, F.DONE_ACTION, F.REFUSED_ACTION], CopilotJobOut: F.RUNNING_JOB,
  CopilotRoutineOut: [F.ROUTINE_ON, F.ROUTINE_OFF], CopilotApprovalPreviewOut: F.PREVIEW, BusinessProfileOut: F.businessProfileFixture, AdminBusinessProfileOut: F.adminBusinessProfileFixture, BusinessTypesOut: F.BUSINESS_TYPES_FIXTURE,
});
for (const k of Object.keys(FIXTURE)) if (FIXTURE[k] == null) throw new Error(`fixtures.json has nothing for ${k}`);

// ---- whole answers by address
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const paged = (url, rows) => { const l = Number(url.searchParams.get("limit") || rows.length), o = Number(url.searchParams.get("offset") || 0); return rows.slice(o, o + l); };
const chosen = (q, k, rows, key = k) => q.get(k) ? rows.filter((r) => q.getAll(k).join(",").split(",").includes(r[key])) : rows;
function answer(url, body, ctx) {
  const p = url.pathname, q = url.searchParams, id = p.split("/").find((x) => /^0190a1b2/.test(x));
  if (p === "/v1/calls") {
    let rows = many(CALLS, (i) => ({ ...body[0], ...call(i) }));
    for (const k of ["status", "direction", "agent_id", "outcome_tag", "lead_id"]) rows = chosen(q, k, rows);
    return paged(url, rows);
  }
  if (p === "/v1/calls/live") return [{ id: uuid("call", 0), live_state: "live", started_at: call(0).started_at, status: "in_progress", status_source: "engine" }];
  if (p === "/v1/calls/kept") return { recording_days: 90, transcript_days: 180 };
  if (/^\/v1\/calls\/[^/]+$/.test(p) && body?.transcript) {
    const i = many(CALLS, (k) => uuid("call", k)).indexOf(id), c = call(Math.max(i, 0));
    if (i < 0 || i === 8) return body;
    if (c.status === "completed") return { ...body, ...c };
    return { ...body, ...c, has_recording: false, disclosure_played: null, goal: null, transcript: [], captured: [], extraction: {}, steps: [], moments: [], mistakes: [], mistakes_shown: 0, signals: [], unclear_fields: [], insights: null, quality: null, timeline: null, next_step: null, next_step_by: null, summary_local: null, summary_language: null, callback_requested: false, not_placed_reason: null };
  }
  if (/^\/v1\/campaigns\/[^/]+$/.test(p) && body?.retry_policy) { const i = Math.max(many(5, (k) => uuid("campaign", k)).indexOf(id), 0); return i ? { ...body, id, name: CAMPAIGNS[i][0], status: CAMPAIGNS[i][1], launched_at: i < 3 ? body.launched_at : null, ...(i > 2 ? { contacts: {} } : { contacts: { connected: 92, no_answer: 26, failed: 2 } }) } : body; }
  if (p === "/v1/leads") {
    const rows = chosen(q, "status", many(LEADS, lead));
    return { ...body, available_columns: COLUMNS, columns: leadColumns(q.get("columns")), dropped_column_keys: [], items: paged(url, rows), total: rows.length, limit: Number(q.get("limit") || 25), offset: Number(q.get("offset") || 0), semantic_truncated: false, status_counts_matching_search: Object.fromEntries(STAGES.map((s) => [s, 2])) };
  }
  if (/^\/v1\/leads\/[^/]+$/.test(p) && body?.phone_e164) return { ...body, ...lead(Math.max(many(LEADS, (k) => uuid("lead", k)).indexOf(id), 0)) };
  if (/^\/v1\/agents\/[^/]+$/.test(p) && body?.first_words) return { ...body, ...agent(Math.max(many(3, agentId).indexOf(id), 0)) };
  if (p === "/v1/callbacks") return many(6, (i) => HAND.ScheduledCallbackOut(body[0], i));
  if (p === "/v1/campaigns" || p === "/v1/campaigns/page") { const rows = paged(url, chosen(q, "status", many(5, (i) => HAND.CampaignSummaryOut({}, i)))); return Array.isArray(body) ? rows : { ...body, items: rows }; }
  if (p === "/v1/admin/tenants") return { limit: 50, offset: 0, total: 5, rows: many(5, (i) => HAND.TenantSummary(body.rows[0], i)) };
  if (p === "/v1/admin/numbers/accounts") return [{ engine: "pipecat", label: "our own call loop", in_use: true, buying_blocked: null, answering_blocked: null, rent_currency: "USD" }, { engine: "bolna", label: "Bolna", in_use: false, buying_blocked: null, answering_blocked: null, rent_currency: "USD" }];
  return body;
}
// ---- a campaign that plays a message (D-1335)
// Scenarios: "playing" (typed), "playing-own" (a recording), "playing-new" (none yet), "playing-making" and
// "playing-failed" (another being made over a typed one). Any other scenario: the agent talks.
const WORDS_TYPED = "Hello, this is Sri Clinic. We are closed on 1 January for New Year. We open again on 2 January at 9 in the morning. If your appointment is on that day, we will call you with a new time. Thank you.";
let loud = 11;
const BARS = many(90, () => { loud = (loud * 7 + 5) % 23; return 25 + loud * 3; });
const isPlaying = (scenario) => /^playing/.test(scenario);
function messageOf(scenario, origin) {
  const typed = { id: uuid("message", 0), source: "typed", words: WORDS_TYPED, voice_id: "engine:clear-1", voice_name: "Clear 1", file_name: null, status: "ready", problem: null, seconds: 24, bars: BARS, audio_url: `${origin}/sample-message.wav`, created_at: ago(2) };
  const own = { ...typed, id: uuid("message", 1), source: "recording", words: "What was heard in it.", voice_id: null, voice_name: null, file_name: "new-year-holiday.mp3" };
  const next = { ...typed, id: uuid("message", 2), seconds: null, bars: [], audio_url: null, status: "making" };
  return {
    plays_message: isPlaying(scenario),
    message: scenario === "playing-new" || !isPlaying(scenario) ? null : scenario === "playing-own" ? own : typed,
    making: scenario === "playing-making" ? next : scenario === "playing-failed" ? { ...next, status: "failed", problem: "The message talks about an offer. Take it out and make it again." } : null,
    can_change: true, max_chars: 600, max_seconds: 60, max_upload_bytes: 2000000, step_seconds: 30, step_inr: "0.75", begins_with: null,
  };
}
// The reads that change once a message plays.
function asPlayed(url, body, origin) {
  const p = url.pathname;
  const played = (i) => ({ seconds: 24, heard_all: i % 4 !== 1, audio_url: null, bars: [] });
  if (/^\/v1\/campaigns\/[^/]+$/.test(p) && body?.retry_policy) {
    const running = body.status === "running";
    return { ...body, plays_message: true, total: 240, to_call: 240, concurrency: 2, effective_concurrency: 2, speed: { ...body.speed, now: 2, up_to: 2, floor: 2, limited_by: "campaign_setting" }, contacts: running ? { pending: 92, dialing: 2, connected: 109, no_answer: 37 } : body.contacts };
  }
  if (/\/results$/.test(p)) return { ...body, contacts: 240, tried: 148, pickup_rate: 0.74, outcomes: { ...body.outcomes, connected: 109, no_answer: 37 }, interested_leads: 0, played: { answered: 109, heard_all: 88, hung_up_early: 21, average_s: 21 }, credits_spent_inr: "82.00" };
  if (/\/cost-estimate$/.test(p)) return { ...body, unknown: null, low_inr: "180.00", high_inr: "180.00" };
  const silent = { outcome_tag: null, business_outcome: null, business_outcome_label: null, business_outcome_lead_status: null, summary: null, headline: null, captured_preview: [], callback: null, follow_up_state: null, sentiment: null };
  if (p === "/v1/calls") return body.map((c, i) => (c.direction === "outbound" && c.status === "completed" ? { ...c, ...silent, duration_s: played(i).heard_all ? 24 : 9, played: played(i) } : c));
  if (/^\/v1\/calls\/[^/]+$/.test(p) && body?.transcript && body.direction === "outbound") return { ...body, ...silent, status: "completed", transcript: [], captured: [], mistakes: [], moments: [], steps: [], has_recording: false, duration_s: 24, played: { ...played(0), audio_url: `${origin}/sample-message.wav` } };
  if (/\/test-calls$/.test(p)) return body.map((c, i) => ({ ...c, status: "completed", duration_s: 24, has_recording: false, can_end: false, played_seconds: 24 }));
  return body;
}
// A client that has nothing yet: every list is empty and every count is nothing, but the account itself is real.
function emptied(v, key = "") {
  if (Array.isArray(v)) return [];
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, emptied(x, k)]));
  if (typeof v === "number" && /count|total|calls|leads|answered|minutes|used|7d|today|open|unread|connected|contacts|waiting|chunks|facts|missed|running/.test(key) && !/max|limit|left|days|seconds/.test(key)) return 0;
  return v;
}
const KEEP_WHEN_EMPTY = /^\/v1\/(me|auth|public|legal|maintenance|trial$|go-live|first-run$|lead-stages$|business-profile|agents\/(languages|lanes|starters|engine-catalogue)|billing\/(wallet$|voice-tiers|topups\/(capability|packs))|copilot\/consent|notifications\/preferences|compliance\/(outbound-pledge|caller-notice)|organization|campaigns\/limits|admin|ops)/;
module.exports = {
  answer, emptied, messageOf, asPlayed, isPlaying, KEEP_WHEN_EMPTY, TENANT, SCENARIOS: ["paying", "trial", "empty", "staff", "viewas", "broken"],
  ids: { agentId: agentId(0), callId: uuid("call", 8), leadId: uuid("lead", 0), campaignId: uuid("campaign", 0), lineId: uuid("line", 0), tenantId: TENANT, sampleId: uuid("sample", 0), followUpId: uuid("followup", 0), pausedAgentId: agentId(2), missedCallId: uuid("call", 2), liveCallId: uuid("call", 0), finishedCampaignId: uuid("campaign", 2), draftCampaignId: uuid("campaign", 3) },
};
