// One rule for "is this reading still current?", used by every vet page so a
// months-old "calm" never shows as a live status (QA 2026-12-18, finding #1).
import { useEffect, useState } from "react";
import config from "../../../../packages/shared/classifier_config.json";
import type { StressLevel } from "../../../../packages/shared/types/index.ts";

/** Provisional, vet-tunable: packages/shared/classifier_config.json → device_alerts. */
export const STALE_AFTER_MINUTES: number = config.device_alerts.stale_after_minutes;
const STALE_AFTER_MS = STALE_AFTER_MINUTES * 60_000;

/** True when `at` is recent enough to show as the dog's current state. */
export function isFresh(at: string | null | undefined, now: number = Date.now()): boolean {
  if (!at) return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && now - t <= STALE_AFTER_MS;
}

/** The stress level to show as *current*, or null when the newest one is too old. */
export function currentLevel(
  latest: { stress_level: StressLevel; created_at: string } | null | undefined,
  now: number = Date.now(),
): StressLevel | null {
  return latest && isFresh(latest.created_at, now) ? latest.stress_level : null;
}

/**
 * The shared definitions behind every "Needs attention" and "Not sending data"
 * count, so Overview, the board and the dog lists agree:
 * - needs attention: a *current* level above calm, or any open alert;
 * - not sending data: a collar is assigned but nothing current has arrived.
 */
export interface DogFreshnessInput {
  device: { status?: string | null } | null;
  latestClassification: { stress_level: StressLevel; created_at: string } | null;
  /** Newest telemetry timestamp when known; falls back to the classification's. */
  lastDataAt?: string | null;
  openAlertCount?: number;
}

export function lastDataAt(row: DogFreshnessInput): string | null {
  return row.lastDataAt ?? row.latestClassification?.created_at ?? null;
}

export function dogNeedsAttention(row: DogFreshnessInput, now: number = Date.now()): boolean {
  const level = currentLevel(row.latestClassification, now);
  return (level != null && level !== "calm") || (row.openAlertCount ?? 0) > 0;
}

export function collarNotSending(row: DogFreshnessInput, now: number = Date.now()): boolean {
  if (!row.device || row.device.status === "maintenance" || row.device.status === "inactive") return false;
  return row.device.status === "offline" || !isFresh(lastDataAt(row), now);
}

/** Re-renders every `everyMs` so a reading turns "No recent data" without a reload. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return now;
}
