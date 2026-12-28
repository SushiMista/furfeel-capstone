import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { Reports } from "../src/pages/reports/Reports.tsx";
import { StressCalendar } from "../src/components/StressCalendar.tsx";
import * as queries from "../src/lib/queries.ts";
import type {
  Alert,
  StressClassification,
  TelemetryReading,
} from "../../../packages/shared/types/index.ts";

vi.mock("../src/lib/useAuth.ts", () => ({
  useAuth: () => ({
    session: { user: { id: "vet-1", email: "vet@example.com" } },
    loading: false,
  }),
}));

global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

vi.mock("../src/lib/queries.ts", async () => {
  const actual = await vi.importActual<typeof queries>("../src/lib/queries.ts");
  return {
    ...actual,
    fetchDailyStressSummary: vi.fn().mockResolvedValue([]),
    fetchDogs: vi.fn().mockResolvedValue([
      { id: "dog-1", name: "Biscuit", breed: "Golden Retriever" },
      { id: "dog-2", name: "Bochi Day", breed: "Poodle" },
    ]),
    fetchTelemetrySince: vi.fn().mockResolvedValue([
      {
        id: "t-1",
        dog_id: "dog-1",
        heart_rate_bpm: 80,
        respiratory_rate_brpm: 22,
        temperature_celsius: 38.4,
        ambient_temperature_celsius: 24.5,
        motion_index: 0.15,
        captured_at: new Date().toISOString(),
      },
    ]),
    fetchClassificationsSince: vi.fn().mockResolvedValue([
      {
        id: "c-1",
        dog_id: "dog-1",
        stress_level: "calm",
        confidence: 0.95,
        created_at: new Date().toISOString(),
      },
    ]),
    fetchAlertsSince: vi.fn().mockResolvedValue([]),
    getMediaSignedUrl: vi.fn().mockResolvedValue(null),
  };
});

vi.mock("../src/lib/adminQueries.ts", () => ({
  fetchClinics: vi.fn().mockResolvedValue([]),
}));

describe("Reports Page Upgrade", () => {
  it("renders searchable patient finder and separated clinical metric sections", async () => {
    render(
      <BrowserRouter>
        <Reports />
      </BrowserRouter>,
    );

    expect(await screen.findByText("Analytics & Reports")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search dog by name or breed...")).toBeInTheDocument();
    expect(await screen.findByText("Physiological Vital Signs")).toBeInTheDocument();
    expect(await screen.findByText("Physical Movement & Activity")).toBeInTheDocument();
    expect(await screen.findByText("Ambient Environment Context")).toBeInTheDocument();
  });
});

/** Lets timers up to `ms` ahead and the promises behind them finish. */
const settle = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Reports date range", () => {
  const telemetry = vi.mocked(queries.fetchTelemetrySince);
  const classifications = vi.mocked(queries.fetchClassificationsSince);
  const alerts = vi.mocked(queries.fetchAlertsSince);

  const captured = new Date(2026, 10, 6, 9).toISOString();
  const readings = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `t-${i}`,
      heart_rate_bpm: 90,
      respiratory_rate_bpm: 22,
      motion_activity: 0.2,
      ambient_temperature_c: 25,
      is_valid: true,
      captured_at: captured,
    })) as TelemetryReading[];

  const datesButton = () => screen.getByRole("button", { name: /^Dates: / });
  // Intl puts narrow spaces around the dash.
  const dates = () => datesButton().textContent!.trim().replace(/\s/g, " ");
  const openCalendar = async () => {
    fireEvent.click(datesButton());
    await settle();
  };
  /** A day in the open calendar, paging back to its month if needed. */
  const day = (key: string) => {
    const date = new Date(`${key}T00:00:00`);
    const name = date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    for (let i = 0; i < 12 && !screen.queryByRole("grid", { name }); i++) {
      fireEvent.click(screen.getByRole("button", { name: "Go to previous month" }));
    }
    return within(screen.getByRole("grid", { name })).getByText(String(date.getDate()));
  };
  const pickDates = async (first: string, last: string) => {
    await openCalendar();
    fireEvent.click(day(first));
    fireEvent.click(day(last));
    await settle();
  };
  const preset = (name: string) => screen.getByRole("button", { name });

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 27, 22, 7) });
    telemetry.mockImplementation(async () => readings(1));
    classifications.mockImplementation(
      async () => [{ id: "c-1", stress_level: "calm", created_at: captured }] as StressClassification[],
    );
    alerts.mockImplementation(async () => []);
    render(<Reports />);
    await settle();
  });

  it("loads exactly the picked days, once, and shows them all over the page", async () => {
    telemetry.mockImplementation(async () => readings(3));
    await pickDates("2026-10-25", "2026-11-06");

    const since = new Date(2026, 9, 25).toISOString();
    const until = new Date(2026, 10, 7).toISOString(); // all of Nov 6
    for (const fetchSince of [telemetry, classifications, alerts]) {
      expect(fetchSince).toHaveBeenCalledWith(expect.anything(), "dog-1", since, until);
    }
    expect(telemetry).toHaveBeenCalledTimes(2); // the page opening, then both clicks together

    expect(screen.getAllByText("Oct 25 – Nov 6, 2026")).toHaveLength(2); // date button and headline
    expect(screen.getByText("· 3 readings.")).toBeInTheDocument();
    expect(
      screen.getByText("Monitoring period Oct 25 – Nov 6, 2026 · 3 readings · 1 stress assessments"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "November 2026" })).toBeInTheDocument();
    for (const name of ["Last 24 hours", "Last 7 days", "Last 30 days"]) {
      expect(preset(name)).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("fills in the dates when a preset is chosen, and still counts back from now", async () => {
    expect(preset("Last 24 hours")).toHaveAttribute("aria-pressed", "true");
    expect(dates()).toBe("Dec 26 – 27, 2026");

    await pickDates("2026-10-25", "2026-11-06");
    fireEvent.click(preset("Last 7 days"));
    await settle();

    expect(preset("Last 7 days")).toHaveAttribute("aria-pressed", "true");
    expect(dates()).toBe("Dec 20 – 27, 2026");
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    expect(telemetry).toHaveBeenLastCalledWith(expect.anything(), "dog-1", weekAgo, undefined);
    expect(
      screen.getByText("Dec 20, 2026, 10:07 PM – Dec 27, 2026, 10:07 PM"),
    ).toBeInTheDocument();
  });

  it("changes nothing until the last day is picked, and forgets a first day left alone", async () => {
    await openCalendar();
    fireEvent.click(day("2026-10-25"));
    await settle();
    expect(day("2026-10-25")).toHaveAttribute("aria-selected", "true");
    expect(dates()).toBe("Dec 26 – 27, 2026");
    day("2026-10-25").focus(); // a real click does this
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(telemetry).toHaveBeenCalledTimes(1);

    await pickDates("2026-12-10", "2026-12-10"); // would run from Oct 25 if it were remembered
    expect(dates()).toBe("Dec 10, 2026");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(telemetry).toHaveBeenCalledTimes(2);
  });

  it("starts a new range on every visit, and offers no day to come", async () => {
    await pickDates("2026-11-01", "2026-12-20");
    await pickDates("2026-12-12", "2026-12-10"); // inside the old range, last day first
    expect(dates()).toBe("Dec 10 – 12, 2026");

    await openCalendar();
    expect(day("2026-12-27")).toBeEnabled();
    expect(day("2026-12-28")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Go to next month" })).toBeDisabled();
  });

  it.each([
    { arrives: "last", order: [1, 0] },
    { arrives: "first", order: [0, 1] },
  ])("ignores the answer to an earlier choice when it arrives $arrives", async ({ order }) => {
    const answers: ((rows: TelemetryReading[]) => void)[] = [];
    telemetry.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    fireEvent.click(preset("Last 30 days"));
    await settle();
    fireEvent.click(preset("Last 7 days"));
    await settle();

    for (const choice of order) {
      answers[choice](readings(choice === 0 ? 30 : 7));
      await settle();
      expect(screen.queryByText("· 30 readings.")).not.toBeInTheDocument();
      expect(screen.queryByText("· 1 readings.")).not.toBeInTheDocument(); // the opening report
    }
    expect(screen.getByText("· 7 readings.")).toBeInTheDocument();
  });

  it("does not round a rare level down to none", async () => {
    classifications.mockImplementation(
      async () =>
        Array.from({ length: 300 }, (_, i) => ({
          id: `c-${i}`,
          stress_level: i === 0 ? "high" : "calm",
          created_at: captured,
        })) as StressClassification[],
    );
    await pickDates("2026-10-25", "2026-11-06");
    expect(screen.getAllByText("<1%")).toHaveLength(2); // stress mix and full record
    expect(screen.getAllByText("0%")).toHaveLength(4); // mild and moderate, in both
  });

  it("names the period when it has no readings, and still lists its alerts", async () => {
    telemetry.mockImplementation(async () => []);
    classifications.mockImplementation(async () => []);
    alerts.mockImplementation(
      async () => [{ id: "a-1", type: "device_offline", message: "", created_at: captured }] as Alert[],
    );
    await pickDates("2026-11-02", "2026-11-05");

    expect(screen.getByText(/^Biscuit has no readings for Nov 2 – 5, 2026\./)).toBeInTheDocument();
    expect(screen.queryByText("Stress mix")).not.toBeInTheDocument();
    expect(screen.getByText("Device stopped sending data")).toBeInTheDocument();
  });

  it("lists the 20 most recent alerts, newest first, in plain words", async () => {
    alerts.mockImplementation(async () =>
      Array.from({ length: 25 }, (_, i) => ({
        id: `a-${i}`,
        type: "device_offline",
        severity: "warning",
        status: "open",
        message: `Device FURFEEL-DEV-0101 stopped sending data (last seen 2026-11-06 13:${10 + i} PST)`,
        created_at: new Date(2026, 10, 6, 13, 12 + i).toISOString(),
      })) as Alert[],
    );
    await pickDates("2026-11-06", "2026-11-06");

    const table = screen.getByRole("columnheader", { name: "Severity" }).closest("table")!;
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.textContent!.replace(/\s/g, " "));
    expect(rows).toHaveLength(20);
    expect(rows[0]).toBe(
      "Nov 6, 2026, 1:36 PMwarningDevice stopped sending data" +
        "FURFEEL-DEV-0101 · Last seen Nov 6, 2026, 1:34 PM PST",
    );
    expect(rows[19]).toContain("Nov 6, 2026, 1:17 PM");
    expect(screen.getByText("Showing the 20 most recent of 25 alerts.")).toBeInTheDocument();
  });

  it("drops the old numbers when a new period can't be loaded", async () => {
    telemetry.mockImplementation(async () => {
      throw new Error("connection lost");
    });
    await pickDates("2026-10-25", "2026-11-06");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("· 1 readings.")).not.toBeInTheDocument();
  });
});

describe("StressCalendar range", () => {
  const month = () => screen.getByRole("heading").textContent;
  const inReport = () =>
    screen.queryAllByRole("button", { name: /, in this report$/ }).map((day) => day.textContent);

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 27, 22, 7) });
    vi.mocked(queries.fetchAlertsSince).mockImplementation(async () => []);
  });

  it("opens on the last day, marks the range, and moves again when the range changes", async () => {
    vi.mocked(queries.fetchDailyStressSummary).mockResolvedValueOnce([
      { day: "2026-11-06", calm: 0, mild: 9, moderate: 0, high: 0, avg_motion: null },
    ]);
    const { rerender } = render(
      <StressCalendar dogId="dog-1" range={{ from: "2026-10-25", to: "2026-11-06" }} />,
    );
    await settle();
    expect(month()).toBe("November 2026");
    expect(inReport()).toEqual(["1", "2", "3", "4", "5", "6"]);
    // The mark sits on top of the stress colour and the selected-day ring.
    const last = screen.getByRole("button", { name: "November 6: A mild day, in this report" });
    expect(last).toHaveAttribute("aria-pressed", "true");
    expect(last).toHaveClass("underline", "bg-mild-soft", "ring-brand");

    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await settle();
    expect(month()).toBe("October 2026");
    expect(inReport()).toEqual(["25", "26", "27", "28", "29", "30", "31"]);

    rerender(<StressCalendar dogId="dog-1" range={{ from: "2026-09-10", to: "2026-09-11" }} />);
    await settle();
    expect(month()).toBe("September 2026");
    expect(inReport()).toEqual(["10", "11"]);
  });

  it("opens on today and marks nothing without a range", async () => {
    render(<StressCalendar dogId="dog-1" />);
    await settle();
    expect(month()).toBe("December 2026");
    expect(inReport()).toEqual([]);
    expect(screen.queryByText("Underlined days are in this report.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^December 27:/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
