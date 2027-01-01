"use client";

import { FieldMessage } from "@/components/formValidation";
import { FIELD, FIELD_HINT } from "@/components/ui";
import type { LanguageChoice } from "@/lib/api/agentLanguages";
import {
  blankBranch,
  blankContact,
  blankFact,
  blankFaq,
  blankService,
  blankStaff,
  profileFieldId,
  showsPrice,
  type ProfileDraft,
  type FactDraft,
  type ProfileWording,
  type SectionId,
} from "@/lib/api/businessProfile";
import { LANGUAGE_NAMES } from "@/lib/languageNames";
import { say } from "@/lib/words/say";

import { Field, LineField, PhoneField, RowList } from "./fields";
import { HoursEditor, ONE_TIME, hoursProblems } from "./HoursEditor";
import { ReadAnswers } from "./ReadAnswers";

/**
 * The editor for ONE topic of the business profile. The setup wizard shows one per step
 * and the Business details screen shows each in its own section, so both screens edit the
 * same draft the same way.
 *
 * `errorAt(path)` is the server's message for a wire path of this section
 * (`services.1.price_inr`); rows are pruned before a save, so wire index and row index
 * are the same row.
 *
 * Every business-specific word — what it offers, what its price is called, each example
 * inside an empty field — is the business's own (`wording`, written for it from its own
 * description). Until that is written the labels are generic and no field has an example:
 * an example from another kind of business reads as a mistake about this one.
 */
export function SectionEditor({
  step,
  draft,
  onChange,
  disabled,
  readOnly = false,
  errorAt,
  wording,
  languages,
}: {
  step: SectionId;
  draft: ProfileDraft;
  onChange: (next: ProfileDraft) => void;
  disabled: boolean;
  /** The reader is known to be one who cannot change it: the answers as words, not greyed boxes. */
  readOnly?: boolean;
  errorAt: (path: string) => string | undefined;
  wording: ProfileWording;
  /** The languages the server offers this account (`useAgentLanguageChoices`). */
  languages: readonly LanguageChoice[];
}) {
  if (readOnly) return <ReadAnswers step={step} draft={draft} wording={wording} languages={languages} />;
  const eg = wording.examples;
  const example = (value: string | null | undefined) => value ?? undefined;
  const line = (path: string, label: string, value: string, set: (v: string) => void, placeholder?: string) => (
    <Field id={profileFieldId(path)} label={label} error={inOurWords(errorAt(path), value)}>
      {(props) => <LineField {...props} value={value} disabled={disabled} placeholder={placeholder} onValue={set} />}
    </Field>
  );

  switch (step) {
    case "hours":
      return <HoursEditor draft={draft} onChange={onChange} disabled={disabled} error={errorAt("hours")} />;
    case "branches":
      return (
        <RowList
          noun="branch"
          columns={1}
          rows={draft.branches}
          blank={blankBranch}
          addLabel="Add a branch"
          empty="No address yet."
          disabled={disabled}
          onChange={(branches) => onChange({ ...draft, branches })}
        >
          {(row, i, patch) => (
            <>
              {line(`branches.${i}.label`, "Name", row.label, (label) => patch({ label }), example(eg.branch_label))}
              {line(`branches.${i}.address`, "Address", row.address, (address) => patch({ address }), "Road, area, city, PIN")}
            </>
          )}
        </RowList>
      );
    case "services": {
      // A business that quotes no price gets no price column; a price already on file
      // keeps it, so nothing stored is hidden.
      const priced = showsPrice(wording, draft.services);
      const priceHint = profileFieldId("services.price-hint");
      return (
        <div className="space-y-3">
          {priced && draft.services.length > 0 ? (
            <p id={priceHint} className={FIELD_HINT}>
              Prices in digits. Leave blank any you do not say on calls.
            </p>
          ) : null}
          <RowList
            noun={inSentence(wording.offer_label)}
            rows={draft.services}
            blank={blankService}
            addLabel={`Add ${withArticle(inSentence(wording.offer_label))}`}
            empty="Nothing listed yet."
            columns={1}
            disabled={disabled}
            onChange={(services) => onChange({ ...draft, services })}
          >
            {(row, i, patch) => (
              // One line where there is room for it, in the setup steps and on the card alike.
              <div className="@container">
              <div className={`grid grid-cols-1 gap-3 ${priced ? "sm:grid-cols-[10rem_minmax(0,1fr)] @2xl:grid-cols-[minmax(0,2fr)_8.5rem_minmax(0,3fr)]" : "@2xl:grid-cols-2"}`}>
                <div className={priced ? "sm:col-span-2 @2xl:col-span-1" : ""}>
                {line(`services.${i}.name`, wording.offer_label, row.name, (name) => patch({ name }), example(eg.offer_name))}
                </div>
                  {priced && (
                    <Field
                      id={profileFieldId(`services.${i}.price_inr`)}
                      label={`${wording.price_label ?? "Price"} (₹)`}
                      error={inOurWords(errorAt(`services.${i}.price_inr`), row.price_inr, "Use digits only, like 400 or 99.50.")}
                    >
                      {(props) => (
                        <input
                          {...props}
                          aria-describedby={[priceHint, props["aria-describedby"]].filter(Boolean).join(" ")}
                          value={row.price_inr}
                          disabled={disabled}
                          inputMode="decimal"
                          placeholder={example(eg.offer_price)}
                          onChange={(e) => patch({ price_inr: e.target.value })}
                          className={`${FIELD} tabular-nums`}
                        />
                      )}
                    </Field>
                  )}
                  {line(`services.${i}.notes`, "Note", row.notes, (notes) => patch({ notes }), example(eg.offer_note))}
              </div>
              </div>
            )}
          </RowList>
        </div>
      );
    }
    case "faqs":
      return (
        <RowList
          noun="question"
          rows={draft.faqs}
          blank={blankFaq}
          addLabel="Add a question"
          empty="No questions yet."
          columns={1}
          disabled={disabled}
          onChange={(faqs) => onChange({ ...draft, faqs })}
        >
          {(row, i, patch) => (
            <>
              {line(`faqs.${i}.question`, "Question", row.question, (question) => patch({ question }), example(eg.faq_question))}
              {line(`faqs.${i}.answer`, "Answer", row.answer, (answer) => patch({ answer }))}
            </>
          )}
        </RowList>
      );
    case "staff":
      return (
        <RowList
          noun="person"
          rows={draft.staff}
          blank={blankStaff}
          addLabel="Add a person"
          empty="Nobody yet."
          columns={3}
          disabled={disabled}
          onChange={(staff) => onChange({ ...draft, staff })}
        >
          {(row, i, patch) => (
            <>
              {line(`staff.${i}.name`, "Name", row.name, (name) => patch({ name }), example(eg.staff_name))}
              {line(
                `staff.${i}.pronunciation`,
                "Said as",
                row.pronunciation,
                (pronunciation) => patch({ pronunciation }),
                example(eg.staff_spoken),
              )}
              {line(`staff.${i}.role`, "Role", row.role, (role) => patch({ role }), example(eg.staff_role))}
            </>
          )}
        </RowList>
      );
    case "booking":
      return (
        <Field
          id={profileFieldId("booking_rules")}
          label="Your rules"
          hint="Your agents follow this as written."
          error={errorAt("booking_rules")}
        >
          {(props) => (
            <textarea
              {...props}
              rows={4}
              maxLength={2000}
              value={draft.booking_rules}
              disabled={disabled}
              placeholder={example(eg.booking_rules)}
              onChange={(e) => onChange({ ...draft, booking_rules: e.target.value })}
              className={FIELD}
            />
          )}
        </Field>
      );
    case "facts":
      return <FactsEditor draft={draft} onChange={onChange} disabled={disabled} error={errorAt("facts")} />;
    case "contacts":
      return (
        <RowList
          noun="person"
          rows={draft.escalation_contacts}
          blank={blankContact}
          addLabel="Add a person"
          empty="Nobody yet."
          columns={3}
          disabled={disabled}
          onChange={(escalation_contacts) => onChange({ ...draft, escalation_contacts })}
        >
          {(row, i, patch) => (
            <>
              {line(`contacts.${i}.label`, "Name", row.name, (name) => patch({ name }), example(eg.contact_name))}
              <Field
                id={profileFieldId(`contacts.${i}.phone_e164`)}
                label="Mobile"
                error={inOurWords(errorAt(`contacts.${i}.phone_e164`), row.phone_e164, say("Enter a 10-digit mobile number."))}
              >
                {(props) => (
                  <PhoneField
                    {...props}
                    value={row.phone_e164}
                    disabled={disabled}
                    placeholder="+91 98765 43210"
                    onValue={(phone_e164) => patch({ phone_e164 })}
                  />
                )}
              </Field>
              {line(`contacts.${i}.note`, "When to call", row.hours, (hours) => patch({ hours }), "Weekdays, 9 to 6")}
            </>
          )}
        </RowList>
      );
    case "languages":
      return (
        <fieldset className="space-y-2">
          <legend className="sr-only">Languages</legend>
          {profileLanguageChoices(languages, draft.languages).map((option) => {
            const checked = draft.languages.includes(option.value);
            return (
              <label key={option.value} className="flex items-center gap-2 text-body text-ink touch:min-h-11">
                <input
                  id={profileFieldId(`languages.${option.value}`)}
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      languages: e.target.checked
                        ? [...draft.languages, option.value]
                        : draft.languages.filter((tag) => tag !== option.value),
                    })
                  }
                />
                {option.label}
              </label>
            );
          })}
          {errorAt("languages") && <FieldMessage id="profile-languages-error">{errorAt("languages")}</FieldMessage>}
        </fieldset>
      );
  }
}

/**
 * The business's own facts: first what its business type asks for (a shop's delivery areas,
 * a coaching centre's batch timings), each under its fixed name and left empty until it is
 * known; then any the owner names, as many as they need.
 */
function FactsEditor({
  draft,
  onChange,
  disabled,
  error,
}: {
  draft: ProfileDraft;
  onChange: (next: ProfileDraft) => void;
  disabled: boolean;
  error: string | undefined;
}) {
  const fixed = draft.facts.filter((row) => row.fixed);
  const own = draft.facts.filter((row) => !row.fixed);
  const setFixed = (index: number, value: string) =>
    onChange({
      ...draft,
      facts: [...fixed.map((row, i) => (i === index ? { ...row, value } : row)), ...own],
    });
  const setOwn = (rows: FactDraft[]) => onChange({ ...draft, facts: [...fixed, ...rows] });
  return (
    <div className="space-y-4">
      {fixed.map((row, i) => (
        <Field key={row.slot ?? i} id={profileFieldId(`facts.slot.${row.slot}`)} label={row.label} hint={row.hint}>
          {(props) => (
            <textarea
              {...props}
              rows={2}
              maxLength={1000}
              value={row.value}
              disabled={disabled}
              onChange={(e) => setFixed(i, e.target.value)}
              className={FIELD}
            />
          )}
        </Field>
      ))}
      <RowList
        noun="fact"
        rows={own}
        blank={blankFact}
        addLabel="Add your own"
        empty={fixed.length > 0 ? "Anything else callers ask? Add it here." : "Nothing yet."}
        columns={1}
        disabled={disabled}
        onChange={setOwn}
      >
        {(row, i, patch) => (
          <>
            <Field id={profileFieldId(`facts.own.${i}.label`)} label="Name" hint="Like Delivery areas or App link.">
              {(props) => (
                <input
                  {...props}
                  value={row.label}
                  maxLength={60}
                  disabled={disabled}
                  onChange={(e) => patch({ label: e.target.value })}
                  className={FIELD}
                />
              )}
            </Field>
            <Field id={profileFieldId(`facts.own.${i}.value`)} label="What your agents say">
              {(props) => (
                <textarea
                  {...props}
                  rows={2}
                  maxLength={1000}
                  value={row.value}
                  disabled={disabled}
                  onChange={(e) => patch({ value: e.target.value })}
                  className={FIELD}
                />
              )}
            </Field>
          </>
        )}
      </RowList>
      {error && <FieldMessage id="profile-facts-error">{error}</FieldMessage>}
    </div>
  );
}

/** The languages the profile offers: the server's list for this account, plus any the
 *  profile already holds that it no longer offers (a staged language switched off), so the
 *  owner can see and untick it rather than have it kept out of sight. */
export function profileLanguageChoices(
  offered: readonly LanguageChoice[],
  held: readonly LanguageChoice["value"][],
): LanguageChoice[] {
  const extra = held
    .filter((tag) => !offered.some((choice) => choice.value === tag))
    .map((tag) => ({ value: tag, label: LANGUAGE_NAMES[tag] }));
  return [...offered, ...extra];
}

/** A label as it reads mid-sentence: "Plan" becomes "plan", an acronym ("SIM plan") stays. */
export function inSentence(label: string): string {
  const [first = "", second = ""] = label;
  return second === second.toUpperCase() && second !== second.toLowerCase()
    ? label
    : first.toLowerCase() + label.slice(1);
}

/** "a plan", "an order": the article an owner would say before their own word. */
export function withArticle(noun: string): string {
  return `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
}

const WIRE_WORDS = /(needs to be at least 1 character|is not in the form we can accept)\.$/;

/** The server words a rule from the wire's name for a box ("Services item 1 name needs to be at
 *  least 1 character"). An empty box and a wrong shape are said here in the box's own terms; a
 *  sentence written for this very rule is kept. */
function inOurWords(said: string | undefined, value: string, shape?: string): string | undefined {
  if (said === undefined || !WIRE_WORDS.test(said)) return said;
  return value.trim() === "" ? "Fill this in, or remove the row." : (shape ?? said);
}

/** Whether the draft for one section can be sent, or the sentence that says why not. */
export function stepProblem(draft: ProfileDraft, step: SectionId): string | null {
  if (step === "hours") {
    const wrong = Object.values(hoursProblems(draft));
    if (wrong.includes(ONE_TIME)) return "Some days have only one time. Give both, or tick Closed.";
    if (wrong.length > 0) return "Check the second opening on the days marked.";
  }
  if (step === "facts") {
    const own = draft.facts.filter((row) => !row.fixed);
    if (own.some((row) => row.value.trim() !== "" && row.label.trim() === "")) {
      return "Give each fact a name.";
    }
    const names = draft.facts
      .filter((row) => row.value.trim() !== "")
      .map((row) => row.label.trim().toLocaleLowerCase());
    if (new Set(names).size !== names.length) return "Two facts have the same name. Give each its own.";
  }
  return null;
}
