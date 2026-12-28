import { dayLevel } from "./stressDay.ts";
import type {
  Alert,
  StressClassification,
  StressLevel,
  TelemetryReading,
} from "../../../../packages/shared/types/index.ts";

// ASSUMPTION: docs/05 lists "Reports" as a core view but no doc defines their content.
// This report is a per-dog period summary for clinic review: reading coverage, vital
// ranges, time-at-stress-level breakdown, and alert counts. Decision support, not
// diagnosis — the page carries that framing explicitly.

export interface VitalSummary {
  avg: number;
  min: number;
  max: number;
}

export interface DogReport {
  readingCount: number;
  invalidReadingCount: number;
  heartRate: VitalSummary | null;
  respiratoryRate: VitalSummary | null;
  /** Environmental + behavioral vitals — parity with the mobile PDF health
   * record's 6-row vitals table (apps/mobile/lib/util/exports.dart). */
  motion: VitalSummary | null;
  ambientTemperature: VitalSummary | null;
  /** Classification counts per level (every level present, zero-filled). */
  stressBreakdown: Record<StressLevel, number>;
  classificationCount: number;
  /** Level with the most classifications in the period, ties going to the calmer level. */
  dominantLevel: StressLevel | null;
  alertCount: number;
  openAlertCount: number;
  alertsBySeverity: Record<string, number>;
}

const LEVELS: StressLevel[] = ["calm", "mild", "moderate", "high"];

function summarize(values: number[]): VitalSummary | null {
  if (values.length === 0) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    avg: Math.round((sum / values.length) * 10) / 10,
    // Not Math.min(...values): a month of readings is too many arguments.
    min: values.reduce((a, b) => Math.min(a, b), Infinity),
    max: values.reduce((a, b) => Math.max(a, b), -Infinity),
  };
}

/** Abnormal-pattern highlights (docs/05 §3). Strictly observational: surfaces
 * only nonzero facts the pipeline already produced (classifier levels, alert
 * status, intake validation) — no clinical thresholds are invented here and
 * nothing reads as a diagnosis. Empty array = nothing flagged. */
export function buildHighlights(report: DogReport, dogName: string): string[] {
  const highlights: string[] = [];
  const elevated = report.stressBreakdown.moderate + report.stressBreakdown.high;
  if (elevated > 0) {
    const pct = Math.round((elevated / report.classificationCount) * 100);
    highlights.push(
      `${dogName} was classified at moderate or high stress in ${elevated} of ` +
        `${report.classificationCount} classifications (${pct}%).`,
    );
  }
  if (report.openAlertCount > 0) {
    highlights.push(
      `${report.openAlertCount} of ${report.alertCount} alerts from this period ` +
        `${report.openAlertCount === 1 ? "is" : "are"} still open.`,
    );
  }
  if (report.invalidReadingCount > 0) {
    highlights.push(
      `${report.invalidReadingCount} ${report.invalidReadingCount === 1 ? "reading was" : "readings were"} ` +
        `flagged invalid by intake validation; impossible values were not used.`,
    );
  }
  if (report.readingCount > 0 && report.classificationCount === 0) {
    highlights.push("Readings arrived in this period but no stress classifications were recorded.");
  }
  return highlights;
}

export function buildDogReport(
  readings: TelemetryReading[],
  classifications: StressClassification[],
  alerts: Alert[],
): DogReport {
  const stressBreakdown = Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<
    StressLevel,
    number
  >;
  for (const c of classifications) stressBreakdown[c.stress_level] += 1;

  let dominantLevel: StressLevel | null = null;
  for (const level of LEVELS) {
    if (
      classifications.length > 0 &&
      (dominantLevel === null || stressBreakdown[level] > stressBreakdown[dominantLevel])
    ) {
      dominantLevel = level;
    }
  }

  const alertsBySeverity: Record<string, number> = {};
  for (const a of alerts) {
    alertsBySeverity[a.severity] = (alertsBySeverity[a.severity] ?? 0) + 1;
  }

  const pick = (get: (r: TelemetryReading) => number | null) =>
    readings.map(get).filter((v): v is number => v !== null);

  return {
    readingCount: readings.length,
    invalidReadingCount: readings.filter((r) => !r.is_valid).length,
    heartRate: summarize(pick((r) => r.heart_rate_bpm)),
    respiratoryRate: summarize(pick((r) => r.respiratory_rate_bpm)),
    motion: summarize(pick((r) => r.motion_activity)),
    ambientTemperature: summarize(pick((r) => r.ambient_temperature_c)),
    stressBreakdown,
    classificationCount: classifications.length,
    dominantLevel,
    alertCount: alerts.length,
    openAlertCount: alerts.filter((a) => a.status === "open").length,
    alertsBySeverity,
  };
}

/** One observational line for a period. Reports what the data showed, never why.
 * The calendar's rule names the level, which can be a minority, so only a majority
 * is called "mostly". */
export function reportHeadline(report: DogReport): string {
  const level = dayLevel({ day: "", avg_motion: null, ...report.stressBreakdown });
  if (!level) return "No stress readings in this period";
  if (level === "calm") return "Mostly calm in this period";
  const majority = report.stressBreakdown[level] > report.classificationCount / 2;
  return `${majority ? "Mostly" : "Some"} ${level} stress in this period`;
}

/** What a report covers. */
export interface ReportPeriod {
  from: Date;
  /** The last moment covered. */
  to: Date;
  /** Midnight after the last day, the exclusive end for queries. Only picked dates
   * have one: a preset runs up to now. */
  until?: Date;
}

/** First and last day as YYYY-MM-DD. */
export interface DayRange {
  from: string;
  to: string;
}

/** The local calendar day of a moment, as YYYY-MM-DD. */
export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Local midnight at the start of a date's day, or `offset` days after it. */
const localMidnight = (date: Date, offset = 0) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);

export function lastHours(hours: number, now = new Date()): ReportPeriod {
  return { from: new Date(now.getTime() - hours * 60 * 60 * 1000), to: now };
}

/** Two picked days, both included in full, in either order. */
export function pickedDays(a: Date, b: Date): ReportPeriod {
  const [first, last] = a <= b ? [a, b] : [b, a];
  const until = localMidnight(last, 1);
  return { from: localMidnight(first), to: new Date(until.getTime() - 1), until };
}

/** The period in plain words: "Oct 25 – Nov 6, 2026", or one date for a single day.
 * A preset starts and stops mid-day, so it keeps its times. */
export function periodLabel({ from, to, until }: ReportPeriod): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(!until && { hour: "numeric", minute: "2-digit", hour12: true }),
  }).formatRange(from, to);
}
