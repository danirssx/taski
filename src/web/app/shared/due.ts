/**
 * Delivery dates as the API sends them: `YYYY-MM-DD` (all day) or `YYYY-MM-DDTHH:MM`, in the installation's local time.
 * They are calendar values, so they are formatted without time zone conversion.
 */
const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function dueParts(due: string | null | undefined): { date: string; time: string } {
  return { date: due?.slice(0, 10) ?? "", time: due && due.length > 10 ? due.slice(11, 16) : "" };
}

/** Builds a due value from a date input and an optional time input; an empty date clears it. */
export function joinDue(date: string, time: string): string | null {
  if (!date) return null;
  return time ? `${date}T${time}` : date;
}

/** `4 dic` or `4 dic, 10:00`. */
export function formatDue(due: string): string {
  const { date, time } = dueParts(due);
  const label = `${Number(date.slice(8, 10))} ${months[Number(date.slice(5, 7)) - 1]}`;
  return time ? `${label}, ${time}` : label;
}
