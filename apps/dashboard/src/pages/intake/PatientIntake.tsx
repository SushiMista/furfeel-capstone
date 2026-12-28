import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, ChevronRight, X } from "lucide-react";
import { supabase } from "../../lib/supabaseClient.ts";
import { useCurrentRole } from "../../lib/useCurrentRole.ts";
import { useToast } from "../../components/ui/toast.tsx";
import { Card } from "../../components/ui/card.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input, Label, Select, Textarea } from "../../components/ui/input.tsx";
import { CardSkeleton } from "../../components/ui/skeleton.tsx";
import { cn } from "../../lib/cn.ts";
import { friendlyError } from "../../lib/errors.ts";
import {
  createDog,
  fetchAllDevices,
  fetchAllUsers,
  fetchClinics,
  registerDevice,
  updateDevice,
  updateDog,
} from "../../lib/adminQueries.ts";
import { assignDogOwners, collarName, uploadDogPhoto } from "../../lib/queries.ts";
import { seedInitialBiotelemetry } from "../../lib/biotelemetrySeeder.ts";
import type { Clinic, Device, DogSex, User } from "../../../../../packages/shared/types/index.ts";

const POPUP = "absolute inset-x-0 top-full z-10 mt-1 rounded-md border border-hairline bg-surface shadow-card";

function Field({ label, htmlFor, className, children }: {
  label: string; htmlFor: string; className?: string; children: ReactNode;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <Label htmlFor={htmlFor} className="mb-1.5">{label}</Label>
      {children}
    </div>
  );
}

/** Patient Admission (docs/05): one short form. A name and an owner are enough;
 * everything else is optional and stays out of the way until asked for. */
export function PatientIntake() {
  const navigate = useNavigate();
  const toast = useToast();
  const { role, clinicId: userClinicId } = useCurrentRole();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** The dog a failed attempt already saved. */
  const savedDogId = useRef<string | null>(null);

  // Reference data
  const [users, setUsers] = useState<User[]>([]);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);

  // Dog
  const [name, setName] = useState("");
  const [breed, setBreed] = useState("");
  const [sex, setSex] = useState<DogSex>("unknown");
  const [birthdate, setBirthdate] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [notes, setNotes] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);

  // Clinic and owners
  const [selectedClinicId, setSelectedClinicId] = useState("");
  const [selectedOwners, setSelectedOwners] = useState<User[]>([]);
  const [ownerQuery, setOwnerQuery] = useState("");
  /** Highlighted row of the owner list: null = list closed, -1 = open with nothing highlighted. */
  const [activeOwner, setActiveOwner] = useState<number | null>(null);
  const ownerInput = useRef<HTMLInputElement>(null);

  // Collar: "" = pair later, "new" = register one now, anything else = that device's id
  const [collar, setCollar] = useState("");
  const [newCollarCode, setNewCollarCode] = useState("");

  // Load reference datasets
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [uList, cList, dList] = await Promise.all([
        fetchAllUsers(supabase).catch(() => [] as User[]),
        fetchClinics(supabase).catch(() => [] as Clinic[]),
        fetchAllDevices(supabase).catch(() => [] as Device[]),
      ]);

      setUsers(uList);
      setClinics(cList);
      setDevices(dList);

      // Auto-set clinic if user has one
      if (userClinicId) {
        setSelectedClinicId(userClinicId);
      } else if (cList.length > 0) {
        setSelectedClinicId(cList[0].id);
      }
    } catch (err) {
      toast("error", friendlyError(err, "load intake options"));
    } finally {
      setLoading(false);
    }
  }, [userClinicId, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!photoFile) return;
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => {
      URL.revokeObjectURL(url);
      setPhotoPreview(null);
    };
  }, [photoFile]);

  const availableDevices = devices.filter((d) => !d.dog_id && d.status !== "maintenance");

  const owners = users.filter((u) => u.role === "owner" || !u.role);
  const query = ownerQuery.trim().toLowerCase();
  const ownerMatches = owners.filter(
    (o) =>
      !selectedOwners.some((s) => s.id === o.id) &&
      [o.name, o.email, o.phone].some((v) => v?.toLowerCase().includes(query)),
  );
  const highlightedOwner: User | undefined = ownerMatches[activeOwner ?? -1];

  function searchOwners(text: string) {
    setOwnerQuery(text);
    setActiveOwner(text.trim() ? 0 : -1); // Enter takes the top match, but never a random owner from an empty box
  }

  function addOwner(owner: User) {
    setSelectedOwners((prev) => [...prev, owner]);
    setOwnerQuery("");
    setActiveOwner(null);
  }

  function handleOwnerKeys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault(); // picks an owner; must not submit the form
      if (highlightedOwner) addOwner(highlightedOwner);
    } else if (e.key === "Escape") {
      setActiveOwner(null);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (activeOwner ?? -1) + (e.key === "ArrowDown" ? 1 : -1);
      setActiveOwner(Math.max(0, Math.min(next, ownerMatches.length - 1)));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (!name.trim()) {
      toast("error", "Please enter the dog's name.");
      return;
    }

    // A name typed but not picked counts as unfinished; it would otherwise be dropped silently.
    if (selectedOwners.length === 0 || ownerQuery.trim()) {
      toast("error", "Please choose the owner from the list.");
      return;
    }

    if (collar === "new" && !newCollarCode.trim()) {
      toast("error", "Please enter the new collar's code.");
      return;
    }

    setSubmitting(true);
    try {
      const ownerIds = selectedOwners.map((o) => o.id);

      // The first owner also goes in owner_user_id for backward compatibility
      const input = {
        name: name.trim(),
        breed: breed.trim() || null,
        sex,
        birthdate: birthdate || null,
        weight_kg: weightKg ? parseFloat(weightKg) : null,
        notes: notes.trim() || null,
        owner_user_id: ownerIds[0],
        // Vets admit to their own clinic. Until their profile loads, the clinic field holds a guess.
        clinic_id: (role !== "admin" && userClinicId) || selectedClinicId || null,
      };

      // 1. Create the dog. Trying again after a later step failed must not add it twice.
      const dog = savedDogId.current
        ? await updateDog(supabase, savedDogId.current, input)
        : await createDog(supabase, input);
      savedDogId.current = dog.id;

      // 1b. Register all selected owners in dog_owners
      await assignDogOwners(supabase, dog.id, ownerIds);

      // 2. Upload photo if provided; a failed upload must not stop the admission
      if (photoFile) {
        try {
          await uploadDogPhoto(supabase, dog.id, photoFile);
        } catch (photoErr) {
          console.warn("Photo upload warning:", photoErr);
        }
      }

      // 3. Pair the collar, registering it first if it is new, then seed its first readings
      if (collar) {
        const deviceId =
          collar === "new"
            ? (await registerDevice(supabase, newCollarCode.trim().toUpperCase(), "0.1.0")).id
            : collar;
        await updateDevice(supabase, deviceId, { dog_id: dog.id, status: "active" });
        toast("success", `Paired collar with ${dog.name}`);
        await seedInitialBiotelemetry(supabase, {
          dogId: dog.id,
          deviceId,
          baselineHr: 85,
          baselineRr: 20,
          count: 6,
        });
      }

      toast(
        "success",
        ownerIds.length > 1
          ? `Patient ${dog.name} successfully admitted with ${ownerIds.length} registered owners!`
          : `Patient ${dog.name} successfully admitted!`,
      );
      navigate(`/dogs/${dog.id}`);
    } catch (err) {
      toast("error", friendlyError(err, "admit patient"));
    } finally {
      setSubmitting(false);
    }
  }

  const detailsFilled = [sex !== "unknown", birthdate, weightKg, notes.trim()].filter(Boolean).length;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold text-ink">Admit a patient</h1>
        <p className="mt-1 text-sm text-ink-muted">Only the name and owner are required.</p>
      </div>

      {loading ? (
        <CardSkeleton lines={6} />
      ) : (
        <Card className="p-5 sm:p-8">
          <form onSubmit={handleSubmit} className="flex flex-col gap-6">
            <div className="grid grid-cols-[auto_1fr] items-end gap-4 sm:grid-cols-[auto_1fr_1fr]">
              <div className="relative">
                <label className="flex h-16 w-16 cursor-pointer items-center justify-center overflow-hidden rounded-full bg-brand-soft text-brand transition-colors duration-fast hover:text-brand-strong has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand">
                  <span className="sr-only">{photoPreview ? "Replace photo" : "Add photo"}</span>
                  {photoPreview ? (
                    <img src={photoPreview} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <Camera size={22} strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) setPhotoFile(file);
                      e.target.value = ""; // lets the same photo be picked again after removing it
                    }}
                  />
                </label>
                {photoPreview && (
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() => setPhotoFile(null)}
                    className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full border border-hairline bg-surface text-ink-muted after:absolute after:-inset-2.5 hover:text-ink"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              <Field label="Name" htmlFor="dog-name">
                <Input id="dog-name" autoComplete="off" required value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Breed" htmlFor="dog-breed" className="col-span-2 sm:col-span-1">
                <Input id="dog-breed" value={breed} onChange={(e) => setBreed(e.target.value)} />
              </Field>
            </div>

            <Field label="Owner" htmlFor="owner-search">
              <div className="relative">
                <Input
                  ref={ownerInput}
                  id="owner-search"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={activeOwner !== null && ownerMatches.length > 0}
                  aria-controls="owner-list"
                  aria-activedescendant={highlightedOwner && `owner-${highlightedOwner.id}`}
                  autoComplete="off"
                  required={selectedOwners.length === 0}
                  placeholder={selectedOwners.length === 0 ? "Search by name, email or phone" : "Add another owner"}
                  value={ownerQuery}
                  onChange={(e) => searchOwners(e.target.value)}
                  onClick={() => searchOwners(ownerQuery)}
                  onBlur={() => setActiveOwner(null)}
                  onKeyDown={handleOwnerKeys}
                />
                {activeOwner !== null && ownerMatches.length > 0 && (
                  <ul
                    id="owner-list"
                    role="listbox"
                    aria-label="Registered owners"
                    onMouseDown={(e) => e.preventDefault()} // keep focus in the search box, so blur doesn't close the list first
                    className={cn(POPUP, "max-h-64 overflow-y-auto py-1")}
                  >
                    {ownerMatches.map((o, i) => (
                      <li
                        key={o.id}
                        id={`owner-${o.id}`}
                        role="option"
                        aria-selected={i === activeOwner}
                        ref={i === activeOwner ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                        onMouseMove={() => setActiveOwner(i)}
                        onClick={() => addOwner(o)}
                        className={cn(
                          "flex min-h-10 cursor-pointer flex-wrap items-center gap-x-2 px-3 py-1.5 text-sm text-ink-muted",
                          i === activeOwner && "bg-brand-soft text-ink",
                        )}
                      >
                        <span className="max-w-full truncate text-ink">{o.name}</span>
                        <span className="max-w-full truncate text-xs">{o.email}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div role="status">
                  {activeOwner !== null && ownerMatches.length === 0 && (
                    <p className={cn(POPUP, "px-3 py-2.5 text-sm text-ink-muted")}>
                      {owners.length === 0
                        ? "No registered owners found. Owners create their account in the FurFeel app."
                        : query
                          ? `No owner matches “${ownerQuery.trim()}”.`
                          : "Every registered owner is already added."}
                    </p>
                  )}
                </div>
              </div>
              <ul aria-live="polite" className="flex flex-wrap gap-x-2">
                {selectedOwners.map((o) => (
                  <li
                    key={o.id}
                    title={o.email}
                    className="mt-2 flex h-8 max-w-full items-center rounded-pill bg-brand-soft pl-3 text-sm font-medium text-brand-strong"
                  >
                    <span className="truncate">{o.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${o.name}`}
                      onClick={() => {
                        setSelectedOwners((prev) => prev.filter((s) => s.id !== o.id));
                        ownerInput.current?.focus();
                      }}
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-pill after:absolute after:-inset-1 hover:text-ink"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </Field>

            {role === "admin" && (
              <Field label="Clinic" htmlFor="intake-clinic">
                <Select id="intake-clinic" value={selectedClinicId} onChange={(e) => setSelectedClinicId(e.target.value)}>
                  {clinics.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}

            <Field label="Collar" htmlFor="collar">
              <Select id="collar" value={collar} onChange={(e) => setCollar(e.target.value)}>
                <option value="">Pair later</option>
                {availableDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {collarName(d)}
                  </option>
                ))}
                {availableDevices.length === 0 && <option disabled>No unassigned collars</option>}
                <option value="new">Register a new collar…</option>
              </Select>
            </Field>
            {collar === "new" && (
              <Field label="New collar code" htmlFor="new-collar-code">
                <Input
                  id="new-collar-code"
                  autoComplete="off"
                  required
                  placeholder="e.g. FF-DEV-008"
                  value={newCollarCode}
                  onChange={(e) => setNewCollarCode(e.target.value)}
                  className="uppercase placeholder:normal-case"
                />
              </Field>
            )}

            {/* Opens itself if a field inside is invalid: the browser cannot point at a hidden one. */}
            <details className="group" onInvalidCapture={(e) => { e.currentTarget.open = true; }}>
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm [&::-webkit-details-marker]:hidden">
                <ChevronRight
                  size={16}
                  aria-hidden="true"
                  className="-ml-1 text-ink-muted transition-transform duration-fast group-open:rotate-90"
                />
                <span className="font-medium text-ink">More details</span>
                <span className="text-ink-muted group-open:hidden">
                  {detailsFilled > 0 ? `${detailsFilled} filled in` : "Sex, birthdate, weight, notes"}
                </span>
              </summary>
              <div className="grid gap-4 pt-3 sm:grid-cols-3">
                <Field label="Sex" htmlFor="dog-sex">
                  <Select id="dog-sex" value={sex} onChange={(e) => setSex(e.target.value as DogSex)}>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="unknown">Unknown</option>
                  </Select>
                </Field>
                <Field label="Birthdate" htmlFor="dog-birthdate">
                  <Input id="dog-birthdate" type="date" value={birthdate} onChange={(e) => setBirthdate(e.target.value)} />
                </Field>
                <Field label="Weight (kg)" htmlFor="dog-weight">
                  <Input
                    id="dog-weight"
                    type="number"
                    step="0.1"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                  />
                </Field>
                <Field label="Notes" htmlFor="dog-notes" className="sm:col-span-3">
                  <Textarea id="dog-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </Field>
              </div>
            </details>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={submitting} onClick={() => navigate("/board")}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Admitting…" : "Admit patient"}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
