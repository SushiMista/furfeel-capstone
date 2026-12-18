import { describe, expect, it } from "vitest";
import { collarRank, collarState, needsAttention } from "../src/lib/deviceStatus.ts";

const collar = (status: "active" | "offline" | "maintenance", battery_percent: number | null, dog_id: string | null) => ({
  status,
  battery_percent,
  dog_id,
});

describe("collar status", () => {
  it("flags offline and low-battery collars", () => {
    expect(needsAttention(collar("offline", 54, "d"))).toBe(true);
    expect(needsAttention(collar("active", 15, "d"))).toBe(true);
    expect(needsAttention(collar("active", 16, "d"))).toBe(false);
    expect(needsAttention(collar("active", null, "d"))).toBe(false);
  });

  it("gives the reason in plain words", () => {
    expect(collarState(collar("offline", 54, "d"))).toBe("Not sending data");
    expect(collarState(collar("active", 10, "d"))).toBe("Low battery");
    expect(collarState(collar("maintenance", 90, "d"))).toBe("Maintenance");
    expect(collarState(collar("active", 90, null))).toBe("Not assigned to a dog");
    expect(collarState(collar("active", 90, "d"))).toBe("Sending");
  });

  it("treats an assigned collar with nothing recent as not sending", () => {
    const old = { ...collar("active", 95, "d"), last_seen_at: "2026-09-17T05:39:00Z" };
    expect(collarState(old)).toBe("Not sending data");
    expect(needsAttention(old)).toBe(true);
    expect(collarState({ ...collar("active", 95, "d"), last_seen_at: null })).toBe("Never sent data");
    expect(collarState({ ...collar("active", 95, "d"), last_seen_at: new Date().toISOString() })).toBe("Sending");
  });

  it("ranks problems, then unassigned, then the rest", () => {
    const ranks = [collar("active", 90, "d"), collar("active", 90, null), collar("offline", 90, "d")].map(collarRank);
    expect(ranks).toEqual([2, 1, 0]);
  });
});
