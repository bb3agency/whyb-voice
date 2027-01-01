"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { CopyButton } from "@/components/interior/copy-button";
import { SheetChooser, type ChosenSheet } from "@/components/sheetChooser";
import {
  FIELD,
  FIELD_LABEL,
  FilterChip,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
} from "@/components/ui";
import { API_BASE } from "@/lib/api/client";
import { useOwnAccess } from "@/lib/api/hooks";
import { useLeadSources, useSetLeadSourceMapping, type LeadSource } from "@/lib/api/leadSources";
import {
  useLinkGoogleForm,
  useLinkSource,
  useLinkWebsiteForm,
  useLinkedForms,
  useReadFormSheet,
  type FormFields,
  type SheetTab,
} from "@/lib/api/linkedForms";
import { useClientRealm } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormReads } from "./FormReads";
import { PickTiles } from "./PickTiles";
import { FORM_TOOLS, type FormTool } from "./formTools";
import { FormMark, FormRoute, formName, type FormKind } from "./formParts";

type Way = "google" | "web" | "have";

/**
 * LINK A FORM to this campaign: a Google Form by the sheet it saves to, a website form by one address
 * to paste, or a source the account has already. Who calls its people is never asked here: this
 * campaign does.
 */
export function LinkFormDrawer({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const name = useId();
  const [way, setWay] = useState<Way>("google");
  // What one way has begun is not thrown away by a press on another tile.
  const [begun, setBegun] = useState(false);
  const pick = (
    <PickTiles
      legend="Which form?"
      name={name}
      value={way}
      onChange={setWay}
      options={[
        { value: "google", label: "Google Form", mark: <FormMark kind="google_form" />, hint: "Nothing to install." },
        { value: "web", label: "Website", mark: <FormMark kind="website" />, hint: "WordPress, Typeform, Tally or your own." },
        {
          value: "have",
          label: "Connected",
          mark: (
            <span aria-hidden className="grid size-10 place-items-center rounded-lg border border-line bg-surface">
              <RefreshCw className="size-5 text-ink-muted" />
            </span>
          ),
          hint: "Move one here from your lead sources.",
        },
      ]}
    />
  );
  const shared = { campaignId, onClose, pick: begun ? null : pick, onBegun: () => setBegun(true) };
  if (way === "google") return <GoogleForm {...shared} />;
  if (way === "web") return <WebsiteForm {...shared} />;
  return <Connected {...shared} />;
}

interface WayProps {
  campaignId: string;
  onClose: () => void;
  pick: ReactNode;
  onBegun: () => void;
}

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden data-place="green" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--place-tint) text-meta font-semibold text-(--place)">
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold text-ink">{title}</p>
        {hint ? <p className="text-meta text-ink-muted">{hint}</p> : null}
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </li>
  );
}

function Shell({
  onClose,
  busy = false,
  dirty = false,
  kind,
  pick,
  footer,
  children,
}: {
  onClose: () => void;
  busy?: boolean;
  dirty?: boolean;
  kind: FormKind;
  pick: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <Drawer open onClose={onClose} title="Link a form" initialFocus="container" busy={busy} dirty={dirty} footer={footer}>
      <div className="space-y-6">
        {pick}
        {children}
        <FormRoute kind={kind} />
      </div>
    </Drawer>
  );
}

// --- a Google Form -----------------------------------------------------------------------------

function GoogleForm({ campaignId, onClose, pick }: WayProps) {
  const { session } = useClientRealm();
  const own = useOwnAccess(session, "org:manage", "use this business's Google account");
  const read = useReadFormSheet(session, campaignId);
  // Its rows say it is reading, and its refusal stands in their place.
  const reading = useActionFeedback(read, { errorDisplay: "inline" });
  const link = useLinkGoogleForm(session, campaignId);
  const linking = useActionFeedback(link, { errorDisplay: "inline", successToast: "Form linked" });
  const [sheet, setSheet] = useState<ChosenSheet | null>(null);
  const [tab, setTab] = useState<SheetTab | null>(null);
  const [fields, setFields] = useState<FormFields>({});
  const choose = (next: SheetTab) => {
    setTab(next);
    setFields(next.suggestion);
  };
  const pickSheet = (next: ChosenSheet) => {
    setSheet(next);
    setTab(null);
    read.mutate(next, { onSuccess: (found) => found.tabs[0] && choose(found.tabs[0]) });
  };
  return (
    <Shell
      kind="google_form"
      pick={pick}
      onClose={onClose}
      busy={link.isPending}
      footer={
        <>
          {link.error ? (
            <div className="basis-full">
              <ProblemNotice error={link.error} />
            </div>
          ) : null}
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <ActionButton
            disabled={!sheet || !tab || !fields.phone}
            status={linking.status}
            pendingLabel="Linking"
            successLabel="Linked"
            onClick={() => sheet && tab && link.mutate({ sheet, worksheet: tab.name, fields }, { onSuccess: onClose })}
          >
            Link it
          </ActionButton>
        </>
      }
    >
      {own.reason ? (
        <RestrictionNote reason={own.reason} />
      ) : (
        <ol className="space-y-5">
          <Step n={1} title="In the form: Responses, Link to Sheets" />
          <Step n={2} title="Pick that sheet">
            <SheetChooser session={session} value={sheet} label="" disabled={!own.allowed || read.isPending} onChange={pickSheet} />
          </Step>
          {sheet ? (
            <Step n={3} title="Check what it reads">
              {reading.status === "pending" ? <Skeleton rows={3} label="Reading your sheet" /> : null}
              {read.error ? <ProblemNotice error={read.error} /> : null}
              {read.data && read.data.tabs.length > 1 ? (
                <div role="group" aria-label="Which answers" className="mb-2 flex flex-wrap gap-2">
                  {read.data.tabs.map((each) => (
                    <FilterChip key={each.name} label={each.name} active={tab?.name === each.name} onClick={() => choose(each)} />
                  ))}
                </div>
              ) : null}
              {tab ? <FormReads columns={tab.columns} fields={fields} onChange={setFields} /> : null}
            </Step>
          ) : null}
        </ol>
      )}
    </Shell>
  );
}

// --- a website form ----------------------------------------------------------------------------

function WebsiteForm({ campaignId, onClose, pick, onBegun }: WayProps) {
  const { session } = useClientRealm();
  const make = useLinkWebsiteForm(session, campaignId);
  const making = useActionFeedback(make, { errorDisplay: "inline" });
  const save = useSetLeadSourceMapping(session);
  const saving = useActionFeedback(save, { errorDisplay: "inline", successToast: "Form linked" });
  const [name, setName] = useState("Website form");
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const made = make.data;
  const linked = useLinkedForms(session, campaignId, { waitingFor: made?.id });
  const form = linked.data?.forms.find((each) => each.id === made?.id);
  const [chosen, setChosen] = useState<FormFields | null>(null);
  const fields = chosen ?? ((form?.mapping ?? {}) as FormFields);
  useUnsavedGuard(Boolean(made) && !copied);
  const address = made ? `${API_BASE}${made.push_path}` : "";
  const close = () => (made && !copied && !asking ? setAsking(true) : onClose());
  const done = () => {
    if (!chosen || !made) return close();
    const mapping = Object.fromEntries(Object.entries(chosen).filter((pair): pair is [string, string] => Boolean(pair[1])));
    save.mutate({ webhookId: made.id, mapping }, { onSuccess: onClose });
  };
  return (
    <Shell
      kind="website"
      pick={pick}
      onClose={close}
      busy={make.isPending || save.isPending}
      footer={
        asking ? (
          <>
            <p role="alert" className="basis-full text-meta text-ink">
              You have not copied the address, and we will not show it again.
            </p>
            <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
              Close without it
            </button>
            <button type="button" className={PRIMARY_BUTTON} onClick={() => setAsking(false)}>
              Keep open
            </button>
          </>
        ) : made ? (
          <>
            {save.error ? (
              <div className="basis-full">
                <ProblemNotice error={save.error} />
              </div>
            ) : null}
            <ActionButton disabled={chosen !== null && !chosen.phone} status={saving.status} pendingLabel="Saving" successLabel="Linked" onClick={done}>
              Done
            </ActionButton>
          </>
        ) : (
          <>
            {make.error ? (
              <div className="basis-full">
                <ProblemNotice error={make.error} />
              </div>
            ) : null}
            <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <ActionButton
              disabled={name.trim() === ""}
              status={making.status}
              pendingLabel="Making it"
              onClick={() => make.mutate(name.trim(), { onSuccess: onBegun })}
            >
              Get its address
            </ActionButton>
          </>
        )
      }
    >
      {made ? (
        <ol className="space-y-5">
          <Step n={1} title="Copy your address" hint="It is shown only now.">
            {/* A copy by hand counts as much as the button. */}
            <div
              onCopy={() => setCopied(true)}
              onClickCapture={(event) => (event.target as Element).closest("button") && setCopied(true)}
              className="flex items-center justify-between gap-2 rounded-xl bg-app py-1.5 pl-3.5 pr-1.5"
            >
              <span className="min-w-0 truncate font-mono text-meta text-ink-muted">{address}</span>
              <CopyButton value={address} label="Copy address" />
            </div>
          </Step>
          <Step n={2} title="Paste it in your form">
            <ToolSteps />
          </Step>
          <Step n={3} title="Fill it in once yourself" hint={form?.fields.length ? undefined : "What came in shows here to check."}>
            {linked.error ? <ProblemNotice error={linked.error} onRetry={() => void linked.refetch()} /> : null}
            {form?.fields.length ? (
              <FormReads columns={form.fields} fields={fields} onChange={setChosen} />
            ) : (
              <p role="status" className="flex items-center gap-2 text-meta text-ink-muted">
                <span aria-hidden className="size-1.5 rounded-full bg-ink-faint motion-safe:animate-pulse" />
                Nothing yet
              </p>
            )}
          </Step>
        </ol>
      ) : (
        <label className="block">
          <span className={FIELD_LABEL}>What is it called?</span>
          <input className={FIELD} value={name} maxLength={80} autoComplete="off" onChange={(event) => setName(event.target.value)} />
        </label>
      )}
    </Shell>
  );
}

function ToolSteps() {
  const [tool, setTool] = useState<FormTool>(FORM_TOOLS[0]!);
  const [way, setWay] = useState(0);
  const shown = tool.ways[way] ?? tool.ways[0]!;
  return (
    <div className="space-y-3">
      <div role="group" aria-label="What your form is made with" className="flex flex-wrap gap-2">
        {FORM_TOOLS.map((each) => (
          <FilterChip
            key={each.id}
            label={each.name}
            active={each.id === tool.id}
            onClick={() => {
              setTool(each);
              setWay(0);
            }}
          />
        ))}
      </div>
      {tool.ways.length > 1 ? (
        <div role="group" aria-label={`Your ${tool.name} form plugin`} className="flex flex-wrap gap-2">
          {tool.ways.map((each, at) => (
            <FilterChip key={each.name} label={each.name ?? ""} active={at === way} onClick={() => setWay(at)} />
          ))}
        </div>
      ) : null}
      <ol className="list-decimal space-y-1 pl-5 text-body text-ink marker:text-ink-muted">
        {shown.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  );
}

// --- one the account has already ---------------------------------------------------------------

function Connected({ campaignId, onClose, pick }: WayProps) {
  const { session } = useClientRealm();
  const sources = useLeadSources(session);
  const link = useLinkSource(session, campaignId);
  const linking = useActionFeedback(link, { errorDisplay: "inline", successToast: "Form linked" });
  const [chosen, setChosen] = useState<string | null>(null);
  const free = (source: LeadSource) => source.active && source.campaign_id !== campaignId;
  useEffect(() => {
    // One that left the list meanwhile is no longer chosen.
    if (chosen && sources.data && !sources.data.items.some((source) => source.id === chosen)) setChosen(null);
  }, [chosen, sources.data]);
  return (
    <Shell
      kind="other"
      pick={pick}
      onClose={onClose}
      busy={link.isPending}
      footer={
        <>
          {link.error ? (
            <div className="basis-full">
              <ProblemNotice error={link.error} />
            </div>
          ) : null}
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <ActionButton
            disabled={!chosen}
            status={linking.status}
            pendingLabel="Linking"
            successLabel="Linked"
            onClick={() => chosen && link.mutate({ sourceId: chosen }, { onSuccess: onClose })}
          >
            Link it
          </ActionButton>
        </>
      }
    >
      {sources.isPending ? <Skeleton rows={2} label="Loading your sources" /> : null}
      {sources.isError ? <ProblemNotice what="Your sources did not load." error={sources.error} onRetry={() => void sources.refetch()} /> : null}
      {sources.isSuccess && !sources.data.items.some(free) ? <p className="text-body text-ink-muted">Nothing else is connected yet.</p> : null}
      {sources.isSuccess && sources.data.items.some(free) ? (
        <fieldset className="min-w-0">
          <legend className="sr-only">Which one</legend>
          <div className="divide-y divide-line rounded-xl bg-app">
            {sources.data.items.filter(free).map((source) => (
              <SourceRow key={source.id} source={source} checked={chosen === source.id} onChange={() => setChosen(source.id)} />
            ))}
          </div>
        </fieldset>
      ) : null}
    </Shell>
  );
}

function SourceRow({ source, checked, onChange }: { source: LeadSource; checked: boolean; onChange: () => void }) {
  const where = source.campaign_name ?? source.caller.follow_up_name;
  return (
    <label className="flex cursor-pointer items-center gap-3 px-3.5 py-3">
      <input type="radio" name="connected-source" checked={checked} onChange={onChange} className="size-4 accent-brand-strong" />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold text-ink [overflow-wrap:anywhere]">{formName(source)}</span>
        {where ? <span className="block text-meta text-ink-muted [overflow-wrap:anywhere]">Now: {where}</span> : null}
      </span>
    </label>
  );
}
