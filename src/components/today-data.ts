import { supabase } from "../lib/supabase";
import { defaultZone, localDate } from "./checkin-window";

const swiss = new Intl.DateTimeFormat("en-CA", { timeZone: defaultZone, year: "numeric", month: "2-digit", day: "2-digit" });
const days = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
export function calendarDay(now: Date) {
  const parts = swiss.formatToParts(now);
  return ["year", "month", "day"].map(key => parts.find(part => part.type === key)?.value).join("-");
}
export function dayOffset(date: string, offset: number) {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}
function weekday(date: string) {
  return new Date(date + "T12:00:00Z").getUTCDay();
}

type Sport = {
  version: number;
  programs?: { id: number; startDate: string; endDate: string; sessions: { id: number; name: string; type: string; day: string | null }[] }[];
  weekOverrides?: { programId: number; sessionId: number; day: string; weekKey: string }[];
  workoutHistory?: { programId: number; sessionId: number; completedAt: string | null }[];
  activeWorkout?: { programId: number; sessionId: number; sessionName: string } | null;
};
type Runs = { activities?: { programId?: number | null; plannedSessionId: number | null; date: string }[] };
type Report = { program_id: number | string; session_id: number | string; status: string; target_date: string | null };
type Event = { id: string; title: string; start_time: string | null; location: string | null };
type Task = { id: string; text: string; parent: string; module: "projets" | "objectifs"; date: string | null; priority: number };
type Bill = { id: string; name: string; next_due_date: string };
type Sleep = { duration_minutes: number; quality: number | null };
type Checkin = { date: string; zone: string; cutoff: string; done: boolean };
type SportItem = { key: string; label: string; state: string; running: boolean; active: boolean };
type Nutrition = { calories: number; protein: number; meals: number };
type Supplements = { taken: number; total: number };

export type Snapshot = {
  agenda?: Event[] | null; sport?: SportItem[] | null; projects?: Task[] | null; goals?: Task[] | null;
  sleep?: Sleep | null; nutrition?: Nutrition | null; supplements?: Supplements | null; bills?: Bill[] | null;
  checkin?: Checkin | null; failed: boolean;
};
export type Visibility = Record<Exclude<keyof Snapshot, "failed">, boolean>;
type Response<T> = { data: T | null; error: unknown };
function checked<T>({ data, error }: Response<T>): T | null {
  if (error) throw error;
  return data;
}

export function sportForToday(sport: Sport | null, runs: Runs | null, reports: Report[], date: string): SportItem[] {
  if (!sport || sport.version !== 2) return [];
  const day = weekday(date);
  const week = dayOffset(date, -((day + 6) % 7));
  const active = sport.activeWorkout;
  const items = (sport.programs ?? []).filter(program => program.startDate <= date && program.endDate >= date)
    .flatMap(program => (program.sessions ?? []).flatMap(session => {
      const report = reports.find(row => Number(row.program_id) === program.id && Number(row.session_id) === session.id);
      const override = sport.weekOverrides?.find(row => row.programId === program.id && row.sessionId === session.id && row.weekKey === week);
      const planned = report?.status === "postponed" && report.target_date
        ? report.target_date === date : (override?.day ?? session.day) === days[day];
      const inProgress = active?.programId === program.id && active.sessionId === session.id;
      if (!planned && !inProgress) return [];
      const running = session.type === "Running";
      const complete = running
        ? runs?.activities?.some(run => run.plannedSessionId === session.id && (run.programId == null || run.programId === program.id) && run.date === date)
        : sport.workoutHistory?.some(workout => workout.sessionId === session.id && (workout.programId === 0 || workout.programId === program.id)
          && workout.completedAt && calendarDay(new Date(workout.completedAt)) === date);
      const state = inProgress ? "En cours" : session.type === "Repos" ? "Repos" : complete ? "Terminée"
        : report?.status === "recovery" ? "Repos récupération" : report?.status === "missed" ? "Manquée" : "À faire";
      return [{ key: `${program.id}/${session.id}`, label: session.name, state, running, active: inProgress }];
    }));
  if (active && !items.some(item => item.active)) {
    items.unshift({ key: `${active.programId}/${active.sessionId}`, label: active.sessionName, state: "En cours", running: false, active: true });
  }
  return items.sort((a, b) => Number(b.active) - Number(a.active));
}
export function nextTasks(data: Snapshot) {
  return [...(data.projects ?? []), ...(data.goals ?? [])]
    .sort((a, b) => (a.date ?? "9999-12-31").localeCompare(b.date ?? "9999-12-31") || a.priority - b.priority)
    .slice(0, 3);
}

export async function loadToday(owner: string, now: Date, visible: Visibility): Promise<Snapshot> {
  const date = calendarDay(now);
  const db = supabase;
  const result: Snapshot = { failed: false };
  async function tile<K extends Exclude<keyof Snapshot, "failed">>(key: K, load: () => Promise<Snapshot[K]>) {
    if (!visible[key]) return;
    try { result[key] = await load(); }
    catch { result.failed = true; }
  }
  await Promise.all([
    tile("agenda", async () => checked(await db.from("calendar_events").select("id,title,start_time,location")
      .eq("user_id", owner).eq("event_date", date).order("start_time", { nullsFirst: true }).order("id").limit(4)) as Event[]),
    tile("sport", async () => {
      const [cloud, exceptions] = await Promise.all([
        db.from("user_sport_data").select("sport_data,running_data").eq("user_id", owner).maybeSingle(),
        db.from("jarvis_session_exceptions").select("program_id,session_id,status,target_date").eq("user_id", owner)
          .eq("week_start", dayOffset(date, -((weekday(date) + 6) % 7))),
      ]);
      const row = checked(cloud);
      return sportForToday(row?.sport_data as Sport | null, row?.running_data as Runs | null, (checked(exceptions) ?? []) as Report[], date);
    }),
    tile("checkin", async () => {
      const settings = checked(await db.from("daily_checkin_settings").select("available_from,timezone").eq("user_id", owner)
        .maybeSingle<{ available_from: string | null; timezone: string | null }>());
      const zone = settings?.timezone || defaultZone;
      const day = localDate(now, zone);
      const checkin = checked(await db.from("daily_checkins").select("completed_at").eq("user_id", owner).eq("checkin_date", day.date)
        .maybeSingle<{ completed_at: string | null }>());
      return { date: day.date, zone, cutoff: (settings?.available_from ?? "21:00").slice(0, 5), done: !!checkin?.completed_at };
    }),
    tile("sleep", async () => checked(await db.from("sleep_entries").select("duration_minutes,quality")
      .eq("user_id", owner).eq("sleep_date", date).maybeSingle()) as Sleep | null),
    tile("nutrition", async () => {
      const rows = checked(await db.from("nutrition_entries").select("calories,protein").eq("user_id", owner).eq("entry_date", date)) ?? [];
      return rows.reduce<Nutrition>((total, row) => ({ meals: total.meals + 1, calories: total.calories + Number(row.calories ?? 0),
        protein: total.protein + Number(row.protein ?? 0) }), { meals: 0, calories: 0, protein: 0 });
    }),
    tile("supplements", async () => {
      const [plan, intakes] = await Promise.all([
        db.from("supplements").select("id,days_of_week").eq("user_id", owner).eq("is_active", true),
        db.from("supplement_intakes").select("supplement_id,status").eq("user_id", owner).eq("intake_date", date),
      ]);
      const due = (checked(plan) ?? []).filter(row => row.days_of_week?.includes(weekday(date)));
      const taken = new Set((checked(intakes) ?? []).filter(row => row.status === "taken").map(row => row.supplement_id));
      return { total: due.length, taken: due.filter(item => taken.has(item.id)).length };
    }),
    tile("projects", async () => {
      // Reuse the owner-scoped project relationship to exclude archived and paused projects.
      const rows = checked(await db.from("project_tasks").select("id,title,due_date,projects!project_tasks_project_owner_fk!inner(name,status,priority)")
        .eq("user_id", owner).eq("completed", false).eq("is_next_action", true).eq("projects.status", "active")
        .order("due_date", { nullsFirst: false }).order("id")) ?? [];
      return rows.flatMap(row => {
        // PostgREST returns the referenced project as a to-one object.
        const project = row.projects as unknown as { name: string; priority: string } | null;
        return project ? [{ id: row.id, text: row.title, parent: project.name, module: "projets" as const,
          date: row.due_date, priority: project.priority === "high" ? 0 : project.priority === "medium" ? 1 : 2 }] : [];
      });
    }),
    tile("goals", async () => {
      const rows = checked(await db.from("goals").select("id,title,next_action,target_date")
        .eq("user_id", owner).eq("status", "active").not("next_action", "is", null).neq("next_action", "")
        .order("target_date", { nullsFirst: false }).order("id").limit(3)) ?? [];
      return rows.map(row => ({ id: row.id, text: row.next_action, parent: row.title, module: "objectifs",
        date: row.target_date, priority: 3 }));
    }),
    tile("bills", async () => checked(await db.from("finance_recurring_items").select("id,name,next_due_date")
      .eq("user_id", owner).eq("is_active", true).eq("item_type", "expense")
      .lte("next_due_date", dayOffset(date, 7)).order("next_due_date").order("id").limit(3)) as Bill[]),
  ]);
  return result;
}
