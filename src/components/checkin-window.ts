export const defaultZone = "Europe/Zurich";
const lateWindow = 4 * 60;

export function clockMinutes(value: string) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  return match && Number(match[1]) < 24 ? Number(match[1]) * 60 + Number(match[2]) : null;
}
export function localDate(now: Date, zone: string) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    formatter = new Intl.DateTimeFormat("en-CA", { timeZone: defaultZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  }
  const parts = formatter.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? "";
  const minutes = Number(value("hour")) * 60 + Number(value("minute"));
  const utc = new Date(`${value("year")}-${value("month")}-${value("day")}T00:00:00Z`);
  if (minutes < lateWindow) utc.setUTCDate(utc.getUTCDate() - 1);
  return { minutes, date: utc.toISOString().slice(0, 10), weekday: utc.getUTCDay() };
}
export function canEdit(minutes: number, cutoff: string) {
  return minutes < lateWindow || minutes >= (clockMinutes(cutoff) ?? 21 * 60);
}
type CheckinChange = { owner: string } & ({ date: string } | { cutoff: string });
const listeners = new Set<(change: CheckinChange) => void>();

export function subscribeCheckinChanges(listener: (change: CheckinChange) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function publishCheckinChange(change: CheckinChange) {
  listeners.forEach(listener => listener(change));
}
