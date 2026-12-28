import { LineChart } from "@tremor/react";
import type { TelemetryReading } from "../../../../packages/shared/types/index.ts";
import { EmptyState } from "./ui/empty-state.tsx";

export const HR_SERIES = "Heart rate (bpm)";
export const RR_SERIES = "Respiratory rate (bpm)";

export interface TelemetryChartRow {
  time: string;
  [HR_SERIES]: number | null;
  [RR_SERIES]: number | null;
}

/** Labels a point. Pass one that includes the date when readings span several days. */
type FormatTime = (at: Date) => string;

/** Pure row builder (no DOM) so the chart's data shaping stays unit-testable.
 * Readings arrive oldest-first (fetchTelemetryHistory reverses for charting). */
export function buildTelemetryChartRows(
  readings: TelemetryReading[],
  formatTime: FormatTime = (at) => at.toLocaleTimeString(),
): TelemetryChartRow[] {
  return readings.map((r) => ({
    time: formatTime(new Date(r.captured_at)),
    [HR_SERIES]: r.heart_rate_bpm,
    [RR_SERIES]: r.respiratory_rate_bpm,
  }));
}

/** About one point per pixel of a wide chart. */
const MAX_POINTS = 1000;

/** Fewer readings to draw, never to count: past MAX_POINTS the page freezes for seconds.
 * Each run of readings keeps its lowest and its highest, so every spike still shows. */
export function thinReadings(
  readings: TelemetryReading[],
  value: (r: TelemetryReading) => number | null,
): TelemetryReading[] {
  if (readings.length <= MAX_POINTS) return readings;
  const size = Math.ceil(readings.length / (MAX_POINTS / 2));
  const kept: TelemetryReading[] = [];
  for (let start = 0; start < readings.length; start += size) {
    const run = readings.slice(start, start + size);
    const known = run.filter((r) => value(r) !== null);
    // A run with no values keeps one reading, so the line still breaks there.
    let low = known[0] ?? run[0];
    let high = low;
    for (const r of known) {
      if (value(r)! < value(low)!) low = r;
      if (value(r)! > value(high)!) high = r;
    }
    kept.push(...run.filter((r) => r === low || r === high));
  }
  return kept;
}

/** Live heart-rate/respiratory-rate chart (docs/05, docs/19 §6): Tremor LineChart,
 * one shared bpm axis, muted grid, token-driven series colors ("high" red for HR,
 * "accent" teal for RR — both from the generated Tailwind scales). */
export function TelemetryChart({
  readings,
  formatTime,
}: {
  readings: TelemetryReading[];
  formatTime?: FormatTime;
}) {
  if (readings.length === 0) {
    return <EmptyState>No readings yet — waiting for the harness to check in 🐾</EmptyState>;
  }

  const rowsFor = (value: (r: TelemetryReading) => number | null) =>
    buildTelemetryChartRows(thinReadings(readings, value), formatTime);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="text-sm font-semibold text-ink-muted mb-2">{HR_SERIES}</h3>
        <LineChart
          className="h-44"
          data={rowsFor((r) => r.heart_rate_bpm)}
          index="time"
          categories={[HR_SERIES]}
          colors={["rose"]}
          curveType="monotone"
          showAnimation={false}
          yAxisWidth={36}
          aria-label="Heart rate over time"
        />
      </div>
      <div>
        <h3 className="text-sm font-semibold text-ink-muted mb-2">{RR_SERIES}</h3>
        <LineChart
          className="h-44"
          data={rowsFor((r) => r.respiratory_rate_bpm)}
          index="time"
          categories={[RR_SERIES]}
          colors={["teal"]}
          curveType="monotone"
          showAnimation={false}
          yAxisWidth={36}
          aria-label="Respiratory rate over time"
        />
      </div>
    </div>
  );
}
