import { friendlyError } from "../../lib/errors.ts";
import { useEffect, useState } from "react";
import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { Calendar as CalendarIcon, PawPrint, Printer, Search } from "lucide-react";
import { supabase } from "../../lib/supabaseClient.ts";
import {
  fetchAlertsSince,
  fetchClassificationsSince,
  fetchDogs,
  fetchTelemetrySince,
  getMediaSignedUrl,
} from "../../lib/queries.ts";
import { fetchClinics } from "../../lib/adminQueries.ts";
import { alertDetails, alertHeadline } from "../../lib/alertCopy.ts";
import {
  buildDogReport,
  buildHighlights,
  dayKey,
  lastHours,
  periodLabel,
  pickedDays,
  reportHeadline,
  type DayRange,
  type DogReport,
  type ReportPeriod,
  type VitalSummary,
} from "../../lib/report.ts";
import { StressLevelBadge, stressLevelColor } from "../../components/StressLevelBadge.tsx";
import { StressCalendar } from "../../components/StressCalendar.tsx";
import { TelemetryChart } from "../../components/TelemetryChart.tsx";
import { Card, CardContent } from "../../components/ui/card.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Calendar } from "../../components/ui/calendar.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Table, TBody, Td, Th, THead, Tr } from "../../components/ui/table.tsx";
import { EmptyState } from "../../components/ui/empty-state.tsx";
import { CardSkeleton } from "../../components/ui/skeleton.tsx";
import { cn } from "../../lib/cn.ts";
import type {
  Alert,
  Clinic,
  Dog,
  StressLevel,
  TelemetryReading,
} from "../../../../../packages/shared/types/index.ts";

const PERIODS = [
  { label: "Last 24 hours", hours: 24 },
  { label: "Last 7 days", hours: 24 * 7 },
  { label: "Last 30 days", hours: 24 * 30 },
];

const LEVELS: StressLevel[] = ["calm", "mild", "moderate", "high"];

const CLOCK = { hour: "numeric", minute: "2-digit", hour12: true } as const;
const chartTime = new Intl.DateTimeFormat(undefined, { ...CLOCK, second: "2-digit" }).format;
const chartDateTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  ...CLOCK,
}).format;
const dateRange = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const DAY_MS = 24 * 60 * 60 * 1000;

/** "0%" would say a rare level never happened. */
const shareText = (count: number, pct: number) => (count > 0 && pct === 0 ? "<1%" : `${pct}%`);

/** What the user chose: a preset counted back from now, or picked dates. */
type Range = { hours: number } | ReportPeriod;

const periodOf = (range: Range) => ("hours" in range ? lastHours(range.hours) : range);
const daysOf = ({ from, to }: ReportPeriod): DayRange => ({ from: dayKey(from), to: dayKey(to) });

function MetricRow({
  label,
  unit,
  summary,
  decimals = 0,
}: {
  label: string;
  unit: string;
  summary: VitalSummary | null;
  decimals?: number;
}) {
  const fmt = (n: number) => n.toFixed(decimals);
  return (
    <Tr>
      <Td className="font-medium text-ink">{label}</Td>
      <Td className="text-ink-muted">{unit}</Td>
      <Td className="tabular-nums text-ink-muted">{summary ? fmt(summary.min) : "—"}</Td>
      <Td className="tabular-nums font-semibold text-ink">{summary ? fmt(summary.avg) : "—"}</Td>
      <Td className="tabular-nums text-ink-muted">{summary ? fmt(summary.max) : "—"}</Td>
    </Tr>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-3 mt-6 break-after-avoid border-b-2 border-brand pb-1 text-xs font-bold uppercase tracking-widest text-brand-ink">
      {children}
    </h3>
  );
}

function InfoField({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <p className="m-0 mb-1 text-xs leading-relaxed text-ink">
      <span className="font-bold text-brand-ink">{label}: </span>
      {value && value.trim() !== "" ? value : "—"}
    </p>
  );
}

function InfoPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-[12rem] flex-1 rounded-md bg-brand-soft p-4">
      <p className="m-0 mb-2 text-[10px] font-bold uppercase tracking-widest text-brand">
        {title}
      </p>
      {children}
    </div>
  );
}

function ageYears(birthdate: string | null): number | null {
  if (!birthdate) return null;
  const born = new Date(birthdate);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let years = now.getFullYear() - born.getFullYear();
  const beforeBirthdayThisYear =
    now.getMonth() < born.getMonth() ||
    (now.getMonth() === born.getMonth() && now.getDate() < born.getDate());
  if (beforeBirthdayThisYear) years -= 1;
  return years < 0 ? null : years;
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

/** Two clicks pick the report's days, and nothing changes until the second one. */
function DayRangeCalendar({
  period,
  onPick,
}: {
  period: ReportPeriod;
  onPick: (picked: ReportPeriod) => void;
}) {
  const [first, setFirst] = useState<Date>();
  const months = window.innerWidth < 640 ? 1 : 2; // two don't fit beside each other on a phone
  return (
    <>
      <Calendar
        mode="range"
        initialFocus
        numberOfMonths={months}
        defaultMonth={new Date(period.to.getFullYear(), period.to.getMonth() + 1 - months)}
        toDate={new Date()}
        selected={first ? { from: first } : period}
        onSelect={(_range, day) => (first ? onPick(pickedDays(first, day)) : setFirst(day))}
      />
      {/* w-0 min-w-full: wraps to the calendar's width instead of stretching the popover. */}
      <p className="m-0 w-0 min-w-full border-t border-hairline px-3 py-2 text-xs text-ink-muted">
        Click the first day, then the last. For one day, click it twice.
      </p>
    </>
  );
}

export function Reports() {
  const [dogs, setDogs] = useState<Dog[]>([]);
  const [clinics, setClinics] = useState<Map<string, Clinic>>(new Map());
  const [dogId, setDogId] = useState<string>("");
  const [dogSearch, setDogSearch] = useState("");
  const [range, setRange] = useState<Range>({ hours: 24 });
  const [showRecord, setShowRecord] = useState(false);
  const [report, setReport] = useState<DogReport | null>(null);
  const [readings, setReadings] = useState<TelemetryReading[]>([]);
  const [periodAlerts, setPeriodAlerts] = useState<Alert[]>([]);
  const [period, setPeriod] = useState<ReportPeriod | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchDogs(supabase)
      .then((rows) => {
        setDogs(rows);
        if (rows.length > 0) setDogId((prev) => prev || rows[0].id);
      })
      .catch((err) => setError(friendlyError(err, "load dogs")));

    fetchClinics(supabase)
      .then((rows) => setClinics(new Map(rows.map((c) => [c.id, c]))))
      .catch(() => {});
  }, []);

  const dog = dogs.find((d) => d.id === dogId) ?? null;

  // The picker shows the chosen dog, and typing narrows its native list.
  useEffect(() => {
    if (dog) setDogSearch(dog.name);
  }, [dog]);

  const pickDog = (value: string) => {
    setDogSearch(value);
    const match = dogs.find((d) => d.name.toLowerCase() === value.trim().toLowerCase());
    if (match) setDogId(match.id);
  };

  useEffect(() => {
    setPhotoUrl(null);
    if (!dog?.photo_path) return;
    let cancelled = false;
    getMediaSignedUrl(supabase, dog.photo_path)
      .then((url) => {
        if (!cancelled) setPhotoUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [dog?.photo_path]);

  useEffect(() => {
    if (!dogId) return;
    let stale = false; // a slow answer must not replace a newer one
    const generate = async () => {
      setLoading(true);
      setError(null);
      try {
        const next = periodOf(range);
        const since = next.from.toISOString();
        const until = next.until?.toISOString();
        const [periodReadings, classifications, alerts] = await Promise.all([
          fetchTelemetrySince(supabase, dogId, since, until),
          fetchClassificationsSince(supabase, dogId, since, until),
          fetchAlertsSince(supabase, dogId, since, until),
        ]);
        if (stale) return;
        setReport(buildDogReport(periodReadings, classifications, alerts));
        setReadings(periodReadings);
        setPeriodAlerts(alerts);
        setPeriod(next);
      } catch (err) {
        if (stale) return;
        setReport(null); // the old numbers would pass for this period's
        setError(friendlyError(err, "build the report"));
      } finally {
        if (!stale) setLoading(false);
      }
    };
    generate();
    return () => {
      stale = true;
    };
  }, [dogId, range]);

  const preset = "hours" in range ? range.hours : null;
  const chosen = periodOf(range);
  const dates = dateRange.formatRange(chosen.from, chosen.to);

  const clinic = dog?.clinic_id ? clinics.get(dog.clinic_id) : null;
  const age = dog ? ageYears(dog.birthdate) : null;
  const highlights = report && dog ? buildHighlights(report, dog.name) : [];
  const periodText = period && periodLabel(period);
  const fmtDate = (d: Date) =>
    d.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      ...CLOCK,
    });

  return (
    <div className="flex flex-col gap-5">
      <h1 className="m-0 text-2xl font-bold text-ink print-hidden">Analytics &amp; Reports</h1>

      <Card className="print-hidden">
        <CardContent className="flex flex-wrap items-center gap-2 p-3">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
            <Input
              list="report-dogs"
              aria-label="Patient"
              placeholder="Search dog by name or breed..."
              value={dogSearch}
              onFocus={(e) => e.target.select()}
              onChange={(e) => pickDog(e.target.value)}
              onBlur={() => dog && setDogSearch(dog.name)}
              className="pl-8 text-xs"
            />
            <datalist id="report-dogs">
              {dogs.map((d) => (
                <option key={d.id} value={d.name} label={d.breed ?? undefined} />
              ))}
            </datalist>
          </div>
          {PERIODS.map((p) => (
            <button
              key={p.hours}
              type="button"
              aria-pressed={preset === p.hours}
              onClick={() => setRange({ hours: p.hours })}
              className={cn(
                "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                preset === p.hours
                  ? "border-brand bg-brand text-white"
                  : "border-hairline bg-surface text-ink-muted hover:bg-surface-alt hover:text-ink",
              )}
            >
              {p.label}
            </button>
          ))}
          <Popover className="w-full sm:w-auto">
            <PopoverButton
              as={Button}
              variant="outline"
              aria-label={`Dates: ${dates}`}
              className="w-full justify-start rounded-sm px-3 text-xs font-medium"
            >
              <CalendarIcon size={14} className="text-ink-muted" aria-hidden="true" /> {dates}
            </PopoverButton>
            <PopoverPanel
              anchor={{ to: "bottom start", gap: 4, padding: 16 }}
              className="print-hidden z-50 rounded-md border border-hairline bg-surface shadow-card motion-safe:animate-[ff-pop_var(--ff-motion-fast)_var(--ff-motion-easing)]"
            >
              {({ close }) => (
                <DayRangeCalendar
                  period={chosen}
                  onPick={(picked) => {
                    setRange(picked);
                    close();
                  }}
                />
              )}
            </PopoverPanel>
          </Popover>
          <Button variant="secondary" size="sm" className="ml-auto" onClick={() => window.print()}>
            <Printer size={14} aria-hidden="true" /> Print / save PDF
          </Button>
        </CardContent>
      </Card>

      {error && (
        <p role="alert" className="rounded-sm bg-high-soft px-3 py-2 text-sm text-high-fg">
          {error}
        </p>
      )}
      {loading && <CardSkeleton lines={5} />}

      {!loading && report && dog && period && (
        <div className="print-hidden flex flex-col gap-4">
          <Card>
            <CardContent className="p-4">
              <h2 className="m-0 text-lg font-bold text-ink">{reportHeadline(report)}</h2>
              <p className="m-0 text-sm text-ink-muted">
                <span className="font-medium text-ink">{periodText}</span> · {report.readingCount}{" "}
                readings
                {report.alertCount > 0 &&
                  `, ${report.openAlertCount} of ${report.alertCount} alerts still open`}
                .
                {report.invalidReadingCount > 0 &&
                  ` ${report.invalidReadingCount} ${
                    report.invalidReadingCount === 1 ? "reading was" : "readings were"
                  } flagged invalid; impossible values were left out.`}
              </p>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-[6fr_5fr]">
            <Card>
              <CardContent className="p-4">
                <StressCalendar dogId={dog.id} range={daysOf(period)} />
              </CardContent>
            </Card>

            {report.readingCount === 0 ? (
              <Card>
                <CardContent>
                  <EmptyState>
                    {dog.name} has no readings for {periodText}. Days with readings are colored in
                    the calendar.
                  </EmptyState>
                </CardContent>
              </Card>
            ) : (
              <div className="flex flex-col gap-4">
                <Card>
                  <CardContent className="flex flex-col gap-2 p-4">
                    <h3 className="m-0 text-base font-semibold text-ink">Stress mix</h3>
                    {LEVELS.map((level) => {
                      const pct =
                        report.classificationCount > 0
                          ? Math.round((report.stressBreakdown[level] / report.classificationCount) * 100)
                          : 0;
                      return (
                        <div key={level} className="grid grid-cols-[5rem_1fr_2.5rem] items-center gap-2 text-xs">
                          <span className="capitalize text-ink">{level}</span>
                          <span className="h-2 overflow-hidden rounded-full bg-surface-alt">
                            <span
                              className="block h-full rounded-full"
                              style={{ width: `${pct}%`, background: `var(--ff-status-${level}-fg)` }}
                            />
                          </span>
                          <span className="text-right tabular-nums text-ink-muted">
                            {shareText(report.stressBreakdown[level], pct)}
                          </span>
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-2">
                    <Table>
                      <THead>
                        <Tr className="border-t-0">
                          <Th>Vital</Th>
                          <Th>Unit</Th>
                          <Th>Min</Th>
                          <Th>Avg</Th>
                          <Th>Max</Th>
                        </Tr>
                      </THead>
                      <TBody>
                        <MetricRow label="Heart" unit="bpm" summary={report.heartRate} />
                        <MetricRow label="Breathing" unit="br/min" summary={report.respiratoryRate} />
                      </TBody>
                    </Table>
                  </CardContent>
                </Card>
              </div>
            )}
          </div>

          <Button
            variant="secondary"
            className="self-start"
            aria-expanded={showRecord}
            onClick={() => setShowRecord((value) => !value)}
          >
            {showRecord ? "Hide full record" : "Show full record"}
          </Button>
        </div>
      )}

      {!loading && report && dog && period && (
        // Closed means invisible, not display: none: a chart with no width on screen prints blank.
        <Card
          className={cn(
            "print-plain",
            !showRecord &&
              "invisible h-0 overflow-hidden print:visible print:h-auto print:overflow-visible",
          )}
        >
          <CardContent className="p-6 print:p-1">
            {/* Record Masthead */}
            <div className="print-color-exact print-avoid-break flex flex-wrap items-end justify-between gap-4 rounded-md bg-brand p-4 text-white">
              <div>
                <p className="m-0 flex items-center gap-2 text-lg font-bold">
                  <PawPrint size={18} /> FurFeel
                </p>
                <p className="m-0 text-xs">Canine stress monitoring</p>
              </div>
              <div className="text-right">
                <p className="m-0 text-xs font-bold uppercase tracking-widest">Health record</p>
                <p className="m-0 text-xs">Issued {fmtDate(new Date())}</p>
              </div>
            </div>
            <p className="m-0 mt-2 text-xs text-ink-muted">
              Monitoring period {periodText} · {report.readingCount} readings ·{" "}
              {report.classificationCount} stress assessments
            </p>

            {/* Patient identity strip */}
            <div className="mt-4 flex items-center gap-4 print-avoid-break">
              <span className="block h-14 w-14 flex-shrink-0 overflow-hidden rounded-pill bg-surface ring-2 ring-brand">
                {photoUrl ? (
                  <img src={photoUrl} alt={dog.name} className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-brand">
                    <PawPrint size={24} />
                  </span>
                )}
              </span>
              <div>
                <h2 className="m-0 flex items-center gap-2 text-xl font-bold text-ink">
                  {dog.name}
                  {report.dominantLevel && <StressLevelBadge level={report.dominantLevel} />}
                </h2>
                <p className="m-0 text-sm text-ink-muted">{dog.breed ?? "Breed not recorded"}</p>
              </div>
            </div>

            {/* Patient / clinic info panels */}
            <div className="mt-4 flex flex-wrap gap-3 print-avoid-break">
              <InfoPanel title="Patient">
                <InfoField label="Name" value={dog.name} />
                <InfoField label="Breed" value={dog.breed} />
                <InfoField
                  label="Sex"
                  value={dog.sex && dog.sex !== "unknown" ? capitalize(dog.sex) : null}
                />
                <InfoField
                  label="Date of birth"
                  value={dog.birthdate ? `${dog.birthdate}${age !== null ? ` (${age} y)` : ""}` : null}
                />
                <InfoField
                  label="Weight"
                  value={dog.weight_kg != null ? `${dog.weight_kg} kg` : null}
                />
              </InfoPanel>
              <InfoPanel title="Veterinary clinic">
                {clinic ? (
                  <>
                    <InfoField label="Clinic" value={clinic.name} />
                    <InfoField label="Address" value={clinic.address} />
                    <InfoField label="Contact" value={clinic.contact_number} />
                  </>
                ) : (
                  <p className="m-0 text-xs text-ink-muted">Home monitoring — no clinic linked.</p>
                )}
              </InfoPanel>
            </div>

            {report.readingCount === 0 ? (
              <EmptyState>
                {dog.name} has no readings for {periodText}, so there is nothing to summarize 🐾
              </EmptyState>
            ) : (
              <>
                <SectionTitle>Monitoring summary</SectionTitle>
                <p className="m-0 text-sm text-ink">
                  {report.readingCount} readings
                  {report.invalidReadingCount > 0 &&
                    ` (${report.invalidReadingCount} flagged invalid)`}
                  , {report.classificationCount} stress classifications, {report.alertCount} alerts (
                  {report.openAlertCount} still open).
                </p>

                {/* 🫀 Physiological Vital Signs Section */}
                <SectionTitle>Physiological Vital Signs</SectionTitle>
                <div className="max-w-2xl print-avoid-break">
                  <Table>
                    <THead>
                      <Tr className="border-t-0">
                        <Th>Vital Sign</Th>
                        <Th>Unit</Th>
                        <Th>Min</Th>
                        <Th>Average</Th>
                        <Th>Max</Th>
                      </Tr>
                    </THead>
                    <TBody>
                      <MetricRow label="Heart rate" unit="bpm" summary={report.heartRate} />
                      <MetricRow
                        label="Respiratory rate"
                        unit="breaths/min"
                        summary={report.respiratoryRate}
                      />
                    </TBody>
                  </Table>
                </div>

                {/* 🐾 Physical Movement & Activity Assessment Section */}
                <SectionTitle>Physical Movement &amp; Activity</SectionTitle>
                <div className="max-w-2xl print-avoid-break">
                  <Table>
                    <THead>
                      <Tr className="border-t-0">
                        <Th>Metric</Th>
                        <Th>Unit</Th>
                        <Th>Min</Th>
                        <Th>Average</Th>
                        <Th>Max</Th>
                      </Tr>
                    </THead>
                    <TBody>
                      <MetricRow
                        label="Motion activity"
                        unit="index 0–1"
                        summary={report.motion}
                        decimals={2}
                      />
                    </TBody>
                  </Table>
                </div>

                {/* 🌡️ Ambient Environment Context Section */}
                <SectionTitle>Ambient Environment Context</SectionTitle>
                <div className="max-w-2xl print-avoid-break">
                  <Table>
                    <THead>
                      <Tr className="border-t-0">
                        <Th>Parameter</Th>
                        <Th>Unit</Th>
                        <Th>Min</Th>
                        <Th>Average</Th>
                        <Th>Max</Th>
                      </Tr>
                    </THead>
                    <TBody>
                      <MetricRow
                        label="Ambient temperature"
                        unit="°C"
                        summary={report.ambientTemperature}
                        decimals={1}
                      />
                    </TBody>
                  </Table>
                </div>

                <SectionTitle>Telemetry trends</SectionTitle>
                <div className="print-avoid-break">
                  <TelemetryChart
                    readings={readings}
                    formatTime={
                      period.to.getTime() - period.from.getTime() > DAY_MS ? chartDateTime : chartTime
                    }
                  />
                </div>

                {/* Stress distribution */}
                <SectionTitle>Stress distribution</SectionTitle>
                <div className="max-w-2xl print-avoid-break">
                  <Table>
                    <THead>
                      <Tr className="border-t-0">
                        <Th>Level</Th>
                        <Th>Readings</Th>
                        <Th>Share</Th>
                        <Th></Th>
                      </Tr>
                    </THead>
                    <TBody>
                      {LEVELS.map((level) => {
                        const count = report.stressBreakdown[level];
                        const pct =
                          report.classificationCount > 0
                            ? Math.round((count / report.classificationCount) * 100)
                            : 0;
                        return (
                          <Tr key={level}>
                            <Td>
                              <StressLevelBadge level={level} />
                            </Td>
                            <Td className="tabular-nums">{count}</Td>
                            <Td className="tabular-nums text-ink-muted">{shareText(count, pct)}</Td>
                            <Td className="w-32">
                              <div className="print-color-exact h-2.5 w-full overflow-hidden rounded-pill bg-surface-alt">
                                <div
                                  className="print-color-exact h-full rounded-pill transition-[width] duration-slow"
                                  style={{ width: `${pct}%`, backgroundColor: stressLevelColor(level) }}
                                />
                              </div>
                            </Td>
                          </Tr>
                        );
                      })}
                    </TBody>
                  </Table>
                </div>
              </>
            )}

            {/* Alerts in this period: a silent collar raises some without any readings */}
            {(report.readingCount > 0 || periodAlerts.length > 0) && (
              <>
                <SectionTitle>Alerts in this period</SectionTitle>
                {periodAlerts.length === 0 ? (
                  <p className="m-0 text-sm text-ink">
                    No alerts were raised in this period.
                  </p>
                ) : (
                  <>
                    <Table>
                      <THead>
                        <Tr className="border-t-0">
                          <Th>Date</Th>
                          <Th>Severity</Th>
                          <Th>Alert</Th>
                        </Tr>
                      </THead>
                      <TBody>
                        {periodAlerts.slice(-20).reverse().map((a) => (
                          <Tr key={a.id} className="print-avoid-break">
                            <Td className="tabular-nums text-ink-muted sm:whitespace-nowrap">
                              {fmtDate(new Date(a.created_at))}
                            </Td>
                            <Td>
                              <span
                                className={cn(
                                  "text-xs font-bold capitalize",
                                  a.severity === "critical"
                                    ? "text-high-fg"
                                    : a.severity === "warning"
                                      ? "text-moderate-fg"
                                      : "text-ink-muted",
                                )}
                              >
                                {a.severity}
                              </span>
                            </Td>
                            <Td>
                              {alertHeadline(a.type) ?? alertDetails(a.message)}
                              {alertHeadline(a.type) && (
                                <span className="block text-xs text-ink-muted">
                                  {alertDetails(a.message)}
                                </span>
                              )}
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                    {periodAlerts.length > 20 && (
                      <p className="m-0 mt-2 text-xs text-ink-muted">
                        Showing the 20 most recent of {periodAlerts.length} alerts.
                      </p>
                    )}
                  </>
                )}
              </>
            )}

            {report.readingCount > 0 && (
              <>
                <SectionTitle>Abnormal-pattern highlights</SectionTitle>
                {highlights.length === 0 ? (
                  <p className="m-0 text-sm text-ink">
                    Nothing flagged in this period — readings, classifications, and alerts all
                    look routine.
                  </p>
                ) : (
                  <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
                    {highlights.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                )}
              </>
            )}

            <p className="mb-0 mt-6 border-t border-hairline pt-3 text-xs text-ink-muted">
              Decision support — not a diagnosis. FurFeel reports summarize wearable telemetry
              to support veterinary review and can be shared with other clinics as part of the
              dog&apos;s record.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
