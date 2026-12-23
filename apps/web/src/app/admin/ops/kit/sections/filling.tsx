"use client";

import { useState } from "react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import { ChoiceCards } from "@/components/console/choiceCards";
import { SaveBar } from "@/components/console/saveBar";
import { StepFlow } from "@/components/console/stepFlow";
import { FileDrop } from "@/components/fileDrop";
import { OtpInput } from "@/components/interior/otp-input";
import { TaskSteps } from "@/components/interior/task-steps";
import { WizardSteps } from "@/components/interior/wizard-steps";
import { PasswordInput } from "@/components/passwordInput";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { FIELD, FIELD_LABEL } from "@/components/ui";

import { KitDemo, KitGrid, KitSection } from "../kitLayout";

const IMPORT_STEPS = [
  { id: "read", label: "Read the file" },
  { id: "check", label: "Check the numbers", meta: "320 of 1,200" },
  { id: "add", label: "Add the contacts" },
];

function SaveBarDemo() {
  const [saved, setSaved] = useState("clear");
  const [picked, setPicked] = useState("studio");
  const [status, setStatus] = useState<FeedbackStatus>("idle");
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setStatus("pending");
        window.setTimeout(() => {
          setSaved(picked);
          setStatus("idle");
        }, 900);
      }}
    >
      <ChoiceCards
        legend="Voice"
        name="kit-voice"
        value={picked}
        onChange={setPicked}
        columns="sm:grid-cols-2"
        options={[
          { value: "clear", label: "Clear", hint: "Natural voices for most calls." },
          { value: "studio", label: "Studio", hint: "The richest voices, at a higher rate." },
        ]}
      />
      {picked === saved ? null : (
        <div className="mt-3">
          <SaveBar label="Use this voice" status={status} onCancel={() => setPicked(saved)} note="Used from the next call." />
        </div>
      )}
    </form>
  );
}

function StepFlowDemo() {
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  return (
    <>
      <StepFlow
        label="New agent"
        steps={[
          {
            id: "name",
            title: "What is the agent called?",
            content: (
              <label className="block">
                <span className={FIELD_LABEL}>Agent name</span>
                <input className={FIELD} value={name} onChange={(event) => setName(event.target.value)} />
              </label>
            ),
            validate: () => (name.trim() ? null : "Enter a name for the agent."),
          },
        ]}
        review={{ content: <p className="text-body text-ink">{name}</p> }}
        submitLabel="Create agent"
        onSubmit={() => setCreated(name)}
      />
      <p role="status" className="text-meta text-ink-muted">
        {created ? `${created} would be created here.` : null}
      </p>
    </>
  );
}

export function FillingSection() {
  const [code, setCode] = useState("");
  const [word, setWord] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  return (
    <KitSection
      id="filling"
      title="Longer forms"
      lead="One question at a time when an answer changes the next. The word is typed only for what cannot be taken back."
    >
      <KitGrid>
        <KitDemo label="ChoiceCards · SaveBar" note="The bar shows only while the choice differs from what is saved." wide>
          <SaveBarDemo />
        </KitDemo>
        <KitDemo label="StepFlow · a question, then a check">
          <StepFlowDemo />
        </KitDemo>
        <KitDemo label="WizardSteps · numbered strip">
          <WizardSteps
            height="auto"
            framed={false}
            steps={[
              { id: "who", label: "Who to call", content: <p className="text-body text-ink">Leads from this week.</p> },
              { id: "when", label: "When to call", content: <p className="text-body text-ink">10 am to 6 pm.</p> },
              { id: "say", label: "What to say", content: <p className="text-body text-ink">Offer a visit on Saturday.</p> },
            ]}
          />
        </KitDemo>
        <KitDemo label="TaskSteps · working / failed / waiting">
          <div className="space-y-5">
            <TaskSteps label="Import at work" steps={IMPORT_STEPS} current={1} />
            <TaskSteps label="Import that failed" steps={IMPORT_STEPS} current={1} failed />
            <TaskSteps label="Import waiting for you" steps={IMPORT_STEPS} current={2} hold="waiting" />
          </div>
        </KitDemo>
        <KitDemo label="FileDrop · nothing is sent from here">
          <FileDrop
            label="Contact list"
            hint="CSV, up to 5 MB."
            accept=".csv"
            maxBytes={5 * 1024 * 1024}
            files={files}
            onFiles={setFiles}
            onRemove={(index) => setFiles((was) => was.filter((_, i) => i !== index))}
          />
        </KitDemo>
        <KitDemo label="OtpInput · empty / refused">
          <div className="space-y-4">
            <OtpInput label="Six-digit code" value={code} onChange={setCode} />
            <OtpInput label="Refused code" value="120000" onChange={() => undefined} status="error" readOnly />
          </div>
        </KitDemo>
        <KitDemo label="PasswordInput · TypedConfirmation">
          <div className="space-y-4">
            <label className="block" htmlFor="kit-password">
              <span className={FIELD_LABEL}>Password</span>
            </label>
            <PasswordInput id="kit-password" className={FIELD} autoComplete="off" defaultValue="sample only" />
            <TypedConfirmation phrase="REMOVE" value={word} onChange={setWord} hint="The number cannot be bought again." />
          </div>
        </KitDemo>
      </KitGrid>
    </KitSection>
  );
}
