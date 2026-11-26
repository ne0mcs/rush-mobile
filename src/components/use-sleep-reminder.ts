import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { supabase } from "../lib/supabase";
import { remindersChanged } from "./reminder-events";
import { clockMinutes, defaultZone } from "./checkin-window";

type Settings = { sleep_reminder_enabled: boolean | null; sleep_reminder_time: string | null };
type Snapshot = { owner: string; date: string; time: number; enabled: boolean; logged: boolean };
const swissClock = new Intl.DateTimeFormat("en-GB", { timeZone: defaultZone, year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const listeners = new Set<(owner: string, date: string) => void>();

export function publishSleepSaved(owner: string, date: string) {
  listeners.forEach(listener => listener(owner, date));
  remindersChanged(owner);
}

export function sleepClock(now: Date) {
  const parts = swissClock.formatToParts(now);
  const part = (key: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === key)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, minute: Number(part("hour")) * 60 + Number(part("minute")) };
}

export function useSleepReminder(owner: string | null, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [now, setNow] = useState(() => new Date());
  const day = sleepClock(now);

  useEffect(() => {
    if (!enabled || !owner) return;
    const userId = owner;
    let alive = true;
    let revision = 0;

    async function refresh() {
      const request = ++revision;
      const today = sleepClock(new Date()).date;
      try {
        const [settings, night] = await Promise.all([
          supabase.from("daily_checkin_settings").select("sleep_reminder_enabled,sleep_reminder_time")
            .eq("user_id", userId).maybeSingle<Settings>(),
          supabase.from("sleep_entries").select("id").eq("user_id", userId).eq("sleep_date", today).maybeSingle<{ id: string }>(),
        ]);
        if (settings.error || night.error) throw settings.error ?? night.error;
        if (!alive || request !== revision) return;
        setNow(new Date());
        setSnapshot({ owner: userId, date: today, time: clockMinutes((settings.data?.sleep_reminder_time ?? "08:00").slice(0, 5)) ?? 480,
          enabled: settings.data?.sleep_reminder_enabled !== false, logged: !!night.data });
      } catch {
        if (alive && request === revision) setSnapshot(null);
      }
    }

    function onSaved(savedOwner: string, date: string) {
      if (savedOwner !== userId) return;
      revision += 1;
      setSnapshot(current => current?.owner === userId && current.date === date ? { ...current, logged: true } : current);
      void refresh();
    }

    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      setNow(new Date());
      if (AppState.currentState === "active" || AppState.currentState === null) void refresh();
      timer = setTimeout(tick, 60_000 - Date.now() % 60_000 + 50);
    }

    void refresh();
    timer = setTimeout(tick, 60_000 - Date.now() % 60_000 + 50);
    const app = AppState.addEventListener("change", state => {
      if (state === "active") {
        setNow(new Date());
        void refresh();
      }
    });
    listeners.add(onSaved);
    return () => { alive = false; clearTimeout(timer); app.remove(); listeners.delete(onSaved); };
  }, [owner, enabled]);

  return enabled && !!snapshot && snapshot.owner === owner && snapshot.date === day.date &&
    snapshot.enabled && !snapshot.logged && day.minute >= snapshot.time;
}
