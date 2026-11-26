import { supabase } from "../lib/supabase";
import { clockMinutes, defaultZone } from "./checkin-window";
import { dayOffset } from "./today-data";

export type Kind = "bilan" | "nuit" | "calendrier" | "factures" | "complements";
export type Switches = Record<Kind, boolean>;
type Reminder = { id: string; time: number; title: string; body: string };
type Plan = Partial<Record<Kind, Reminder[]>>;
type Settings = { available_from: string | null; reminder_enabled: boolean | null; timezone: string | null;
  sleep_reminder_enabled: boolean | null; sleep_reminder_time: string | null };
type Row = { id: string; event_date: string; start_time: string | null; reminder_minutes: number | null };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  const saved = formatters.get(zone);
  if (saved) return saved;
  try {
    const result = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    formatters.set(zone, result);
    return result;
  } catch { return formatter(defaultZone); }
}

function wallDate(time: number, zone: string) {
  const parts = formatter(zone).formatToParts(time);
  const at = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? "";
  return { date: `${at("year")}-${at("month")}-${at("day")}`, minutes: Number(at("hour")) * 60 + Number(at("minute")) };
}

export function scheduledTime(date: string, minutes: number, zone = defaultZone) {
  const intended = Date.parse(date + "T00:00:00Z") + minutes * 60_000;
  if (!Number.isFinite(intended)) return NaN;
  // Convert the calendar wall time independently of the phone's current timezone.
  let candidate = intended;
  let previous = candidate;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const actual = wallDate(candidate, zone);
    const correction = intended - (Date.parse(actual.date + "T00:00:00Z") + actual.minutes * 60_000);
    if (!correction) return candidate;
    const next = candidate + correction;
    if (next === previous) return Math.max(candidate, next);
    previous = candidate;
    candidate = next;
  }
  return candidate;
}

function minutes(value: string | null | undefined, fallback: number) {
  return clockMinutes((value ?? "").slice(0, 5)) ?? fallback;
}
function check<T>({ data, error }: { data: T | null; error: unknown }) {
  if (error) throw error;
  return data;
}
async function all<T extends { id: string }>(get: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let page = 0; ; page += 100) {
    const data = check(await get(page, page + 99)) ?? [];
    rows.push(...data);
    if (data.length < 100) return rows;
  }
}

export async function reminderPlan(owner: string, enabled: Switches, now: number): Promise<Plan> {
  const first = wallDate(now, defaultZone).date;
  const horizon = 7;
  const days = Array.from({ length: horizon }, (_, i) => dayOffset(first, i));
  const last = dayOffset(first, horizon - 1);
  const db = supabase;
  const plan: Plan = {};
  async function section(kind: Kind, load: () => Promise<Reminder[]>) {
    if (!enabled[kind]) { plan[kind] = []; return; }
    try { plan[kind] = (await load()).filter(item => item.time > now); }
    catch { /* Preserve the existing reminders for a source that could not be read. */ }
  }
  const settings = enabled.bilan || enabled.nuit
    ? db.from("daily_checkin_settings").select("available_from,reminder_enabled,timezone,sleep_reminder_enabled,sleep_reminder_time")
      .eq("user_id", owner).maybeSingle<Settings>().then(check)
    : Promise.resolve(null);

  await Promise.all([
    section("bilan", async () => {
      const config = await settings;
      if (config?.reminder_enabled === false) return [];
      const zone = config?.timezone || defaultZone;
      const start = wallDate(now, zone).date;
      const end = dayOffset(start, horizon - 1);
      const rows = check(await db.from("daily_checkins").select("checkin_date").eq("user_id", owner)
        .gte("checkin_date", dayOffset(start, -1)).lte("checkin_date", end).not("completed_at", "is", null)) ?? [];
      const done = new Set(rows.map(row => row.checkin_date));
      const cutoff = minutes(config?.available_from, 21 * 60);
      return Array.from({ length: horizon }, (_, i) => dayOffset(start, i)).flatMap(date => {
        const checkinDay = cutoff < 240 ? dayOffset(date, -1) : date;
        return done.has(checkinDay) ? [] : [{ id: checkinDay, time: scheduledTime(date, cutoff, zone), title: "Bilan quotidien",
          body: "Ton bilan est disponible. Prends un instant pour faire le point." }];
      });
    }),
    section("nuit", async () => {
      const config = await settings;
      if (config?.sleep_reminder_enabled === false) return [];
      const rows = check(await db.from("sleep_entries").select("sleep_date").eq("user_id", owner)
        .gte("sleep_date", first).lte("sleep_date", last)) ?? [];
      const done = new Set(rows.map(row => row.sleep_date));
      return days.filter(date => !done.has(date)).map(date => ({ id: date, time: scheduledTime(date, minutes(config?.sleep_reminder_time, 480)),
        title: "Ma nuit", body: "Renseigne ton sommeil dans Rush." }));
    }),
    section("calendrier", async () => {
      const rows = await all<Row>((start, end) => db.from("calendar_events").select("id,event_date,start_time,reminder_minutes")
        .eq("user_id", owner).gte("event_date", first).lte("event_date", dayOffset(last, 1)).order("id").range(start, end));
      return rows.flatMap(row => {
        const time = scheduledTime(row.event_date, minutes(row.start_time, 540)) - (row.reminder_minutes ?? 0) * 60_000;
        return time >= scheduledTime(dayOffset(last, 1), 0) ? [] : [{ id: row.id, time, title: "Calendrier",
          body: "Un événement de ton calendrier approche." }];
      });
    }),
    section("factures", async () => {
      const rows = check(await db.from("finance_recurring_items").select("next_due_date").eq("user_id", owner)
        .eq("is_active", true).eq("item_type", "expense").gte("next_due_date", first).lte("next_due_date", last)) ?? [];
      return [...new Set(rows.map(row => row.next_due_date))].map(date => ({ id: date, time: scheduledTime(date, 540),
        title: "Factures", body: "Tu as une échéance aujourd’hui. Consulte-la dans Rush." }));
    }),
    section("complements", async () => {
      const [planRows, intakeRows] = await Promise.all([
        all<{ id: string; days_of_week: number[] }>((start, end) => db.from("supplements").select("id,days_of_week")
          .eq("user_id", owner).eq("is_active", true).order("id").range(start, end)),
        all<{ id: string; supplement_id: string; intake_date: string }>((start, end) => db.from("supplement_intakes").select("id,supplement_id,intake_date")
          .eq("user_id", owner).eq("status", "taken").gte("intake_date", first).lte("intake_date", last).order("id").range(start, end)),
      ]);
      const taken = new Set(intakeRows.map(row => `${row.intake_date}/${row.supplement_id}`));
      return days.filter(date => {
        const weekday = new Date(date + "T12:00:00Z").getUTCDay();
        return planRows.some(row => row.days_of_week.includes(weekday) && !taken.has(`${date}/${row.id}`));
      }).map(date => ({ id: date, time: scheduledTime(date, 20 * 60 + 30), title: "Compléments",
        body: "Il te reste des prises à enregistrer aujourd’hui." }));
    }),
  ]);
  return plan;
}
