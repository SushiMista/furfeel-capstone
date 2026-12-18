import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import type { DailyStressSummaryRow } from "../lib/queries.ts";
import { cn } from "../lib/cn.ts";
import { EmptyState } from "./ui/empty-state.tsx";
import { ChartContainer, type ChartConfig } from "./ui/chart.tsx";

export const MIX_CATEGORIES = ["Calm", "Mild", "Moderate", "High"] as const;
type MixCategory = (typeof MIX_CATEGORIES)[number];

export interface StressMixRow {
  day: string;
  /** Full date for the tooltip, e.g. "Mon, 14 Dec". */
  fullDay: string;
  Calm: number;
  Mild: number;
  Moderate: number;
  High: number;
  /** Classifications that day, so a 100% bar built on 2 readings reads as thin. */
  total: number;
}

/** "2026-12-10" as a local calendar date (new Date(iso) would read it as UTC). */
function localDate(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The RPC only returns days that had readings. Fill the whole window, ending
 * today, so the axis is honest about the gaps instead of widening two bars to
 * fill 14 days of space. */
export function fillWindow(summary: DailyStressSummaryRow[], days: number, today = new Date()): DailyStressSummaryRow[] {
  const byDay = new Map(summary.map((d) => [d.day.slice(0, 10), d]));
  const out: DailyStressSummaryRow[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = dayKey(date);
    out.push(byDay.get(key) ?? { day: key, calm: 0, mild: 0, moderate: 0, high: 0, avg_motion: null });
  }
  return out;
}

/** Pure row builder: each day normalized to a 100% composition — the clinical
 * question is "how much of the day was calm", not sample volume. */
export function buildStressMixRows(summary: DailyStressSummaryRow[]): StressMixRow[] {
  return summary.map((d) => {
    const total = d.calm + d.mild + d.moderate + d.high;
    const pct = (n: number) => (total === 0 ? 0 : Math.round((n / total) * 100));
    const date = localDate(d.day);
    return {
      day: date.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      fullDay: date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
      Calm: pct(d.calm),
      Mild: pct(d.mild),
      Moderate: pct(d.moderate),
      High: pct(d.high),
      total,
    };
  });
}

/** Share of every reading in the window per level (weighted by readings, not
 * an average of daily percentages). */
export function periodMix(summary: DailyStressSummaryRow[]): Record<MixCategory, number> & { total: number } {
  const sum = summary.reduce(
    (acc, d) => ({
      calm: acc.calm + d.calm,
      mild: acc.mild + d.mild,
      moderate: acc.moderate + d.moderate,
      high: acc.high + d.high,
    }),
    { calm: 0, mild: 0, moderate: 0, high: 0 },
  );
  const total = sum.calm + sum.mild + sum.moderate + sum.high;
  const pct = (n: number) => (total === 0 ? 0 : Math.round((n / total) * 100));
  return { Calm: pct(sum.calm), Mild: pct(sum.mild), Moderate: pct(sum.moderate), High: pct(sum.high), total };
}

const chartConfig = {
  Calm: { label: "Calm", color: "var(--ff-status-calm-mid)" },
  Mild: { label: "Mild", color: "var(--ff-status-mild-mid)" },
  Moderate: { label: "Moderate", color: "var(--ff-status-moderate-mid)" },
  High: { label: "High", color: "var(--ff-status-high-mid)" },
} satisfies ChartConfig;

/** Chart fills use the `mid` stop, not `fg`: fg is the dark text shade, mid is
 * the brighter fill shade docs/19 defines for bars (3:1 graphical contrast). */
const SWATCH: Record<MixCategory, string> = {
  Calm: "bg-calm-mid",
  Mild: "bg-mild-mid",
  Moderate: "bg-moderate-mid",
  High: "bg-high-mid",
};

/** A surface-coloured hairline round every band, so each level stands apart from
 * its neighbours and from the white card even where its fill is light (Mild's
 * golden sits below 3:1 on white on purpose; docs/19 §2). */
const BAND_EDGE = { stroke: "var(--ff-surface)", strokeWidth: 1.5 } as const;

/** Worst level first in the tooltip — that's what a vet scans for. */
const TOOLTIP_ORDER: MixCategory[] = ["High", "Moderate", "Mild", "Calm"];

function MixTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as StressMixRow;
  return (
    <div className="min-w-44 rounded-md border border-hairline bg-surface p-3 text-xs shadow-card">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <span className="font-bold text-ink">{row.fullDay}</span>
        <span className="text-ink-muted tabular-nums">
          {row.total} reading{row.total === 1 ? "" : "s"}
        </span>
      </div>
      {row.total === 0 ? (
        <p className="m-0 text-ink-muted">No readings this day</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {TOOLTIP_ORDER.map((k) => (
            <li key={k} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2 text-ink">
                <span className={cn("h-2.5 w-2.5 rounded-sm", SWATCH[k])} aria-hidden="true" />
                {k}
              </span>
              <span className="font-bold text-ink tabular-nums">{row[k]}%</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Daily stress mix as 100% stacked bars: one bar per day, read bottom-up from
 * calm to high, with the window's overall split above it. Bars, not smoothed
 * stacked areas, so every day reads on its own and no curve implies values
 * between days that were never measured. */
export function StressMixChart({ summary, days }: { summary: DailyStressSummaryRow[]; days?: number }) {
  const chartData = useMemo(
    () => buildStressMixRows(days ? fillWindow(summary, days) : summary),
    [summary, days],
  );
  const overall = useMemo(() => periodMix(summary), [summary]);

  if (summary.length === 0 || overall.total === 0) {
    return <EmptyState>No classifications in this window yet 🐾</EmptyState>;
  }

  // Long windows get thinner bars and fewer labels so the axis never crowds.
  const dense = chartData.length > 31;

  return (
    <div className="flex flex-col gap-3">
      <ul
        className="m-0 flex list-none flex-wrap items-center gap-x-5 gap-y-1.5 p-0 text-sm"
        aria-label="Share of readings in this window"
      >
        {MIX_CATEGORIES.map((k) => (
          <li key={k} className="flex items-center gap-2">
            <span className={cn("h-3 w-3 rounded-full", SWATCH[k])} aria-hidden="true" />
            <span className="font-medium text-ink-muted">{k}</span>
            <span className="font-bold text-ink tabular-nums">{overall[k]}%</span>
          </li>
        ))}
      </ul>

      <ChartContainer config={chartConfig} className="aspect-auto h-64 w-full">
        <BarChart
          data={chartData}
          margin={{ top: 4, right: 4, left: -16, bottom: 0 }}
          barCategoryGap={dense ? "12%" : "28%"}
          accessibilityLayer
        >
          <CartesianGrid vertical={false} strokeDasharray="3 3" opacity={0.4} />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={28}
            interval="preserveStartEnd"
            className="text-xs font-medium"
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(v) => `${v}%`}
            className="text-xs font-medium"
          />
          <Tooltip
            cursor={{ fill: "var(--ff-surface-alt)", opacity: 0.7 }}
            content={<MixTooltip />}
            isAnimationActive={false}
          />
          {/* Calm sits on the baseline, high on top: the red share is the cap you read first. */}
          {/* The grey track behind every bar marks days with no readings as gaps, not as zero stress. */}
          <Bar dataKey="Calm" stackId="mix" fill="var(--color-Calm)" {...BAND_EDGE} background={{ fill: "var(--ff-surface-alt)", radius: 3 }} />
          <Bar dataKey="Mild" stackId="mix" fill="var(--color-Mild)" {...BAND_EDGE} />
          <Bar dataKey="Moderate" stackId="mix" fill="var(--color-Moderate)" {...BAND_EDGE} />
          <Bar dataKey="High" stackId="mix" fill="var(--color-High)" {...BAND_EDGE} radius={[3, 3, 0, 0]} />
        </BarChart>
      </ChartContainer>
    </div>
  );
}
