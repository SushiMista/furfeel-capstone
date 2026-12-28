import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmOverridePanel } from "../src/components/ConfirmOverridePanel.tsx";
import { ToastProvider } from "../src/components/ui/toast.tsx";
import { addStressLabel } from "../src/lib/queries.ts";
import type { StressClassification, StressLevel } from "../../../packages/shared/types/index.ts";

vi.mock("../src/lib/supabaseClient.ts", () => ({ supabase: {} }));
vi.mock("../src/lib/useAuth.ts", () => ({ useAuth: () => ({ session: { user: { id: "vet-1" } } }) }));
vi.mock("../src/lib/queries.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/queries.ts")>()),
  fetchStressLabels: vi.fn().mockResolvedValue([]),
  addStressLabel: vi.fn().mockResolvedValue({ id: "label-1" }),
}));

const result = (id: string, stress_level: StressLevel) =>
  ({ id, telemetry_reading_id: `reading-${id}`, stress_level, created_at: "2026-12-28T02:00:00Z" }) as StressClassification;
const panel = (latest: StressClassification | null) => (
  <ToastProvider>
    <ConfirmOverridePanel dogId="dog-1" latest={latest} />
  </ToastProvider>
);

describe("ConfirmOverridePanel (ground-truth labels)", () => {
  beforeEach(() => vi.mocked(addStressLabel).mockClear());

  it("saves the answer against the reading the vet judged, not one that arrived later", async () => {
    const { rerender } = render(panel(result("a", "calm")));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(); // nothing is picked for the vet

    await userEvent.click(screen.getByRole("radio", { name: "mild" }));
    rerender(panel(result("b", "mild"))); // a new reading comes in while the vet types
    await userEvent.type(screen.getByLabelText("Note"), "Pacing");
    await userEvent.click(screen.getByRole("button", { name: "Save correction" }));

    expect(addStressLabel).toHaveBeenCalledWith(expect.anything(), {
      dog_id: "dog-1",
      classification_id: "a",
      telemetry_reading_id: "reading-a",
      vet_user_id: "vet-1",
      confirmed_level: "mild",
      agreed_with_model: false,
      note: "Pacing",
    });
  });

  it("saves without a reading when the collar isn't sending", async () => {
    render(panel(null));
    await userEvent.click(screen.getByRole("radio", { name: "calm" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(addStressLabel).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ classification_id: null, telemetry_reading_id: null, agreed_with_model: null }),
    );
  });
});
