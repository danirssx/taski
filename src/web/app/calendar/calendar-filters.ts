/** Hidden tracks of the calendar, kept in this browser like the list presentation. */
const key = "taski.calendarHiddenTracks";

export function readHiddenTracks(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  } catch { return []; }
}

export function saveHiddenTracks(hidden: readonly string[]): void {
  try { localStorage.setItem(key, JSON.stringify(hidden)); }
  catch { /* The filter still applies until the tab reloads. */ }
}
