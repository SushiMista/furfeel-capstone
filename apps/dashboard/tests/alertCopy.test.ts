import { describe, expect, it } from "vitest";
import { alertDetails, alertHeadline, groupAlerts } from "../src/lib/alertCopy.ts";
import type { Alert } from "../../../packages/shared/types/index.ts";

const alert = (id: string, overrides: Partial<Alert> = {}) =>
  ({ id, dog_id: "dog-1", type: "high_stress", status: "open", ...overrides }) as Alert;

describe("alert wording", () => {
  it("uses a plain title, and none for unknown types", () => {
    expect(alertHeadline("device_offline")).toBe("Device stopped sending data");
    expect(alertHeadline("something_new")).toBeNull();
  });

  it("moves the device code and last seen time into the details, on a 12-hour clock", () => {
    const details = (lastSeen: string) =>
      alertDetails(`Device COLLAR-BOCHI stopped sending data (last seen ${lastSeen}).`);

    expect(details("2026-12-10 15:01 PST")).toBe("COLLAR-BOCHI · Last seen Dec 10, 2026, 3:01 PM PST");
    expect(details("2026-09-07 05:39 PST")).toBe("COLLAR-BOCHI · Last seen Sep 7, 2026, 5:39 AM PST");
    // Midnight and noon, and the zone label older rows were stored with.
    expect(details("2026-08-22 00:16 UTC")).toBe("COLLAR-BOCHI · Last seen Aug 22, 2026, 12:16 AM UTC");
    expect(details("2026-01-31 12:00 PST")).toBe("COLLAR-BOCHI · Last seen Jan 31, 2026, 12:00 PM PST");
  });

  it("returns anything it can't read exactly as stored", () => {
    for (const message of [
      "Bochi seems a bit stressed.",
      "Device COLLAR-BOCHI stopped sending data (last seen 2026-12-10 24:00 PST).",
      "Device COLLAR-BOCHI stopped sending data (last seen 2026-12-10 25:01 PST).",
      "Device COLLAR-BOCHI stopped sending data (last seen 2026-13-10 15:01 PST).",
      "Device COLLAR-BOCHI stopped sending data (last seen never).",
    ]) {
      expect(alertDetails(message)).toBe(message);
    }
  });
});

describe("groupAlerts", () => {
  it("collapses repeats for one dog and keeps other dogs, types and statuses apart", () => {
    const groups = groupAlerts([
      alert("a"),
      alert("b", { dog_id: "dog-2" }),
      alert("c"),
      alert("d", { type: "device_offline" }),
      alert("e", { status: "resolved" }),
    ]);

    expect(groups.map((g) => g.latest.id)).toEqual(["a", "b", "d", "e"]);
    expect(groups[0].earlier.map((a) => a.id)).toEqual(["c"]);
  });
});
