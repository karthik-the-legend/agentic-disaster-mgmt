// Slices of the record ADMS keeps. A slice in which no source was read has no
// value, and is never treated as zero.
export function hours(n) {
  const end = Math.floor(Date.now() / 36e5);
  return Array.from({ length: n }, (_, i) => new Date((end - n + 1 + i) * 36e5));
}
export const hourKey = (d) => d.toISOString().slice(0, 13);
/** Hours for a day or two, days after that. */
export function slotsFor(days) {
  if (days <= 2) return hours(24 * days).map((d) => ({ from: +d, to: +d + 36e5, label: new Intl.DateTimeFormat("en-IN", { hour: "numeric" }).format(d), full: new Intl.DateTimeFormat("en-IN", { weekday: "short", hour: "numeric" }).format(d) }));
  const midnight = new Date().setHours(0, 0, 0, 0);
  return Array.from({ length: days }, (_, n) => { const d = new Date(midnight); d.setDate(d.getDate() - days + 1 + n); const e = new Date(d); e.setDate(e.getDate() + 1); const t = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(d); return { from: +d, to: +e, label: t, full: t }; });
}
/** The hourly check records that touch a slice of time. */
export const inSlot = (checks, s, source) => checks.filter((c) => { const at = +new Date(`${c.hour}:00:00Z`); return (!source || c.source === source) && at >= s.from - 36e5 + 1 && at < s.to; });
/** A count for a slice, or null when it cannot be known. None found for India means nothing unless SACHET was read. */
export function countIn(checks, s, count, { source = "", region = "" } = {}) {
  const read = (id) => inSlot(checks, s, id).some((c) => c.ok);
  if (!read(source)) return null;
  return count || (read(source || (region === "IN" ? "sachet" : "")) ? 0 : null);
}
