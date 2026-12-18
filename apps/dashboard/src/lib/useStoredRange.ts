import { useCallback, useState } from "react";

/** The day ranges every stress-mix picker offers. */
export const RANGE_OPTIONS = [7, 14, 30, 90] as const;
export const DEFAULT_RANGE = 14;

/** Reads a saved range, falling back to the default for anything missing,
 * tampered with or no longer offered. */
export function readStoredRange(key: string): number {
  try {
    const saved = Number(localStorage.getItem(key));
    return (RANGE_OPTIONS as readonly number[]).includes(saved) ? saved : DEFAULT_RANGE;
  } catch {
    return DEFAULT_RANGE; // storage blocked (private mode, policy): just don't remember
  }
}

/** A chart's time range that survives a refresh and navigating away, saved per
 * browser like the sidebar and board filters (`furfeel:` keys). */
export function useStoredRange(key: string): [number, (days: number) => void] {
  const [range, setRange] = useState(() => readStoredRange(key));
  const update = useCallback(
    (days: number) => {
      setRange(days);
      try {
        localStorage.setItem(key, String(days));
      } catch {
        // ignore: the choice still applies for this visit
      }
    },
    [key],
  );
  return [range, update];
}
