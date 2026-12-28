import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AlertFeed } from "../src/components/AlertFeed.tsx";
import { attentionSummary } from "../src/components/NeedsAttentionList.tsx";
import type { Alert, Dog } from "../../../packages/shared/types/index.ts";
import type { ClinicBoardRow } from "../src/lib/queries.ts";

vi.mock("../src/lib/supabaseClient.ts", () => ({ supabase: {} }));

const alert = (id: string, created_at: string): Alert => ({
  id,
  dog_id: "dog-1",
  classification_id: null,
  severity: "critical",
  type: "high_stress",
  message: "High stress detected",
  status: "open",
  acknowledged_by: null,
  acknowledged_at: null,
  created_at,
});

describe("Overview panels", () => {
  it("folds repeats into one row and acknowledges them together", async () => {
    const onAck = vi.fn().mockResolvedValue(undefined);
    const bochi = { id: "dog-1", name: "Bochi", breed: "Aspin", sex: "female", photo_path: null } as Dog;
    render(
      <MemoryRouter>
        <AlertFeed
          alerts={[alert("a2", "2026-07-10T02:00:00Z"), alert("a1", "2026-07-10T01:00:00Z")]}
          dogsById={new Map([[bochi.id, bochi]])}
          onAcknowledge={onAck}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/2× in a row/)).toBeInTheDocument();
    expect(screen.getByText("Aspin · Female")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Acknowledge .* for Bochi/ }));
    await waitFor(() => expect(onAck).toHaveBeenCalledTimes(2));
  });

  it("summarises flagged dogs worst first and skips calm", () => {
    const fresh = new Date().toISOString();
    let n = 0;
    const row = (level: "calm" | "mild" | "high", at = fresh) =>
      ({ dog: { id: `d${n++}`, name: `Dog ${n}` }, device: { status: "active" }, latestClassification: { stress_level: level, created_at: at } }) as unknown as ClinicBoardRow;
    expect(attentionSummary([row("mild"), row("high"), row("calm"), row("high")])).toBe("2 high · 1 mild");
  });

  it("ignores old readings but keeps dogs with open alerts", () => {
    const old = "2026-01-01T00:00:00Z";
    const rows = [
      { dog: { id: "a", name: "A" }, device: { status: "active" }, latestClassification: { stress_level: "high", created_at: old } },
      { dog: { id: "b", name: "B" }, device: { status: "active" }, latestClassification: { stress_level: "calm", created_at: old } },
    ] as unknown as ClinicBoardRow[];
    expect(attentionSummary(rows)).toBe("");
    expect(attentionSummary(rows, new Map([["b", 2]]))).toBe("1 with an open alert");
  });
});
