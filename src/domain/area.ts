import { TaskiError } from "./ticket.ts";

/** A track is a configured area or one created in Taski, plus a mutable plan: priority and an optional target date. */
export const priorities = [1, 2, 3] as const;
export type Priority = typeof priorities[number];
export const defaultPriority: Priority = 2;

/** active: shown everywhere. archived: hidden with its tickets kept, restorable. deleted: gone; its tickets were moved. */
export const trackStates = ["active", "archived", "deleted"] as const;
export type TrackState = typeof trackStates[number];

export interface AreaPlan {
  areaId: string;
  /** Stored name: the label of a track created in Taski, or a rename of a configured area. Null uses the configured label. */
  label: string | null;
  state: TrackState;
  priority: Priority;
  /** Calendar date in the installation, `YYYY-MM-DD`, or null when the track has no deadline. */
  targetDate: string | null;
  /** 0 until the first change is saved. */
  version: number;
  updatedBy: string | null;
  updatedAt: string | null;
}
export type AreaPlanChanges = Partial<Pick<AreaPlan, "priority" | "targetDate">> & { label?: string };
export interface AreaReceipt { areaId: string; version: number; changed: string[] }

export function unplanned(areaId: string): AreaPlan {
  return { areaId, label: null, state: "active", priority: defaultPriority, targetDate: null, version: 0, updatedBy: null, updatedAt: null };
}

export function priority(value: unknown): Priority {
  if (!(priorities as readonly unknown[]).includes(value)) throw new TaskiError("INVALID_INPUT", "Invalid priority: expected 1, 2 or 3");
  return value as Priority;
}

export function targetDate(value: unknown): string | null {
  if (value === null) return null;
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (match) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) return value as string;
  }
  throw new TaskiError("INVALID_INPUT", "Invalid targetDate: expected an existing YYYY-MM-DD date or null");
}

/** Same rule as configured area IDs: lowercase letter first, then 0–47 lowercase letters, digits, _ or -. */
export function trackId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_-]{0,47}$/.test(value)) {
    throw new TaskiError("INVALID_INPUT", "Invalid areaId: use 1–48 lowercase letters, digits, _ or -, starting with a letter");
  }
  return value;
}

export function trackLabel(value: unknown): string {
  const label = typeof value === "string" ? value.trim() : "";
  if (!label || label.length > 64) throw new TaskiError("INVALID_INPUT", "Invalid label: expected 1–64 characters");
  return label;
}
