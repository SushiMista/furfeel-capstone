// Plain status for a collar, and which collars need someone's attention.
import type { Device } from "../../../../packages/shared/types/index.ts";
import { isFresh } from "./freshness.ts";

/** Same cutoff as the harness battery pill. */
const LOW_BATTERY_PERCENT = 15;

type CollarState = Pick<Device, "status" | "battery_percent" | "dog_id"> & {
  /** Omit when unknown; null means the collar has never sent anything. */
  last_seen_at?: string | null;
};

/** An assigned, active collar with nothing recent (lib/freshness.ts) has stopped
 * sending even if the server hasn't flipped it to offline yet. */
function notSending(device: CollarState, now: number): boolean {
  if (device.status === "offline") return true;
  return (
    device.status === "active" &&
    Boolean(device.dog_id) &&
    device.last_seen_at !== undefined &&
    !isFresh(device.last_seen_at, now)
  );
}

function lowBattery(device: CollarState): boolean {
  return device.battery_percent != null && device.battery_percent <= LOW_BATTERY_PERCENT;
}

export function needsAttention(device: CollarState, now: number = Date.now()): boolean {
  return notSending(device, now) || lowBattery(device);
}

export function collarState(device: CollarState, now: number = Date.now()): string {
  if (notSending(device, now)) return device.last_seen_at === null ? "Never sent data" : "Not sending data";
  if (lowBattery(device)) return "Low battery";
  if (device.status === "maintenance") return "Maintenance";
  if (device.status === "inactive") return "Inactive";
  return device.dog_id ? "Sending" : "Not assigned to a dog";
}

/** Problems first, then unassigned collars, then everything else. */
export function collarRank(device: CollarState, now: number = Date.now()): number {
  if (needsAttention(device, now)) return 0;
  return device.dog_id ? 2 : 1;
}
