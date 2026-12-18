import { Link } from "react-router-dom";
import { ChevronRight, WifiOff } from "lucide-react";
import type { StressLevel } from "../../../../packages/shared/types/index.ts";
import { sortBoardRows, type ClinicBoardRow } from "../lib/queries.ts";
import { cn } from "../lib/cn.ts";
import { formatPhilippineTime, timeAgo } from "../lib/time.ts";
import { DogPhoto } from "./DogPhoto.tsx";
import { StressLevelBadge } from "./StressLevelBadge.tsx";
import { EmptyState } from "./ui/empty-state.tsx";
import { collarNotSending, currentLevel, dogNeedsAttention } from "../lib/freshness.ts";

/** Open alerts per dog id, so a dog with an open alert is listed even when calm. */
export type OpenAlertCounts = ReadonlyMap<string, number>;

function input(r: ClinicBoardRow, openAlerts: OpenAlertCounts) {
  return { device: r.device, latestClassification: r.latestClassification, openAlertCount: openAlerts.get(r.dog.id) ?? 0 };
}

/** The Overview's definition of "needs attention" — the same one the board uses. */
export function attentionRows(rows: ClinicBoardRow[], openAlerts: OpenAlertCounts, now: number = Date.now()) {
  return sortBoardRows(rows.filter((r) => dogNeedsAttention(input(r, openAlerts), now)));
}

const RAIL: Record<StressLevel, string> = {
  calm: "bg-calm-fg",
  mild: "bg-mild-fg",
  moderate: "bg-moderate-fg",
  high: "bg-high-fg",
};

const MAX_ROWS = 6;

/** Dogs with a current level above calm or an open alert, worst first. Each row
 * is one link to the dog: photo, name, how fresh the reading is, collar trouble,
 * and the level as a word (docs/19 — colour never stands alone). */
export function NeedsAttentionList({
  rows,
  openAlerts = new Map(),
  now = Date.now(),
}: {
  rows: ClinicBoardRow[];
  openAlerts?: OpenAlertCounts;
  now?: number;
}) {
  const flagged = attentionRows(rows, openAlerts, now);

  if (flagged.length === 0) {
    return <EmptyState>No dog needs attention right now.</EmptyState>;
  }

  const shown = flagged.slice(0, MAX_ROWS);
  const hidden = flagged.length - shown.length;

  return (
    <div className="flex flex-col gap-2">
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((r) => {
          const level = currentLevel(r.latestClassification, now);
          const at = r.latestClassification?.created_at ?? null;
          const alertCount = openAlerts.get(r.dog.id) ?? 0;
          const offline = collarNotSending(input(r, openAlerts), now);
          const noCollar = !r.device;
          return (
            <li key={r.dog.id}>
              <Link
                to={`/dogs/${r.dog.id}`}
                className={cn(
                  "group relative flex items-center gap-3 overflow-hidden rounded-md border border-hairline bg-surface py-2.5 pl-4 pr-3",
                  "transition-[transform,box-shadow,background-color] duration-fast",
                  "hover:-translate-y-0.5 hover:bg-surface-alt hover:shadow-card motion-reduce:hover:translate-y-0",
                  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
                )}
              >
                <span className={cn("absolute inset-y-0 left-0 w-1", level ? RAIL[level] : "bg-high-fg")} aria-hidden="true" />
                <DogPhoto dog={r.dog} className="h-10 w-10 rounded-full" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-ink">{r.dog.name}</div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                    {at ? (
                      <time dateTime={at} title={formatPhilippineTime(at)}>
                        {level ? "Reading" : "Last reading"} {timeAgo(at)}
                      </time>
                    ) : (
                      <span>No readings yet</span>
                    )}
                    {alertCount > 0 && (
                      <span className="font-semibold text-high-fg">
                        {alertCount} open {alertCount === 1 ? "alert" : "alerts"}
                      </span>
                    )}
                    {(offline || noCollar) && (
                      <span className="inline-flex items-center gap-1 font-semibold text-moderate-fg">
                        <WifiOff size={12} aria-hidden="true" />
                        {noCollar ? "No collar" : "Not sending data"}
                      </span>
                    )}
                  </div>
                </div>
                {level ? (
                  <StressLevelBadge level={level} />
                ) : (
                  <span className="shrink-0 text-xs font-semibold text-ink-muted">No recent data</span>
                )}
                <ChevronRight
                  size={16}
                  aria-hidden="true"
                  className="shrink-0 text-ink-muted transition-transform duration-fast group-hover:translate-x-0.5"
                />
              </Link>
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <Link to="/board" className="self-start text-xs font-semibold text-brand hover:text-brand-strong hover:underline">
          +{hidden} more on the monitoring board
        </Link>
      )}
    </div>
  );
}

/** "2 high · 1 mild · 1 open alert" — the header's one-line summary of the list. */
export function attentionSummary(
  rows: ClinicBoardRow[],
  openAlerts: OpenAlertCounts = new Map(),
  now: number = Date.now(),
): string {
  const counts: Partial<Record<StressLevel, number>> = {};
  let alertOnly = 0;
  for (const r of attentionRows(rows, openAlerts, now)) {
    const level = currentLevel(r.latestClassification, now);
    if (level && level !== "calm") counts[level] = (counts[level] ?? 0) + 1;
    else alertOnly += 1;
  }
  const parts = (["high", "moderate", "mild"] as const).filter((l) => counts[l]).map((l) => `${counts[l]} ${l}`);
  if (alertOnly) parts.push(`${alertOnly} with ${alertOnly === 1 ? "an open alert" : "open alerts"}`);
  return parts.join(" · ");
}
