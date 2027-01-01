"use client";

/** MOCK-UP ONLY: forms that keep adding people to a campaign. No server behind it yet. */

import { ChevronRight, Copy, Globe, Megaphone, PhoneCall, Plus, RefreshCw, Sheet } from "lucide-react";
import { useState, type ReactNode } from "react";

import { RowMenu } from "@/components/arc/menu";
import { Drawer } from "@/components/console/drawer";
import { lightGround } from "@/lib/light/palettes";
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";

import { PickTiles } from "./PickTiles";

const FormsMark = () => (
  <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface">
    <svg viewBox="0 0 24 24" className="size-5"><path fill="#673AB7" d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" /><path fill="#B39DDB" d="M14 2l5 5h-5z" /><path fill="#fff" d="M7 11h1.6v1.6H7zm3 0h6v1.6h-6zM7 14h1.6v1.6H7zm3 0h6v1.6h-6zM7 17h1.6v1.6H7zm3 0h6v1.6h-6z" /></svg>
  </span>
);
const WebMark = () => (
  <span aria-hidden data-place="sea" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-(--place-tint) text-(--place)">
    <Globe className="size-5" />
  </span>
);

const ROWS: { mark: ReactNode; name: string; count: number; today: number; last: string }[] = [
  { mark: <FormsMark />, name: "Farm Diary sign-up", count: 46, today: 5, last: "12 minutes ago" },
  { mark: <WebMark />, name: "Website enquiry", count: 18, today: 1, last: "11:20 am" },
];

export function JobForms() {
  const [adding, setAdding] = useState(false);
  return (
    <section aria-labelledby="job-forms" style={lightGround("sea")} className="rounded-[1.375rem] p-2 sm:p-2.5">
      <div className="rounded-[0.9375rem] bg-surface">
        <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3.5">
          <div className="min-w-0">
            <h3 id="job-forms" className="text-body font-semibold text-ink">Linked forms</h3>
            <p className="text-meta text-ink-muted">Fill one in, get a call.</p>
          </div>
          <button type="button" className={`${SECONDARY_BUTTON_SM} shrink-0`} onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-3.5" />
            Link a form
          </button>
        </div>
        <ul className="divide-y divide-line px-4">
          {ROWS.map((row) => (
            <li key={row.name} className="flex items-center gap-3 py-3">
              {row.mark}
              <div className="min-w-0 flex-1">
                <p className="truncate text-body font-semibold text-ink">{row.name}</p>
                <p className="flex items-center gap-1.5 truncate text-meta text-ink-muted">
                  <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-brand" />
                  <span className="truncate">{row.last}</span>
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-heading leading-tight tabular-nums text-ink">{row.count}</p>
                <p className="text-meta text-ink-muted">{row.today} today</p>
              </div>
              <RowMenu label={row.name} className="-mr-2" items={[{ id: "test", label: "Send a test" }, { id: "fields", label: "Change what it reads" }, { id: "move", label: "Move to another campaign" }, { id: "off", label: "Unlink", tone: "danger" }]} />
            </li>
          ))}
        </ul>
      </div>
      {adding ? <LinkForm onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

const Num = ({ n }: { n: number }) => <span aria-hidden data-place="green" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--place-tint) text-meta font-semibold text-(--place)">{n}</span>;
/** What linking it does, as a picture: nothing here has to be read to be understood. */
function Route({ kind }: { kind: "google" | "web" | "have" }) {
  const stops: { mark: ReactNode; label: string }[] = [
    { mark: kind === "google" ? <FormsMark /> : <WebMark />, label: "Form filled" },
    { mark: <span aria-hidden data-place="rose" className="grid size-10 place-items-center rounded-lg bg-(--place-tint) text-(--place)"><Megaphone className="size-5" /></span>, label: "This campaign" },
    { mark: <span aria-hidden data-place="green" className="grid size-10 place-items-center rounded-lg bg-(--place-tint) text-(--place)"><PhoneCall className="size-5" /></span>, label: "One call" },
  ];
  return (
    <div style={lightGround("green")} className="rounded-[1.375rem] p-2">
      <ol className="flex items-start justify-between rounded-[0.9375rem] bg-surface px-4 py-4">
        {stops.map((stop, at) => (
          <li key={stop.label} className="contents">
            {at ? <span aria-hidden className="mt-5 h-0.5 min-w-4 flex-1 rounded-full bg-line" /> : null}
            <span className="flex w-20 shrink-0 flex-col items-center gap-1.5 text-center text-meta font-semibold text-ink">
              {stop.mark}
              {stop.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
const Read = ({ what, from }: { what: string; from: string }) => (
  <label className="flex min-h-12 items-center justify-between gap-3 px-3.5">
    <span className="shrink-0 text-meta text-ink-muted">{what}</span>
    <select defaultValue={from} className="min-w-0 max-w-[70%] truncate bg-transparent text-right text-body font-semibold text-ink focus-visible:outline-none">
      <option>{from}</option>
    </select>
  </label>
);

function LinkForm({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<"google" | "web" | "have">("google");
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title="Link a form"
      footer={
        <>
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>Cancel</button>
          <button type="button" className={PRIMARY_BUTTON}>Link it</button>
        </>
      }
    >
      <div className="space-y-6">
        <PickTiles
          legend="Which form?"
          name="form-kind"
          value={kind}
          options={[
            { value: "google", label: "Google Form", mark: <FormsMark />, hint: "Nothing to install." },
            { value: "web", label: "Website", mark: <WebMark />, hint: "WordPress, Typeform, Tally or your own." },
            { value: "have", label: "Connected", mark: <span aria-hidden className="grid size-10 place-items-center rounded-lg border border-line bg-surface"><RefreshCw className="size-5 text-ink-muted" /></span>, hint: "Move one here from your lead sources." },
          ]}
          onChange={setKind}
        />
        {kind === "web" ? (
          <ol className="space-y-5 text-body text-ink">
            <li className="flex gap-3"><Num n={1} /><div className="min-w-0 flex-1"><p className="font-semibold">Copy your address</p><button type="button" className="press mt-2 flex w-full items-center justify-between gap-3 rounded-xl bg-app px-3.5 py-3 text-left"><span className="truncate font-mono text-meta text-ink-muted">api.whybvoice.com/hooks/v1/form/8f2c…</span><Copy aria-hidden className="size-4 shrink-0 text-brand-strong" /></button></div></li>
            <li className="flex gap-3"><Num n={2} /><div className="min-w-0 flex-1"><p className="font-semibold">Paste it in your form</p><div className="mt-2 flex flex-wrap gap-2">{["WordPress", "Typeform", "Tally", "Other"].map((each) => <button key={each} type="button" className={SECONDARY_BUTTON_SM}>{each}</button>)}</div></div></li>
            <li className="flex gap-3"><Num n={3} /><div><p className="font-semibold">Fill it in once yourself</p><p className="text-meta text-ink-muted">What came in shows here to check.</p></div></li>
          </ol>
        ) : (
          <ol className="space-y-5 text-body text-ink">
            <li className="flex gap-3"><Num n={1} /><div><p className="font-semibold">In the form: Responses, Link to Sheets</p></div></li>
            <li className="flex gap-3">
              <Num n={2} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Pick that sheet</p>
                <button type="button" className="press mt-2 flex w-full items-center gap-3 rounded-xl bg-app px-3.5 py-3 text-left">
                  <Sheet aria-hidden className="size-5 shrink-0 text-[#188038]" />
                  <span className="min-w-0 flex-1 truncate font-semibold">Farm Diary sign-up</span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
                </button>
              </div>
            </li>
            <li className="flex gap-3">
              <Num n={3} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Check what it reads</p>
                <div className="mt-2 divide-y divide-line rounded-xl bg-app">
                  <Read what="Phone" from="Mobile number" />
                  <Read what="Name" from="Your name" />
                  <Read what="May we call?" from="Can we call you?" />
                </div>
                <p className="mt-2 text-meta text-ink-muted">The agent also knows their Village and Crop.</p>
              </div>
            </li>
          </ol>
        )}
        <Route kind={kind} />
      </div>
    </Drawer>
  );
}
