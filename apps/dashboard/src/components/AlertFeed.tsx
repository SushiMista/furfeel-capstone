import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, BatteryLow, Check, Info, TrendingUp, WifiOff, type LucideIcon } from "lucide-react";
import type { Alert, Dog } from "../../../../packages/shared/types/index.ts";
import { alertDetails, alertHeadline, groupAlerts } from "../lib/alertCopy.ts";
import { cn } from "../lib/cn.ts";
import { dogProfileLine } from "../lib/dogAge.ts";
import { formatPhilippineTime, timeAgo } from "../lib/time.ts";
import { DogPhoto } from "./DogPhoto.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

interface Tone {
  icon: LucideIcon;
  label: string;
  tile: string;
}

/** Icon + word + colour per alert, so the kind reads before the text does. */
export function alertTone(alert: Alert): Tone {
  if (alert.type === "device_offline")
    return { icon: WifiOff, label: "Collar", tile: "bg-surface-alt text-ink-muted" };
  if (alert.type === "low_battery")
    return { icon: BatteryLow, label: "Battery", tile: "bg-surface-alt text-ink-muted" };
  if (alert.severity === "critical")
    return { icon: AlertTriangle, label: "High", tile: "bg-high-soft text-high-fg" };
  if (alert.severity === "warning")
    return { icon: TrendingUp, label: "Moderate", tile: "bg-moderate-soft text-moderate-fg" };
  return { icon: Info, label: "Info", tile: "bg-brand-soft text-brand" };
}

/** Under 15 minutes old: worth a "New" tag on a board people glance at. */
const NEW_MS = 15 * 60 * 1000;

function FeedItem({
  alert,
  earlier,
  dog,
  onAcknowledge,
}: {
  alert: Alert;
  /** Older repeats folded into this row; acknowledged together with it. */
  earlier: Alert[];
  /** Undefined for a dog the viewer can't see: the row leads with the icon. */
  dog?: Dog;
  onAcknowledge?: (alert: Alert) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const tone = alertTone(alert);
  const Icon = tone.icon;
  const headline = alertHeadline(alert.type) ?? alertDetails(alert.message);
  const details = alertHeadline(alert.type) ? alertDetails(alert.message) : null;
  const isNew = Date.now() - new Date(alert.created_at).getTime() < NEW_MS;

  async function acknowledge() {
    if (!onAcknowledge) return;
    setBusy(true);
    try {
      await Promise.all([alert, ...earlier].map((a) => onAcknowledge(a)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex items-center gap-3 py-3 first:pt-1 last:pb-1">
      <span className="relative shrink-0">
        {dog && <DogPhoto dog={dog} className="h-10 w-10 rounded-full" />}
        <span
          className={cn(
            "flex items-center justify-center rounded-full",
            dog ? "absolute -bottom-1 -right-1 h-5 w-5 ring-2 ring-surface" : "h-10 w-10",
            tone.tile,
          )}
        >
          <Icon size={dog ? 11 : 17} strokeWidth={dog ? 2.5 : 2} aria-hidden="true" />
          <span className="sr-only">{tone.label}</span>
        </span>
      </span>

      <Link
        to={`/dogs/${alert.dog_id}`}
        className="group min-w-0 flex-1 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        <p className="m-0 flex flex-wrap items-center gap-x-2 text-sm text-ink">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-bold group-hover:text-brand-strong">{dog?.name ?? headline}</span>
            {isNew && (
              <span className="shrink-0 rounded-pill bg-brand px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-surface">
                New
              </span>
            )}
          </span>
          {dog && <span className="truncate text-xs text-ink-muted">{dogProfileLine(dog)}</span>}
        </p>
        {dog && <p className="m-0 truncate text-sm font-medium text-ink">{headline}</p>}
        <p className="m-0 mt-0.5 break-words text-xs text-ink-muted">
          <time dateTime={alert.created_at} title={formatPhilippineTime(alert.created_at)}>
            {timeAgo(alert.created_at)}
          </time>
          {earlier.length > 0 && ` · ${earlier.length + 1}× in a row`}
          {details && ` · ${details}`}
        </p>
      </Link>

      {onAcknowledge && (
        <button
          type="button"
          onClick={acknowledge}
          disabled={busy}
          aria-label={`Acknowledge ${headline}${dog ? ` for ${dog.name}` : ""}`}
          title="Acknowledge"
          className={cn(
            "flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-hairline bg-surface px-2.5 text-xs font-semibold text-ink",
            "transition-[background-color,transform] duration-fast hover:bg-calm-soft hover:text-calm-fg active:scale-95",
            "disabled:pointer-events-none disabled:opacity-50",
            "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
          )}
        >
          <Check size={14} strokeWidth={2.5} aria-hidden="true" />
          <span className="hidden xl:inline">{busy ? "Saving…" : "Acknowledge"}</span>
        </button>
      )}
    </li>
  );
}

/** Compact notification feed for the Overview: repeats folded, newest first,
 * one tap to acknowledge, the rest of the queue one link away. */
export function AlertFeed({
  alerts,
  dogsById,
  limit = 5,
  onAcknowledge,
}: {
  alerts: Alert[];
  dogsById: Map<string, Dog>;
  limit?: number;
  onAcknowledge?: (alert: Alert) => Promise<void>;
}) {
  if (alerts.length === 0) {
    return <EmptyState>No open alerts — everyone&apos;s doing great 🐾</EmptyState>;
  }

  const groups = groupAlerts(alerts);
  const shown = groups.slice(0, limit);
  const hidden = groups.length - shown.length;

  return (
    <div className="flex flex-col gap-2">
      <ul className="m-0 list-none divide-y divide-hairline p-0">
        {shown.map(({ latest, earlier }) => (
          <FeedItem
            key={latest.id}
            alert={latest}
            earlier={earlier}
            dog={dogsById.get(latest.dog_id)}
            onAcknowledge={onAcknowledge}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <Link to="/alerts" className="self-start text-xs font-semibold text-brand hover:text-brand-strong hover:underline">
          +{hidden} more in the alerts queue
        </Link>
      )}
    </div>
  );
}
