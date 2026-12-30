"use client";

import { CircleHelp, EyeOff, ListChecks, TriangleAlert } from "lucide-react";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { InfoTip } from "@/components/console/infoTip";
import { Metric, MetricRow } from "@/components/console/metric";
import { OPEN_ROW_QUIET } from "@/components/console/openRowQuiet";
import { Section } from "@/components/console/section";
import { BASIS_NOTE, renderMeasurement, type QaReport } from "@/lib/api/quality";
import { StatusPill } from "@/components/console/statusPill";
import { formatCountOf } from "@/components/ui";

import { EVEN_ROWS, RowValue } from "@/components/console/rowValue";
import { FoldGroup, FoldSection } from "../campaigns/FoldSection";
import { QUALITY_COPY as COPY, monthEnding, tricky, trickyShort, verdictLine } from "./copy";

type ScenarioRow = NonNullable<QaReport["scenario_classes"]>[number];
type LimitRow = NonNullable<QaReport["known_limits"]>[number];

/**
 * The verdict, as the header's status. The headline is the DEFECT count, not the pass rate
 * (`scripts/qa_report.py`): the pass rate measures our offline stand-in extractor, the
 * defect count measures the promise we make. The words carry it; colour is the second
 * channel (WCAG 1.4.1).
 */
export function VerdictPill({ report }: { report: QaReport }) {
  const clean = report.defects === 0;
  return (
    <StatusPill wrap tone={clean ? "ok" : "stop"}>
      {verdictLine(report.defects, report.scenarios_total)}
    </StatusPill>
  );
}

const SCENARIO_COLUMNS: DataColumn<ScenarioRow>[] = [
  {
    id: "label",
    header: COPY.colTests,
    cell: (row) => (
      <>
        <span className="font-semibold text-ink">{row.label}</span>
        {/* On a phone the meaning folds under the label instead of scrolling sideways. */}
        <span className="mt-0.5 block text-ink-muted md:hidden">{row.meaning}</span>
      </>
    ),
  },
  { id: "count", header: COPY.colCount, align: "right", cell: (row) => row.count },
  {
    id: "meaning",
    header: COPY.colMeaning,
    hideBelow: "md", card: "none",
    cell: (row) => <span className="text-ink-muted">{row.meaning}</span>,
  },
];

const LIMIT_COLUMNS: DataColumn<LimitRow>[] = [
  { id: "label", header: COPY.colDetail, cell: (row) => <span className="font-semibold">{row.label}</span> },
  {
    id: "scenarios",
    header: COPY.colMissed,
    align: "right",
    cell: (row) => row.scenarios,
  },
];

/** One month's report: figures first, the tables after, the definitions disclosed. */
export function QualityReport({ report }: { report: QaReport }) {
  const scenarioClasses = report.scenario_classes ?? [];
  const knownLimits = report.known_limits ?? [];
  const captured = report.everything_captured.basis;
  // The server's own word on whether there was an earlier report to set this one against.
  const compared = report.trend === "measured";
  const notes = [
    captured === "measured" ? "" : BASIS_NOTE[captured],
    BASIS_NOTE[report.trend] ? `${COPY.sinceLast} ${BASIS_NOTE[report.trend]}` : "",
  ].filter(Boolean);
  return (
    <>
      <Section
        panel
        title={monthEnding(monthEndLabel(report.as_of))}
        description={COPY.description}
        descriptionOnPhone
        info={<p>{COPY.descriptionTip}</p>}
      >
        <div className="space-y-4">
          {report.defects > 0 && <p className="text-body text-danger">{COPY.fixing}</p>}
          {/* Three figures: two to a line on a phone left a hole beside the third. */}
          <MetricRow className="max-sm:grid-cols-1!">
            <Metric label={COPY.problems} value={String(report.defects)} />
            <Metric label={COPY.captured} value={renderMeasurement(report.everything_captured)} />
            <Metric
              label={COPY.blank}
              value={renderMeasurement(report.field_left_blank)}
              hint={
                <>
                  {COPY.blankHint}{" "}
                  <InfoTip label="a blank field">
                    <p>{COPY.blankTip}</p>
                  </InfoTip>
                </>
              }
            />
          </MetricRow>
          {notes.length > 0 ? (
            <div className="space-y-1 text-meta text-ink-muted">
              {notes.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
          ) : null}
        </div>
      </Section>

      <div className="sm:pt-1">
        {/* The line Open all stands on. */}
        <p className="mb-3 px-0.5 text-body font-semibold text-ink-muted sm:flex sm:h-9 sm:items-center touch:sm:h-12">What is in this report</p>
        <FoldGroup rows className={`${EVEN_ROWS} ${OPEN_ROW_QUIET}`}>
          <FoldSection
            id="quality-tested"
            title={COPY.testedTitle}
            tone="script"
            icon={ListChecks}
            value={<RowValue>{`${formatCountOf(report.scenarios_total, "practice call")}, ${trickyShort(report.red_team)}`}</RowValue>}
          >
            <p className="mb-3 flex items-center gap-1 text-meta text-ink-muted">
              {tricky(report.red_team)}
              <InfoTip label="trick calls" className="-my-1">
                <p>{COPY.trickyTip}</p>
              </InfoTip>
            </p>
            <DataTable
              label={COPY.tableLabel}
              columns={SCENARIO_COLUMNS}
              rows={scenarioClasses}
              getRowId={(row) => String(row.scenario)}
            />
          </FoldSection>

          <FoldSection
            id="quality-limits"
            title={COPY.limitsTitle}
            tone="compliance"
            icon={TriangleAlert}
            done={knownLimits.length === 0}
            info={
              knownLimits.length > 0 ? (
                <>
                  <p>{COPY.limitsIntro}</p>
                  <p>{COPY.limitsWhy}</p>
                </>
              ) : undefined
            }
            value={<RowValue>{knownLimits.length > 0 ? knownLimits.map((limit) => limit.label).join(", ") : COPY.limitsShort}</RowValue>}
          >
            {knownLimits.length === 0 ? (
              <p className="text-body text-ink-muted">{COPY.limitsNone}</p>
            ) : (
              <DataTable
                label={COPY.limitsLabel}
                columns={LIMIT_COLUMNS}
                rows={knownLimits}
                getRowId={(row) => row.label}
              />
            )}
          </FoldSection>

          <FoldSection
            id="quality-problem"
            title={COPY.defectTitle}
            tone="task"
            icon={CircleHelp}
            value={<RowValue>{COPY.defectSubtitle}</RowValue>}
          >
            <ul className="max-w-prose list-disc space-y-1 pl-6 text-body text-ink-muted">
              <li>
                A detail saved <strong>wrong</strong>, like a wrong number
              </li>
              <li>
                A detail <strong>made up</strong> the caller never gave
              </li>
              <li>
                <strong>Recording or AI notice</strong> missed, or a no-calls request ignored
              </li>
              <li>
                Personal details <strong>left showing</strong> in a transcript
              </li>
            </ul>
          </FoldSection>
          <FoldSection
            id="quality-not"
            title={COPY.notTitle}
            tone="materials"
            icon={EyeOff}
            value={<RowValue>{compared ? COPY.notSubtitle : COPY.notSubtitleNoTrend}</RowValue>}
          >
            <ul className="max-w-prose list-disc space-y-1 pl-6 text-body text-ink-muted">
              <li>
                <strong>Not your live calls.</strong> Your dashboard shows those.
              </li>
              <li>
                <strong>Nothing from a real call.</strong> We write the practice callers.
              </li>
              {compared ? null : (
                <li>
                  <strong>Not a trend yet.</strong> Needs two reports to compare.
                </li>
              )}
            </ul>
          </FoldSection>
        </FoldGroup>
      </div>
    </>
  );
}

/**
 * The API's `as_of` as a `Date` that means the SAME CALENDAR DAY in every timezone, or
 * null when the string is not one.
 *
 * `as_of` is a CALENDAR DATE (`format: date` — `scripts/qa_report.py` types it `date`),
 * and the trap `c/[slug]/page.tsx::formatDayLabel` records applies to it: `new
 * Date("2026-09-01")` parses as midnight UTC and then renders in the BROWSER's zone, so
 * a reader west of UTC was shown "August 2026" over September's report. It is the month
 * name on a document this product sends a client monthly to prove the agent was tested,
 * and nothing else on the page would contradict it.
 *
 * So the instant is BUILT in UTC and READ back in UTC by both labels below: the two
 * cancel, and the output is the day the string names wherever the reader is. `Intl` is
 * still what names the month, because "August" is a translation and a hand-written table
 * would be a second one.
 *
 * The parts are checked rather than the constructed instant: `Date.UTC` rolls a month of
 * 13 forward into the next year instead of refusing it, so the "Invalid Date"
 * fall-through a `new Date(string)` gives for free does not exist here.
 */
function calendarDay(asOf: string): Date | null {
  const [year, month, day] = asOf.split("-");
  const yearNumber = Number(year);
  const monthIndex = Number(month) - 1;
  const dayNumber = Number(day);
  if (!Number.isInteger(yearNumber) || !Number.isInteger(monthIndex)) return null;
  if (!Number.isInteger(dayNumber) || monthIndex < 0 || monthIndex > 11) return null;
  if (dayNumber < 1 || dayNumber > 31) return null;
  return new Date(Date.UTC(yearNumber, monthIndex, dayNumber));
}

/** "August 2026" — the month picker's label, in the reader's own words rather than a date. */
export function monthLabel(asOf: string): string {
  const at = calendarDay(asOf);
  if (at === null) return asOf;
  return at.toLocaleDateString("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
}

/**
 * "31 July 2026" — the day the report's month ends on.
 *
 * The line under the report used to interpolate `as_of` RAW, so the sentence a client
 * reads to find out which month they are looking at said "For the month ending
 * 2026-07-31" while the chip two inches above it said "July 2026". An ISO date is a wire
 * format: an owner reading dates as DD-MM-YYYY has to stop and work out which end the
 * year is on, and the two spellings of one fact on one screen is the drift that
 * eventually has them disagreeing.
 */
export function monthEndLabel(asOf: string): string {
  const at = calendarDay(asOf);
  if (at === null) return asOf;
  return at.toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
