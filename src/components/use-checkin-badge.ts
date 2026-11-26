import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { supabase } from "../lib/supabase";
import { canEdit, defaultZone, localDate, subscribeCheckinChanges } from "./checkin-window";

type Snapshot = { owner: string; date: string; zone: string; cutoff: string; completed: boolean };

export function useCheckinBadge(owner: string | null, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [now, setNow] = useState(() => new Date());
  const saved = snapshot?.owner === owner ? snapshot : null;
  const day = localDate(now, saved?.zone ?? defaultZone);

  useEffect(() => {
    if (!owner || !enabled) {
      setSnapshot(null);
      return;
    }
    let active = true;
    let revision = 0;

    async function load(userId: string) {
      const request = ++revision;
      try {
        const settings = await supabase.from("daily_checkin_settings").select("available_from,timezone")
          .eq("user_id", userId).maybeSingle();
        if (settings.error) throw settings.error;
        if (!active || request !== revision) return;

        const zone = settings.data?.timezone || defaultZone;
        const today = localDate(new Date(), zone).date;
        const checkin = await supabase.from("daily_checkins").select("completed_at")
          .eq("user_id", userId).eq("checkin_date", today).maybeSingle();
        if (checkin.error) throw checkin.error;
        if (active && request === revision) {
          setSnapshot({ owner: userId, date: today, zone, cutoff: (settings.data?.available_from ?? "21:00").slice(0, 5),
            completed: !!checkin.data?.completed_at });
          setNow(new Date());
        }
      } catch {
        if (active && request === revision) setSnapshot(null);
      }
    }

    void load(owner);
    let clock: ReturnType<typeof setTimeout>;
    function tick() {
      setNow(new Date());
      clock = setTimeout(tick, 60_000 - Date.now() % 60_000 + 50);
    }
    tick();
    const refresh = setInterval(() => { if (AppState.currentState === "active") void load(owner); }, 60_000);
    const lifecycle = AppState.addEventListener("change", status => {
      if (status === "active") {
        setNow(new Date());
        void load(owner);
      }
    });
    const unsubscribe = subscribeCheckinChanges(change => {
      if (change.owner !== owner) return;
      setSnapshot(current => {
        if (!current || current.owner !== owner) return current;
        if ("cutoff" in change) return { ...current, cutoff: change.cutoff };
        return current.date === change.date ? { ...current, completed: true } : current;
      });
      void load(owner);
    });
    return () => {
      active = false;
      clearTimeout(clock);
      clearInterval(refresh);
      lifecycle.remove();
      unsubscribe();
    };
  }, [owner, enabled, day.date]);

  return enabled && !!saved && saved.date === day.date && !saved.completed && canEdit(day.minutes, saved.cutoff);
}
