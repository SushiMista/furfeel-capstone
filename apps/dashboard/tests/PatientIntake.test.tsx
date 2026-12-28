import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PatientIntake } from "../src/pages/intake/PatientIntake.tsx";
import { ToastProvider } from "../src/components/ui/toast.tsx";
import {
  createDog,
  fetchAllDevices,
  fetchAllUsers,
  fetchClinics,
  registerDevice,
  updateDevice,
  updateDog,
} from "../src/lib/adminQueries.ts";
import * as queries from "../src/lib/queries.ts";
import { seedInitialBiotelemetry } from "../src/lib/biotelemetrySeeder.ts";
import { useCurrentRole } from "../src/lib/useCurrentRole.ts";
import type { Clinic, Device, Dog, User } from "../../../packages/shared/types/index.ts";

vi.mock("../src/lib/supabaseClient.ts", () => ({ supabase: {} }));
vi.mock("../src/lib/useCurrentRole.ts", () => ({ useCurrentRole: vi.fn() }));
vi.mock("../src/lib/biotelemetrySeeder.ts", () => ({ seedInitialBiotelemetry: vi.fn() }));
vi.mock("../src/lib/adminQueries.ts", () => ({
  createDog: vi.fn(),
  fetchAllDevices: vi.fn(),
  fetchAllUsers: vi.fn(),
  fetchClinics: vi.fn(),
  registerDevice: vi.fn(),
  updateDevice: vi.fn(),
  updateDog: vi.fn(),
}));
vi.mock("../src/lib/queries.ts", async (original) => ({
  ...(await original<typeof queries>()),
  assignDogOwners: vi.fn(),
  uploadDogPhoto: vi.fn(),
}));

const user = (id: string, name: string, extra: Partial<User> = {}) =>
  ({ id, name, email: `${id}@example.test`, phone: null, role: "owner", ...extra }) as User;
const device = (id: string, extra: Partial<Device> = {}) =>
  ({ id, device_code: id.toUpperCase(), display_name: null, dog_id: null, status: "inactive", ...extra }) as Device;

const signInAs = (role: string, clinicId: string | null) =>
  vi.mocked(useCurrentRole).mockReturnValue({ role, clinicId, name: null, email: null, loading: false });

beforeEach(() => {
  vi.resetAllMocks();
  // Not in jsdom
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();

  signInAs("veterinarian", "clinic-2");
  vi.mocked(fetchClinics).mockResolvedValue([
    { id: "clinic-1", name: "First Clinic" },
    { id: "clinic-2", name: "Second Clinic" },
  ] as Clinic[]);
  vi.mocked(fetchAllUsers).mockResolvedValue([
    user("ana", "Ana Reyes"),
    user("ben", "Benjie Cruz", { phone: "0917 222 3333" }),
    user("vet", "Ana the Vet", { role: "veterinarian" }),
  ]);
  vi.mocked(fetchAllDevices).mockResolvedValue([
    device("dev-1", { display_name: "Blue collar" }),
    device("dev-2"),
    device("dev-taken", { dog_id: "dog-9" }),
    device("dev-broken", { status: "maintenance" }),
  ]);
  vi.mocked(createDog).mockResolvedValue({ id: "dog-1", name: "Biscuit" } as Dog);
  vi.mocked(registerDevice).mockResolvedValue(device("dev-new"));
});

async function openForm() {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/admission"]}>
        <Routes>
          <Route path="/admission" element={<PatientIntake />} />
          <Route path="/dogs/:id" element={<p>Dog page</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
  await screen.findByLabelText("Name");
  return userEvent.setup();
}

/** Every call a mocked function received, so one toEqual checks both how often and with what. */
const callsTo = (fn: (...args: never[]) => unknown) => vi.mocked(fn).mock.calls as unknown[][];
const ownerSearch = () => screen.getByRole("combobox", { name: "Owner" });
const optionNames = () => screen.queryAllByRole("option", { name: /@/ }).map((o) => o.textContent);

async function fillRequired(u: ReturnType<typeof userEvent.setup>) {
  await u.type(screen.getByLabelText("Name"), " Biscuit ");
  await u.type(ownerSearch(), "ana{Enter}");
}
const admit = (u: ReturnType<typeof userEvent.setup>) =>
  u.click(screen.getByRole("button", { name: "Admit patient" }));

describe("Patient Admission", () => {
  it("needs only a name and an owner, and pairs no collar by default", async () => {
    const u = await openForm();
    expect(screen.queryByLabelText("Clinic")).not.toBeInTheDocument(); // admins only
    await admit(u);
    await u.type(screen.getByLabelText("Name"), "Biscuit");
    await admit(u);
    expect(createDog).not.toHaveBeenCalled(); // no owner yet

    await u.type(ownerSearch(), "ana{Enter}");
    await admit(u);

    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(callsTo(createDog)).toEqual([[{}, {
      name: "Biscuit",
      breed: null,
      sex: "unknown",
      birthdate: null,
      weight_kg: null,
      notes: null,
      owner_user_id: "ana",
      clinic_id: "clinic-2",
    }]]);
    expect(callsTo(queries.assignDogOwners)).toEqual([[{}, "dog-1", ["ana"]]]);
    for (const untouched of [queries.uploadDogPhoto, registerDevice, updateDevice, seedInitialBiotelemetry]) {
      expect(untouched).not.toHaveBeenCalled();
    }
    expect(screen.getByText("Patient Biscuit successfully admitted!")).toBeInTheDocument();
  });

  it("pairs an unassigned collar and seeds its first readings", async () => {
    const u = await openForm();
    const collar = screen.getByRole("combobox", { name: "Collar" });
    expect([...collar.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "Pair later",
      "Blue collar",
      "DEV-2",
      "Register a new collar…",
    ]);

    await fillRequired(u);
    await u.selectOptions(collar, "Blue collar");
    await admit(u);

    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(registerDevice).not.toHaveBeenCalled();
    expect(callsTo(updateDevice)).toEqual([[{}, "dev-1", { dog_id: "dog-1", status: "active" }]]);
    expect(callsTo(seedInitialBiotelemetry)).toEqual([
      [{}, { dogId: "dog-1", deviceId: "dev-1", baselineHr: 85, baselineRr: 20, count: 6 }],
    ]);
  });

  it("will not submit a new collar without a code, then registers and pairs it", async () => {
    const u = await openForm();
    await fillRequired(u);
    await u.selectOptions(screen.getByRole("combobox", { name: "Collar" }), "Register a new collar…");
    await admit(u);
    await u.type(screen.getByLabelText("New collar code"), "   ");
    await admit(u);
    expect(screen.getByText("Please enter the new collar's code.")).toBeInTheDocument();
    expect(createDog).not.toHaveBeenCalled();

    await u.type(screen.getByLabelText("New collar code"), "ff-dev-009");
    await admit(u);

    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(callsTo(registerDevice)).toEqual([[{}, "FF-DEV-009", "0.1.0"]]);
    expect(callsTo(updateDevice)).toEqual([[{}, "dev-new", { dog_id: "dog-1", status: "active" }]]);
    expect(callsTo(seedInitialBiotelemetry)).toEqual([[{}, expect.objectContaining({ deviceId: "dev-new" })]]);
  });

  it("passes the optional details and photo through, in order, and survives a failed photo upload", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(queries.uploadDogPhoto).mockRejectedValue(new Error("storage down"));
    const photo = new File(["x"], "biscuit.jpg", { type: "image/jpeg" });
    const u = await openForm();
    await fillRequired(u);
    await u.type(screen.getByLabelText("Breed"), "Aspin");
    await u.upload(screen.getByLabelText("Add photo"), photo);
    await u.click(screen.getByText("More details"));
    await u.selectOptions(screen.getByLabelText("Sex"), "Female");
    await u.type(screen.getByLabelText("Birthdate"), "2024-03-05");
    await u.type(screen.getByLabelText("Weight (kg)"), "14.5");
    await u.type(screen.getByLabelText("Notes"), "Post-op");
    expect(screen.getByText("4 filled in")).toBeInTheDocument();
    await u.selectOptions(screen.getByRole("combobox", { name: "Collar" }), "Register a new collar…");
    await u.type(screen.getByLabelText("New collar code"), "ff-1");
    await admit(u);

    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(callsTo(createDog)[0][1]).toMatchObject({
      breed: "Aspin",
      sex: "female",
      birthdate: "2024-03-05",
      weight_kg: 14.5,
      notes: "Post-op",
    });
    expect(callsTo(queries.uploadDogPhoto)).toEqual([[{}, "dog-1", photo]]);
    const order = [createDog, queries.assignDogOwners, queries.uploadDogPhoto, registerDevice, updateDevice, seedInitialBiotelemetry]
      .map((step) => vi.mocked(step).mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("adds owners from the keyboard without submitting", async () => {
    const u = await openForm();
    await fillRequired(u); // from here on a stray submit would go through
    expect(ownerSearch()).toHaveFocus();
    expect(ownerSearch()).toHaveValue("");

    await u.click(ownerSearch());
    await u.keyboard("{Enter}"); // list open but nothing typed: nobody is picked by accident
    await u.keyboard("{ArrowDown}");
    expect(optionNames()).toEqual(["Benjie Cruzben@example.test"]); // Ana is taken, the vet is not an owner
    await u.keyboard("{Escape}");
    expect(optionNames()).toEqual([]);
    await u.keyboard("0917 222{Enter}"); // by phone

    expect(createDog).not.toHaveBeenCalled();
    await admit(u);
    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(callsTo(createDog)[0][1]).toMatchObject({ owner_user_id: "ana" });
    expect(callsTo(queries.assignDogOwners)).toEqual([[{}, "dog-1", ["ana", "ben"]]]);
  });

  it("adds an owner by mouse and removes one again", async () => {
    const u = await openForm();
    await u.click(ownerSearch());
    await u.click(screen.getByRole("option", { name: /Benjie/ }));
    await u.click(screen.getByRole("button", { name: "Remove Benjie Cruz" }));
    expect(screen.queryByText("Benjie Cruz")).not.toBeInTheDocument();
    expect(ownerSearch()).toHaveFocus();
  });

  it("lets the photo be replaced and removed, freeing each preview", async () => {
    const u = await openForm();
    await u.upload(screen.getByLabelText("Add photo"), new File(["a"], "a.jpg", { type: "image/jpeg" }));
    await u.upload(screen.getByLabelText("Replace photo"), new File(["b"], "b.jpg", { type: "image/jpeg" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    await u.click(screen.getByRole("button", { name: "Remove photo" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Add photo")).toBeInTheDocument();
  });

  it("opens More details when a field hidden inside it is invalid", async () => {
    const u = await openForm();
    await fillRequired(u);
    const weight = screen.getByLabelText("Weight (kg)");
    expect(weight).not.toBeVisible();
    await u.type(weight, "14.55{Enter}");
    expect(weight).toBeVisible();
    expect(createDog).not.toHaveBeenCalled();
  });

  it("lets an admin choose the clinic", async () => {
    signInAs("admin", null);
    const u = await openForm();
    expect(screen.getByLabelText("Clinic")).toHaveDisplayValue("First Clinic");
    await u.selectOptions(screen.getByLabelText("Clinic"), "Second Clinic");
    await fillRequired(u);
    await admit(u);
    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(callsTo(createDog)[0][1]).toMatchObject({ clinic_id: "clinic-2" });
  });

  it("admits to the vet's own clinic even when a load from before their profile arrived ends last", async () => {
    vi.mocked(useCurrentRole).mockImplementation(() => {
      const [clinicId, setClinicId] = useState<string | null>(null);
      useEffect(() => setClinicId("clinic-2"), []);
      return { role: "veterinarian", clinicId, name: null, email: null, loading: false };
    });
    let endFirstLoad!: (rows: Clinic[]) => void;
    vi.mocked(fetchClinics).mockReturnValueOnce(new Promise((resolve) => (endFirstLoad = resolve)));
    const u = await openForm();
    await act(async () => endFirstLoad([{ id: "clinic-1", name: "First Clinic" }] as Clinic[]));
    expect(fetchClinics).toHaveBeenCalledTimes(2);

    await fillRequired(u);
    await admit(u);
    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(callsTo(createDog)[0][1]).toMatchObject({ clinic_id: "clinic-2" });
  });

  it("does not add the dog twice when a failed admission is tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(registerDevice).mockRejectedValueOnce({ code: "23505", message: "duplicate key value" });
    vi.mocked(updateDog).mockResolvedValue({ id: "dog-1", name: "Biscuit" } as Dog);
    const u = await openForm();
    await fillRequired(u);
    await u.selectOptions(screen.getByRole("combobox", { name: "Collar" }), "Register a new collar…");
    const code = screen.getByLabelText("New collar code");
    await u.type(code, "taken");
    await admit(u);
    expect(await screen.findByText(/Couldn't admit patient/)).toBeInTheDocument();

    await u.clear(code);
    await u.type(code, "free");
    await u.type(screen.getByLabelText("Breed"), "Aspin"); // edits made in between are kept
    await admit(u);

    expect(await screen.findByText("Dog page")).toBeInTheDocument();
    expect(createDog).toHaveBeenCalledTimes(1);
    expect(callsTo(updateDog)).toEqual([[{}, "dog-1", expect.objectContaining({ breed: "Aspin" })]]);
    expect(callsTo(registerDevice).map((call) => call[1])).toEqual(["TAKEN", "FREE"]);
  });

  it("explains empty lists", async () => {
    vi.mocked(fetchAllDevices).mockResolvedValue([]);
    vi.mocked(fetchAllUsers).mockResolvedValue([]);
    const u = await openForm();
    expect(screen.getByRole("option", { name: "No unassigned collars" })).toBeDisabled();
    await u.click(ownerSearch());
    expect(screen.getByText(/No registered owners found/)).toBeInTheDocument();
  });

  it("says when no owner matches, and never drops a typed name silently", async () => {
    const u = await openForm();
    await fillRequired(u);
    await u.type(ownerSearch(), "zzz");
    expect(screen.getByText("No owner matches “zzz”.")).toBeInTheDocument();
    await admit(u);
    expect(screen.getByText("Please choose the owner from the list.")).toBeInTheDocument();
    expect(createDog).not.toHaveBeenCalled();
  });
});
