import { describe, expect, it } from "vitest";
import {
  buildDogReport,
  buildHighlights,
  dayKey,
  lastHours,
  periodLabel,
  pickedDays,
} from "../src/lib/report.ts";
import type {
  Alert,
  StressClassification,
  TelemetryReading,
} from "../../../packages/shared/types/index.ts";

function reading(overrides: Partial<TelemetryReading>): TelemetryReading {
  return {
    id: "r1",
    device_id: "d1",
    dog_id: "dog1",
    captured_at: "2026-07-11T08:00:00Z",
    received_at: "2026-07-11T08:00:01Z",
    heart_rate_bpm: 90,
    respiratory_rate_bpm: 22,
    motion_activity: 0.3,
    posture: "standing",
    ambient_temperature_c: 24,
    battery_percent: null,
    is_valid: true,
    raw_payload: {},
    ...overrides,
  };
}

function classification(level: StressClassification["stress_level"]): StressClassification {
  return {
    id: `c-${Math.random()}`,
    dog_id: "dog1",
    telemetry_reading_id: "r1",
    stress_level: level,
    score: 1,
    confidence: null,
    reasons: [],
    model_version: "rule-v1",
    created_at: "2026-07-11T08:00:00Z",
  };
}

function alert(status: Alert["status"], severity: Alert["severity"]): Alert {
  return {
    id: `a-${Math.random()}`,
    dog_id: "dog1",
    classification_id: null,
    severity,
    type: "high_stress",
    message: "m",
    status,
    acknowledged_by: null,
    acknowledged_at: null,
    created_at: "2026-07-11T08:00:00Z",
  };
}

describe("buildDogReport", () => {
  it("summarizes vitals with avg/min/max, skipping nulls", () => {
    const report = buildDogReport(
      [
        reading({ heart_rate_bpm: 80 }),
        reading({ heart_rate_bpm: 120 }),
        reading({ heart_rate_bpm: null }),
      ],
      [],
      [],
    );
    expect(report.readingCount).toBe(3);
    expect(report.heartRate).toEqual({ avg: 100, min: 80, max: 120 });
  });

  it("copes with a month of readings", () => {
    const month = Array.from({ length: 200_000 }, (_, i) =>
      reading({ heart_rate_bpm: 80 + (i % 41) }),
    );
    expect(buildDogReport(month, [], []).heartRate).toMatchObject({ min: 80, max: 120 });
  });

  it("returns null vital summaries when there are no values", () => {
    const report = buildDogReport([reading({ heart_rate_bpm: null })], [], []);
    expect(report.heartRate).toBeNull();
  });

  it("summarizes the environmental/behavioral vitals too (health-record parity)", () => {
    const report = buildDogReport(
      [
        reading({ motion_activity: 0.2, ambient_temperature_c: 22 }),
        reading({ motion_activity: 0.4, ambient_temperature_c: 26 }),
      ],
      [],
      [],
    );
    expect(report.motion).toEqual({ avg: 0.3, min: 0.2, max: 0.4 });
    expect(report.ambientTemperature).toEqual({ avg: 24, min: 22, max: 26 });
  });

  it("zero-fills the stress breakdown and picks the dominant level", () => {
    const report = buildDogReport(
      [],
      [classification("calm"), classification("calm"), classification("high")],
      [],
    );
    expect(report.stressBreakdown).toEqual({ calm: 2, mild: 0, moderate: 0, high: 1 });
    expect(report.dominantLevel).toBe("calm");
  });

  it("dominant level is null with no classifications", () => {
    expect(buildDogReport([], [], []).dominantLevel).toBeNull();
  });

  it("counts alerts by status and severity and flags invalid readings", () => {
    const report = buildDogReport(
      [reading({ is_valid: false }), reading({})],
      [],
      [alert("open", "critical"), alert("acknowledged", "warning"), alert("open", "critical")],
    );
    expect(report.invalidReadingCount).toBe(1);
    expect(report.alertCount).toBe(3);
    expect(report.openAlertCount).toBe(2);
    expect(report.alertsBySeverity).toEqual({ critical: 2, warning: 1 });
  });
});

describe("buildHighlights (docs/05 abnormal-pattern highlights)", () => {
  it("flags elevated stress share, open alerts, and invalid readings — observationally", () => {
    const report = buildDogReport(
      [reading({ is_valid: false }), reading({})],
      [classification("calm"), classification("moderate"), classification("high")],
      [alert("open", "critical"), alert("acknowledged", "warning")],
    );
    const highlights = buildHighlights(report, "Biscuit");
    expect(highlights).toHaveLength(3);
    expect(highlights[0]).toContain("Biscuit");
    expect(highlights[0]).toContain("2 of 3 classifications (67%)");
    expect(highlights[1]).toContain("1 of 2 alerts");
    expect(highlights[2]).toBe(
      "1 reading was flagged invalid by intake validation; impossible values were not used.",
    );
    // No diagnosis language anywhere (CLAUDE.md guardrail).
    for (const h of highlights) expect(h.toLowerCase()).not.toMatch(/diagnos/);
  });

  it("returns nothing to flag for an all-calm, all-clear period", () => {
    const report = buildDogReport(
      [reading({})],
      [classification("calm")],
      [alert("acknowledged", "info")],
    );
    expect(buildHighlights(report, "Biscuit")).toEqual([]);
  });

  it("flags readings without classifications", () => {
    const report = buildDogReport([reading({})], [], []);
    expect(buildHighlights(report, "Biscuit")).toEqual([
      "Readings arrived in this period but no stress classifications were recorded.",
    ]);
  });
});

describe("pickedDays", () => {
  const oct25 = new Date(2026, 9, 25);
  const nov6 = new Date(2026, 10, 6);

  it("covers the first and the last day in full, in local time", () => {
    const period = pickedDays(oct25, nov6);
    expect(period.from).toEqual(oct25);
    expect(period.until).toEqual(new Date(2026, 10, 7)); // exclusive
    expect(period.to).toEqual(new Date(2026, 10, 6, 23, 59, 59, 999));
  });

  it("takes one day, or two picked backwards", () => {
    expect(pickedDays(nov6, nov6)).toMatchObject({ from: nov6, until: new Date(2026, 10, 7) });
    expect(pickedDays(nov6, oct25)).toEqual(pickedDays(oct25, nov6));
  });

  it("follows the clocks on a 25-hour day", () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      const { from, until } = pickedDays(new Date(2026, 10, 1), new Date(2026, 10, 1));
      expect(from.toISOString()).toBe("2026-11-01T04:00:00.000Z");
      expect(until!.toISOString()).toBe("2026-11-02T05:00:00.000Z");
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

describe("periodLabel", () => {
  // Intl puts narrow spaces around the dash and before AM/PM.
  const label = (period: Parameters<typeof periodLabel>[0]) =>
    periodLabel(period).replace(/\s/g, " ");
  const picked = (from: string, to: string) =>
    label(pickedDays(new Date(`${from}T00:00:00`), new Date(`${to}T00:00:00`)));

  it("names picked dates without times", () => {
    expect(picked("2026-10-25", "2026-11-06")).toBe("Oct 25 – Nov 6, 2026");
    expect(picked("2025-12-30", "2026-01-02")).toBe("Dec 30, 2025 – Jan 2, 2026");
    expect(picked("2026-11-06", "2026-11-06")).toBe("Nov 6, 2026");
  });

  it("keeps 12-hour times for a preset, which starts mid-day", () => {
    const period = lastHours(24, new Date(2026, 11, 27, 22, 7));
    expect(label(period)).toBe("Dec 26, 2026, 10:07 PM – Dec 27, 2026, 10:07 PM");
    expect(period.until).toBeUndefined();
  });
});

describe("dayKey", () => {
  it("is the local calendar day, whatever the hour", () => {
    expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});
