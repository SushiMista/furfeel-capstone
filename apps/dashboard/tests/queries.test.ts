import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  acknowledgeAlert,
  acknowledgeAlerts,
  fetchAlertsSince,
  fetchClassificationsSince,
  fetchClinicBoardSummary,
  fetchClinicStressDailySummary,
  fetchDogs,
  fetchMonitoringBoardRowForDog,
  fetchTelemetrySince,
  sortBoardRows,
} from "../src/lib/queries.ts";
import type { Dog } from "../../../packages/shared/types/index.ts";

/** Minimal fake of the fluent PostgrestFilterBuilder chain: chainable + thenable, and
 * supports .maybeSingle() for the single-row queries. Good enough to unit-test how
 * queries.ts assembles results without hitting a real Supabase project. */
function fakeQuery(result: { data: unknown; error: null; count?: number | null }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    gte: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({ data: result.data, error: null }),
    // Awaiting the chain itself = a list query; wrap single-row fixture data.
    then: (onFulfilled: (v: typeof result) => unknown) =>
      Promise.resolve({
        ...result,
        data:
          result.data == null || Array.isArray(result.data) ? result.data : [result.data],
      }).then(onFulfilled),
  };
  return chain;
}

function fakeClient(
  tables: Record<string, unknown>,
  rpcs: Record<string, unknown> = {},
): SupabaseClient {
  return {
    from: (table: string) => tables[table],
    rpc: (fn: string) => rpcs[fn],
  } as unknown as SupabaseClient;
}

const DOG: Dog = {
  id: "dog-1",
  owner_user_id: "user-1",
  clinic_id: "clinic-1",
  name: "Biscuit",
  breed: "Golden Retriever",
  birthdate: "2022-03-15",
  sex: "male",
  weight_kg: 28.5,
  notes: null,
  photo_path: null,
  created_at: "2026-01-01T00:00:00Z",
};

describe("fetchDogs", () => {
  it("returns the dogs array from a resolved query", async () => {
    const client = fakeClient({ dogs: fakeQuery({ data: [DOG], error: null }) });
    const dogs = await fetchDogs(client);
    expect(dogs).toEqual([DOG]);
  });

  it("returns an empty array when data is null", async () => {
    const client = fakeClient({ dogs: fakeQuery({ data: null, error: null }) });
    expect(await fetchDogs(client)).toEqual([]);
  });
});

describe("fetchMonitoringBoardRowForDog", () => {
  it("assembles device, latest reading, latest classification, and open alert count", async () => {
    const client = fakeClient({
      devices: fakeQuery({
        data: {
          id: "device-1",
          dog_id: "dog-1",
          device_code: "FURFEEL-DEV-0001",
          status: "active",
          last_seen_at: "2026-07-10T17:00:00Z",
          firmware_version: "0.1.0",
          created_at: "2026-01-01T00:00:00Z",
        },
        error: null,
      }),
      telemetry_readings: fakeQuery({
        data: {
          id: "reading-1",
          device_id: "device-1",
          dog_id: "dog-1",
          captured_at: "2026-07-10T17:00:00Z",
          received_at: "2026-07-10T17:00:01Z",
          heart_rate_bpm: 95,
          respiratory_rate_bpm: 22,
          motion_activity: 0.3,
          posture: "standing",
          ambient_temperature_c: 24,
          is_valid: true,
          raw_payload: {},
        },
        error: null,
      }),
      stress_classifications: fakeQuery({
        data: {
          id: "class-1",
          dog_id: "dog-1",
          telemetry_reading_id: "reading-1",
          stress_level: "calm",
          score: 0,
          confidence: null,
          reasons: [],
          model_version: "rule-v1",
          created_at: "2026-07-10T17:00:02Z",
        },
        error: null,
      }),
      alerts: fakeQuery({ data: null, error: null, count: 2 }),
    });

    const row = await fetchMonitoringBoardRowForDog(client, DOG);

    expect(row.dog).toBe(DOG);
    expect(row.device?.status).toBe("active");
    expect(row.latestReading?.heart_rate_bpm).toBe(95);
    expect(row.latestClassification?.stress_level).toBe("calm");
    expect(row.openAlertCount).toBe(2);
    expect(row.recentLevels).toEqual(["calm"]); // mini-trend feed
  });

  it("handles a dog with no device, no readings, and no alerts", async () => {
    const client = fakeClient({
      devices: fakeQuery({ data: null, error: null }),
      telemetry_readings: fakeQuery({ data: null, error: null }),
      stress_classifications: fakeQuery({ data: null, error: null }),
      alerts: fakeQuery({ data: null, error: null, count: 0 }),
    });

    const row = await fetchMonitoringBoardRowForDog(client, DOG);

    expect(row.device).toBeNull();
    expect(row.latestReading).toBeNull();
    expect(row.latestClassification).toBeNull();
    expect(row.openAlertCount).toBe(0);
  });
});

describe("sortBoardRows", () => {
  function boardRow(name: string, level: "calm" | "mild" | "moderate" | "high" | null) {
    return {
      dog: { ...DOG, id: `dog-${name}`, name },
      device: null,
      latestReading: null,
      latestClassification: level
        ? {
            id: `c-${name}`,
            dog_id: `dog-${name}`,
            telemetry_reading_id: "r-1",
            stress_level: level,
            score: 1,
            confidence: null,
            reasons: [],
            model_version: "rule-v1",
            created_at: "2026-07-11T00:00:00Z",
          }
        : null,
      openAlertCount: 0,
      recentLevels: [],
    };
  }

  it("floats anything above calm to the top, highest stress first", () => {
    const rows = [
      boardRow("Calm Carl", "calm"),
      boardRow("High Hank", "high"),
      boardRow("Mild Millie", "mild"),
      boardRow("Moderate Moe", "moderate"),
    ];
    const sorted = sortBoardRows(rows);
    expect(sorted.map((r) => r.dog.name)).toEqual([
      "High Hank",
      "Moderate Moe",
      "Mild Millie",
      "Calm Carl",
    ]);
  });

  it("puts unclassified dogs after calm ones and does not mutate the input", () => {
    const rows = [boardRow("Newbie", null), boardRow("Calm Carl", "calm")];
    const sorted = sortBoardRows(rows);
    expect(sorted.map((r) => r.dog.name)).toEqual(["Calm Carl", "Newbie"]);
    expect(rows.map((r) => r.dog.name)).toEqual(["Newbie", "Calm Carl"]);
  });

  it("breaks ties by dog name for a stable board", () => {
    const rows = [boardRow("Ziggy", "calm"), boardRow("Apollo", "calm")];
    expect(sortBoardRows(rows).map((r) => r.dog.name)).toEqual(["Apollo", "Ziggy"]);
  });

  it("sorts by owner name when sortBy is 'owner'", () => {
    const rows = [
      { ...boardRow("Rover", "calm"), ownerName: "Zack Owner" },
      { ...boardRow("Fido", "calm"), ownerName: "Alice Owner" },
    ];
    expect(sortBoardRows(rows, "owner").map((r) => r.dog.name)).toEqual(["Fido", "Rover"]);
  });

  it("sorts by clinic name when sortBy is 'clinic'", () => {
    const rows = [
      { ...boardRow("Rover", "calm"), clinicName: "West Clinic" },
      { ...boardRow("Fido", "calm"), clinicName: "East Clinic" },
    ];
    expect(sortBoardRows(rows, "clinic").map((r) => r.dog.name)).toEqual(["Fido", "Rover"]);
  });

  // The actual reason sortBoardRows became generic: Overview's leaner
  // ClinicBoardRow (dog/device/latestClassification only, no latestReading/
  // openAlertCount/recentLevels) must be sortable by the same function
  // Monitoring Board uses, without a duplicate copy of this logic.
  it("also sorts the leaner ClinicBoardRow shape Overview uses", () => {
    const rows = [
      { dog: { ...DOG, name: "Calm Carl" }, device: null, latestClassification: null },
      {
        dog: { ...DOG, name: "High Hank" },
        device: null,
        latestClassification: { stress_level: "high" as const, created_at: "2026-07-11T00:00:00Z" },
      },
    ];
    expect(sortBoardRows(rows).map((r) => r.dog.name)).toEqual(["High Hank", "Calm Carl"]);
  });
});

describe("fetchClinicBoardSummary", () => {
  it("unwraps the embedded device and latest classification from one dogs query", async () => {
    // Shape PostgREST actually returns for `dogs` with embedded
    // `devices(status)` + `stress_classifications(stress_level, created_at)`
    // ordered+limited to 1 per referencedTable: both embeds come back as
    // arrays regardless of cardinality (devices.dog_id has no unique
    // constraint, so PostgREST can't infer 1:1 — see queries.ts's comment).
    const client = fakeClient({
      dogs: fakeQuery({
        data: [
          {
            ...DOG,
            devices: [{ status: "active" }],
            stress_classifications: [
              { stress_level: "calm", created_at: "2026-07-11T08:00:00Z" },
            ],
          },
        ],
        error: null,
      }),
    });

    const rows = await fetchClinicBoardSummary(client);
    expect(rows).toHaveLength(1);
    expect(rows[0].dog.name).toBe("Biscuit");
    expect(rows[0].device?.status).toBe("active");
    expect(rows[0].latestClassification?.stress_level).toBe("calm");
    // The embed keys must not leak onto the returned dog object.
    expect(rows[0].dog).not.toHaveProperty("devices");
    expect(rows[0].dog).not.toHaveProperty("stress_classifications");
  });

  it("handles a dog with no device and no classification yet", async () => {
    const client = fakeClient({
      dogs: fakeQuery({
        data: [{ ...DOG, devices: [], stress_classifications: [] }],
        error: null,
      }),
    });

    const rows = await fetchClinicBoardSummary(client);
    expect(rows[0].device).toBeNull();
    expect(rows[0].latestClassification).toBeNull();
  });
});

describe("fetchClinicStressDailySummary", () => {
  it("fills in avg_motion (the RPC has none, clinic-wide) without lying about the row shape", async () => {
    const client = fakeClient(
      {},
      {
        clinic_stress_daily_summary: Promise.resolve({
          data: [{ day: "2026-07-11", calm: 5, mild: 2, moderate: 1, high: 0 }],
          error: null,
        }),
      },
    );

    const rows = await fetchClinicStressDailySummary(client, 14);
    expect(rows).toEqual([
      { day: "2026-07-11", calm: 5, mild: 2, moderate: 1, high: 0, avg_motion: null },
    ]);
  });

  it("returns an empty array for a clinic with nothing in the window", async () => {
    const client = fakeClient(
      {},
      { clinic_stress_daily_summary: Promise.resolve({ data: null, error: null }) },
    );
    expect(await fetchClinicStressDailySummary(client)).toEqual([]);
  });
});

describe("acknowledgeAlert", () => {
  it("returns the updated row and sends acknowledged fields", async () => {
    const captured: Record<string, unknown>[] = [];
    const updatedRow = { id: "a1", status: "acknowledged", acknowledged_by: "user-1" };
    const chain: Record<string, unknown> = {
      update: (values: Record<string, unknown>) => {
        captured.push(values);
        return chain;
      },
      eq: () => chain,
      select: () => chain,
      maybeSingle: async () => ({ data: updatedRow, error: null }),
    };
    const client = fakeClient({ alerts: chain });

    const result = await acknowledgeAlert(client, "a1", "user-1");
    expect(result).toEqual(updatedRow);
    expect(captured).toHaveLength(1);
    expect(captured[0].status).toBe("acknowledged");
    expect(captured[0].acknowledged_by).toBe("user-1");
    expect(captured[0].acknowledged_at).toEqual(expect.any(String));
  });

  it("returns null when the alert was no longer open (raced another acknowledger)", async () => {
    const chain: Record<string, unknown> = {
      update: () => chain,
      eq: () => chain,
      select: () => chain,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    const client = fakeClient({ alerts: chain });
    expect(await acknowledgeAlert(client, "a1", "user-1")).toBeNull();
  });
});

describe("acknowledgeAlerts (bulk, step 16)", () => {
  it("returns [] without touching the client when there are no ids", async () => {
    const client = { from: () => { throw new Error("must not query"); } } as unknown as SupabaseClient;
    expect(await acknowledgeAlerts(client, [], "user-1")).toEqual([]);
  });

  it("applies the open-status guard and returns the flipped rows", async () => {
    const calls: Record<string, unknown[]> = {};
    const chain: Record<string, unknown> = {
      update: (v: unknown) => ((calls.update = [v]), chain),
      in: (col: string, ids: unknown) => ((calls.in = [col, ids]), chain),
      eq: (col: string, v: unknown) => ((calls.eq = [col, v]), chain),
      select: () => Promise.resolve({ data: [{ id: "a1", status: "acknowledged" }], error: null }),
    };
    const client = { from: () => chain } as unknown as SupabaseClient;
    const updated = await acknowledgeAlerts(client, ["a1", "a2"], "user-1");
    expect(calls.in).toEqual(["id", ["a1", "a2"]]);
    expect(calls.eq).toEqual(["status", "open"]);
    expect((calls.update![0] as { acknowledged_by: string }).acknowledged_by).toBe("user-1");
    expect(updated).toHaveLength(1);
  });
});

type Row = Record<string, string>;

/** Answers like the real API: filters, sorts, and never sends more than `cap` rows.
 * Rows that tie on every sort column come back in a different order each time. */
function cappedTable(rows: Row[], cap = 1000) {
  const starts: string[] = [];
  const client = {
    from: () => {
      let found = [...rows];
      const sortBy: string[] = [];
      let end = cap;
      const filter = (keep: (row: Row) => boolean) => {
        found = found.filter(keep);
        return chain;
      };
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => filter((r) => r[column] === value),
        gte: (column: string, value: string) => {
          starts.push(value);
          return filter((r) => r[column] >= value);
        },
        lt: (column: string, value: string) => filter((r) => r[column] < value),
        order: (column: string) => {
          sortBy.push(column);
          return chain;
        },
        limit: (count: number) => {
          end = Math.min(count, cap);
          return chain;
        },
        then: (done: (v: { data: Row[]; error: null }) => unknown) => {
          if (starts.length % 2 === 0) found.reverse();
          found.sort((a, b) => {
            const column = sortBy.find((c) => a[c] !== b[c]);
            return column === undefined ? 0 : a[column] < b[column] ? -1 : 1;
          });
          return Promise.resolve({ data: found.slice(0, end), error: null }).then(done);
        },
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, starts };
}

describe.each([
  ["fetchTelemetrySince", fetchTelemetrySince, "captured_at"],
  ["fetchClassificationsSince", fetchClassificationsSince, "created_at"],
  ["fetchAlertsSince", fetchAlertsSince, "created_at"],
] as const)("%s", (_name, fetchSince, timeColumn) => {
  const SINCE = "2026-10-24T16:00:00.000Z";
  const UNTIL = "2026-11-06T16:00:00.000Z";
  // Seven rows share each timestamp, so page ends fall in the middle of a tie.
  const rows = (count: number): Row[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `row-${(i * 7919) % 100_003}`,
      dog_id: "dog-1",
      [timeColumn]: new Date(Date.parse(SINCE) + Math.floor(i / 7) * 1000).toISOString(),
    }));

  it.each([
    ["none", 0, 1000],
    ["part of a page", 60, 1000],
    ["exactly full pages", 2000, 1000],
    ["a part page at the end", 2580, 1000],
    ["a server that sends less than was asked for", 750, 300],
  ])("returns every row once, oldest first: %s", async (_case, count, cap) => {
    const all = rows(count);
    const { client } = cappedTable(all, cap);
    const got = (await fetchSince(client, "dog-1", SINCE)) as unknown as Row[];
    expect(got).toHaveLength(count);
    expect(new Set(got.map((r) => r.id)).size).toBe(count);
    const times = got.map((r) => r[timeColumn]);
    expect(times).toEqual([...times].sort());
  });

  it("starts each page where the last one ended, so none gets slower than the first", async () => {
    const all = rows(2580);
    const { client, starts } = cappedTable(all);
    await fetchSince(client, "dog-1", SINCE);
    expect(starts).toEqual([SINCE, all[999][timeColumn], all[1993][timeColumn]]);
  });

  it("starts at since and stops before until, for that dog only", async () => {
    const at = (id: string, time: string, dog = "dog-1"): Row => ({
      id,
      dog_id: dog,
      [timeColumn]: time,
    });
    const { client } = cappedTable([
      at("before", "2026-10-24T15:59:59.999Z"),
      at("first", SINCE),
      at("other-dog", "2026-11-01T00:00:00.000Z", "dog-2"),
      at("last", "2026-11-06T15:59:59.999Z"),
      at("next-day", UNTIL),
    ]);
    const ids = async (until?: string) =>
      (await fetchSince(client, "dog-1", SINCE, until)).map((r) => r.id);
    expect(await ids(UNTIL)).toEqual(["first", "last"]);
    expect(await ids()).toEqual(["first", "last", "next-day"]);
  });

  it("fails as a whole when a later page fails, instead of returning part of the rows", async () => {
    const { client, starts } = cappedTable(rows(2580));
    const from = client.from.bind(client);
    client.from = ((table: string) => {
      if (starts.length === 0) return from(table);
      const failing: Record<string, unknown> = {
        then: (done: (v: unknown) => unknown) =>
          Promise.resolve({ data: null, error: new Error("connection lost") }).then(done),
      };
      for (const step of ["select", "eq", "gte", "lt", "order", "limit"]) {
        failing[step] = () => failing;
      }
      return failing;
    }) as unknown as typeof client.from;
    await expect(fetchSince(client, "dog-1", SINCE)).rejects.toThrow("connection lost");
  });
});
