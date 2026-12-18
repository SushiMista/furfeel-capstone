// Monitoring board tile (docs/05), a compact take on the mobile card: photo, a
// gradient in the stress colour, and only the vitals staff scan for. Battery
// and alerts appear when there's a problem; the rest shows on hover or focus.
// Photos can be changed in place.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, Camera, PawPrint, RefreshCw } from "lucide-react";
import { supabase } from "../lib/supabaseClient.ts";
import { getMediaSignedUrl, uploadDogPhoto, type MonitoringBoardRow } from "../lib/queries.ts";
import { formatPosture } from "../lib/posture.ts";
import { timeAgo } from "../lib/time.ts";
import { currentLevel, isFresh } from "../lib/freshness.ts";
import { HarnessBattery } from "./HarnessBattery.tsx";
import { cn } from "../lib/cn.ts";
import { dogTint } from "../lib/dogTint.ts";
import { useToast } from "./ui/toast.tsx";
import { friendlyError } from "../lib/errors.ts";

/** Frosted chip for the card's photo, matching the mobile app. */
function GlassChip({
  icon: Icon,
  children,
  title,
}: {
  icon?: React.ElementType;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur-md"
    >
      {Icon && <Icon size={12} aria-hidden="true" className="shrink-0" />}
      {children}
    </span>
  );
}

export function DogCard({
  row,
  now = Date.now(),
  onPhotoChanged,
}: {
  row: MonitoringBoardRow;
  /** Board clock, so a card turns "No recent data" without a reload. */
  now?: number;
  onPhotoChanged: (dogId: string, newPhotoPath?: string) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const { dog, device, latestReading, latestClassification, openAlertCount } = row;
  // Only a recent level is shown as the dog's state; an old one is history.
  const level = currentLevel(latestClassification, now);
  const lastAt = latestReading?.captured_at ?? latestClassification?.created_at ?? null;
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoVersion, setPhotoVersion] = useState<number>(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!dog.photo_path) {
      setPhotoUrl(null);
      return;
    }
    let cancelled = false;
    getMediaSignedUrl(supabase, dog.photo_path)
      .then((url) => {
        if (!cancelled) {
          const separator = url.includes("?") ? "&" : "?";
          const freshUrl = photoVersion > 0 ? `${url}${separator}t=${photoVersion}` : url;
          setPhotoUrl(freshUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [dog.photo_path, photoVersion]);

  // Clean up blob object URLs to prevent memory leaks
  useEffect(() => {
    return () => {
      if (photoUrl && photoUrl.startsWith("blob:")) {
        URL.revokeObjectURL(photoUrl);
      }
    };
  }, [photoUrl]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // Clear file input so selecting the same file triggers change
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast("error", "Please select an image file (JPG, PNG, WebP).");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast("error", "Image must be under 10MB in size.");
      return;
    }

    // Immediate optimistic preview so the user gets instant visual confirmation
    const objectUrl = URL.createObjectURL(file);
    setPhotoUrl(objectUrl);
    setUploading(true);
    setUploadError(false);

    try {
      const newPath = await uploadDogPhoto(supabase, dog.id, file);
      const timestamp = Date.now();
      setPhotoVersion(timestamp);
      toast("success", `✨ Photo updated for ${dog.name}`);
      onPhotoChanged(dog.id, newPath);
    } catch (err) {
      setUploadError(true);
      // Revert optimistic preview back to previous saved signed URL
      setPhotoVersion((v) => v + 1);
      toast("error", friendlyError(err, `update photo for ${dog.name}`));
    } finally {
      setUploading(false);
    }
  };

  const isMaintenance = device?.status === "maintenance";
  const online = Boolean(device) && isFresh(lastAt, now) && !isMaintenance;
  const offline = Boolean(device) && !online && !isMaintenance && device?.status !== "inactive";
  const battery = latestReading?.battery_percent ?? device?.battery_percent;
  // Only a low battery earns space on the photo; an old "95%" is just noise.
  const showBattery = typeof battery === "number" && battery <= 15;
  const urgent = level === "moderate" || level === "high";

  // Same gradient as the mobile card: clear over the photo, rising into the
  // stress colour so urgent dogs stand out across a room.
  const tone = level ? `var(--ff-status-${level}-fg)` : "var(--ff-brand-ink)";
  const dark = `color-mix(in srgb, ${tone} 60%, black)`;
  const collarStatus = online
    ? "Collar sending"
    : isMaintenance
      ? "Maintenance"
      : offline
        ? "Collar not sending"
        : device
          ? "Collar inactive"
          : "No collar";
  const details = [
    [dog.breed, row.ownerName],
    [
      dog.ward_location,
      dog.admission_status && dog.admission_status !== "outpatient"
        ? dog.admission_status.replace(/_/g, " ")
        : null,
    ],
    [
      latestReading?.ambient_temperature_c != null ? `Room ${latestReading.ambient_temperature_c}°C` : null,
      latestReading ? formatPosture(latestReading.posture).shortLabel : null,
    ],
  ]
    .map((line) => line.filter(Boolean).join(" · "))
    .filter(Boolean);
  const updated = uploadError
    ? "Upload failed"
    : latestReading
      ? timeAgo(latestReading.captured_at)
      : "Awaiting data";

  return (
    <div
      onClick={(e) => {
        // Prevent navigation if clicking interactive elements like camera button or file input
        if ((e.target as HTMLElement).closest("button, input")) return;
        navigate(`/dogs/${dog.id}`);
      }}
      className={cn(
        "group relative h-40 overflow-hidden rounded-xl shadow-sm cursor-pointer transition-shadow duration-200",
        "hover:shadow-lg",
        urgent && "outline outline-[3px] -outline-offset-[3px]",
        !photoUrl && dogTint(dog.id),
      )}
      style={urgent ? { outlineColor: tone } : undefined}
    >
      {photoUrl ? (
        <img
          src={photoUrl}
          alt={dog.name}
          loading="lazy"
          onError={() => setPhotoUrl(null)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
      ) : (
        <div className="absolute inset-x-0 top-6 flex justify-center text-white/70">
          <PawPrint size={48} aria-hidden="true" />
        </div>
      )}

      <div
        className="absolute inset-0"
        style={{
          background: `linear-gradient(to bottom, rgba(0,0,0,.05), transparent 30%, color-mix(in srgb, ${dark} 60%, transparent) 60%, color-mix(in srgb, ${dark} 95%, transparent))`,
        }}
      />

      <div
        className="absolute inset-0 bg-black/45 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
        aria-hidden="true"
      />

      {uploading && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 backdrop-blur-[2px]">
          <RefreshCw size={22} className="animate-spin text-white mb-1.5" />
          <span className="text-[11px] font-bold text-white tracking-wide drop-shadow">Saving...</span>
        </div>
      )}

      <div className="absolute inset-0 z-10 flex flex-col justify-between p-2">
        <div className="flex items-start justify-between gap-1">
          <div className="flex min-w-0 items-center gap-1">
            {showBattery && (
              <HarnessBattery
                onPhoto
                percent={battery}
                reportedAt={latestReading?.captured_at}
                offline={offline}
              />
            )}
            {openAlertCount > 0 && (
              <GlassChip icon={Bell} title="Open alerts">
                {openAlertCount}
              </GlassChip>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              aria-label={dog.photo_path ? `Replace ${dog.name}'s photo` : `Add photo of ${dog.name}`}
              title={dog.photo_path ? `Change photo of ${dog.name}` : `Add photo of ${dog.name}`}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20 text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-white/30 focus-visible:opacity-100 group-hover:opacity-100"
            >
              {uploading ? (
                <RefreshCw size={12} aria-hidden="true" className="animate-spin" />
              ) : (
                <Camera size={12} aria-hidden="true" />
              )}
            </button>
            <GlassChip>
              {level && <span className="h-2 w-2 rounded-full bg-white" aria-hidden="true" />}
              {level ? level[0].toUpperCase() + level.slice(1) : lastAt ? "No recent data" : "No readings yet"}
            </GlassChip>
          </div>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFileChange}
        />

        <div className="min-w-0 text-white">
          <Link
            to={`/dogs/${dog.id}`}
            className="block truncate text-base font-bold leading-tight text-white hover:underline"
          >
            {dog.name}
          </Link>
          <p className="m-0 truncate text-xs text-white/90">
            {!level
              ? lastAt
                ? `Last reading ${timeAgo(lastAt)}`
                : "Waiting for the collar"
              : latestReading?.heart_rate_bpm != null || latestReading?.respiratory_rate_bpm != null
                ? `${latestReading.heart_rate_bpm ?? "—"} bpm · ${latestReading.respiratory_rate_bpm ?? "—"} br/min`
                : "Vitals not reported"}
          </p>
          <div className="hidden pt-1 text-[11px] leading-snug text-white/85 group-hover:block group-focus-within:block">
            {details.map((line) => (
              <p key={line} className="m-0 truncate">
                {line}
              </p>
            ))}
            <p className="m-0 truncate" aria-live="polite">
              {collarStatus} · {updated}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
