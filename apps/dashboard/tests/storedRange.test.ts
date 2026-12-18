import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { readStoredRange, useStoredRange } from "../src/lib/useStoredRange.ts";

describe("useStoredRange", () => {
  beforeEach(() => localStorage.clear());

  it("remembers the chosen range for the next visit", () => {
    const first = renderHook(() => useStoredRange("furfeel:test-range"));
    expect(first.result.current[0]).toBe(14);
    act(() => first.result.current[1](90));
    first.unmount();

    const again = renderHook(() => useStoredRange("furfeel:test-range"));
    expect(again.result.current[0]).toBe(90);
  });

  it("falls back to 14 days for a value no picker offers", () => {
    localStorage.setItem("furfeel:test-range", "365");
    expect(readStoredRange("furfeel:test-range")).toBe(14);
  });
});
