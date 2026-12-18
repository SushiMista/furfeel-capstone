import { describe, expect, it } from "vitest";
import { collarNotSending, currentLevel, dogNeedsAttention, isFresh, STALE_AFTER_MINUTES } from "../src/lib/freshness.ts";

const NOW = Date.parse("2026-12-18T10:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

describe("freshness", () => {
  it("treats readings older than the configured cutoff as not current", () => {
    expect(isFresh(ago(STALE_AFTER_MINUTES - 0.5), NOW)).toBe(true);
    expect(isFresh(ago(STALE_AFTER_MINUTES + 1), NOW)).toBe(false);
    expect(isFresh(null, NOW)).toBe(false);
  });

  it("never shows a 92-day-old level as current", () => {
    expect(currentLevel({ stress_level: "calm", created_at: ago(92 * 24 * 60) }, NOW)).toBeNull();
    expect(currentLevel({ stress_level: "high", created_at: ago(0.5) }, NOW)).toBe("high");
  });

  it("flags current stress or open alerts, and collars that stopped sending", () => {
    const base = { device: { status: "active" }, latestClassification: { stress_level: "calm" as const, created_at: ago(0.5) } };
    expect(dogNeedsAttention(base, NOW)).toBe(false);
    expect(dogNeedsAttention({ ...base, openAlertCount: 1 }, NOW)).toBe(true);
    expect(collarNotSending(base, NOW)).toBe(false);
    expect(collarNotSending({ ...base, latestClassification: { stress_level: "calm", created_at: ago(60) } }, NOW)).toBe(true);
    expect(collarNotSending({ device: null, latestClassification: null }, NOW)).toBe(false);
    expect(collarNotSending({ device: { status: "maintenance" }, latestClassification: null }, NOW)).toBe(false);
  });
});
