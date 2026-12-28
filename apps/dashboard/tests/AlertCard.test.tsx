import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AlertCard } from "../src/components/AlertCard.tsx";
import type { Alert, Dog } from "../../../packages/shared/types/index.ts";

vi.mock("../src/lib/supabaseClient.ts", () => ({ supabase: {} }));

function dog(overrides: Partial<Dog> = {}): Dog {
  return {
    id: "dog-1",
    owner_user_id: "u1",
    clinic_id: null,
    name: "Joshua Valderama",
    breed: "Aspin",
    birthdate: `${new Date().getFullYear() - 8}-01-01`,
    sex: "male",
    weight_kg: 10,
    notes: null,
    photo_path: null,
    created_at: "2026-07-01T00:00:00Z",
    ...overrides,
  };
}

function alert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: "a1",
    dog_id: "dog-1",
    classification_id: null,
    severity: "critical",
    type: "high_stress",
    message: "Stress level is high — requires review.",
    status: "open",
    acknowledged_by: null,
    acknowledged_at: null,
    created_at: "2026-07-11T08:00:00Z",
    ...overrides,
  };
}

describe("AlertCard", () => {
  it("shows an Acknowledge button for open alerts and calls the handler", async () => {
    const onAcknowledge = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <AlertCard alert={alert()} onAcknowledge={onAcknowledge} />
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByRole("button", { name: /acknowledge/i }));
    await waitFor(() => expect(onAcknowledge).toHaveBeenCalledTimes(1));
  });

  it("hides the button and fades once acknowledged", () => {
    const { container } = render(
      <MemoryRouter>
        <AlertCard
          alert={alert({ status: "acknowledged", acknowledged_by: "u1" })}
          onAcknowledge={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: /acknowledge/i })).not.toBeInTheDocument();
    expect(container.querySelector(".alert-acknowledged")).not.toBeNull();
    expect(screen.getAllByText(/acknowledged/i).length).toBeGreaterThan(0);
  });

  it("shows plain wording with dog and collar links for device_offline alerts", () => {
    render(
      <MemoryRouter>
        <AlertCard
          alert={alert({
            type: "device_offline",
            message: "Device FURFEEL-DEV-0002 stopped sending data (last seen 2026-08-22 17:16 UTC).",
          })}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Open dog")).toBeInTheDocument();
    expect(screen.getByText("Check collar")).toBeInTheDocument();
    expect(screen.getByText("Device stopped sending data")).toBeInTheDocument();
    expect(screen.getByText(/FURFEEL-DEV-0002 · Last seen Aug 22, 2026, 5:16 PM UTC/)).toBeInTheDocument();
  });

  it("shows whose alert it is, leaving out anything not on record", () => {
    const card = (who: Dog) => (
      <MemoryRouter>
        <AlertCard alert={alert()} dog={who} />
      </MemoryRouter>
    );
    const { rerender } = render(card(dog()));
    expect(screen.getByText("Joshua Valderama")).toBeInTheDocument();
    expect(screen.getByText("Aspin · Male · 8 years old · 10 kg")).toBeInTheDocument();
    expect(screen.getByText("High")).toBeInTheDocument();

    rerender(card(dog({ breed: "Unknown", sex: "unknown", birthdate: null })));
    expect(screen.getByText("10 kg")).toBeInTheDocument();
  });

  it("collapses repeats behind a toggle", async () => {
    render(
      <MemoryRouter>
        <AlertCard alert={alert()} earlier={[alert({ id: "a2" }), alert({ id: "a3" })]} />
      </MemoryRouter>,
    );

    expect(screen.getByText(/3 alerts/)).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show repeats" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
