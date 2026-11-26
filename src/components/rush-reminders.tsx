import { useRouter, type Href } from "expo-router";
import * as Notifications from "expo-notifications";
import { useEffect, useState } from "react";
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { supabase } from "../lib/supabase";
import { subscribeCheckinChanges } from "./checkin-window";
import { remindersChanged, subscribeReminders } from "./reminder-events";
import { reminderPlan, type Kind, type Switches } from "./reminder-plan";

const prefix = "rush-reminder-v1/";
const routes: Record<Kind, { categorie: string; section: string }> = {
  bilan: { categorie: "bilan", section: "" },
  nuit: { categorie: "sante", section: "sommeil" },
  calendrier: { categorie: "calendrier", section: "" },
  factures: { categorie: "finances", section: "factures" },
  complements: { categorie: "sante", section: "complements" },
};
const isKind = (value: unknown): value is Kind => typeof value === "string" && Object.prototype.hasOwnProperty.call(routes, value);
let queue: Promise<void> = Promise.resolve();
function permissionGranted(snapshot: Notifications.NotificationPermissionsStatus) {
  return snapshot.granted || snapshot.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

async function reconcile(owner: string | null, enabled: Switches | null, current: () => boolean) {
  if (!current()) return;
  if (owner === null) {
    const { data, error } = await supabase.auth.getSession();
    if (error || data.session || !current()) return;
  }
  const permission = await Notifications.getPermissionsAsync();
  const plan = owner && enabled && permissionGranted(permission) ? await reminderPlan(owner, enabled, Date.now()) : null;
  const pending = await Notifications.getAllScheduledNotificationsAsync();
  if (!current()) return;
  const desired = new Map<string, { time: number; title: string; body: string; kind: Kind }>();
  const retained = new Set<string>();
  const existing = pending.filter(entry => entry.identifier.startsWith(prefix));
  const kinds = Object.keys(routes) as Kind[];
  if (owner && plan) {
    for (const kind of kinds) {
      for (const item of plan[kind] ?? []) desired.set(`${prefix}${owner}/${kind}/${item.id}/${item.time}`, { ...item, kind });
    }
  }
  const protectedIds = new Set(existing.filter(entry => {
    if (!owner || !plan) return false;
    const data = entry.content.data;
    return data?.owner === owner && isKind(data.kind) && plan[data.kind] === undefined;
  }).map(entry => entry.identifier));
  const capacity = Math.max(0, 48 - (pending.length - existing.length) - protectedIds.size);
  const sorted = [...desired.entries()].sort((a, b) => a[1].time - b[1].time).slice(0, capacity);
  const keep = new Set(sorted.map(([id]) => id));
  for (const entry of existing) {
    if (!current()) return;
    if (protectedIds.has(entry.identifier)) continue;
    if (keep.has(entry.identifier)) retained.add(entry.identifier);
    else await Notifications.cancelScheduledNotificationAsync(entry.identifier);
  }
  for (const [id, item] of sorted) {
    if (!current()) return;
    if (retained.has(id) || item.time <= Date.now()) continue;
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title: item.title, body: item.body, sound: "default", data: { owner, kind: item.kind } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(item.time) },
    });
  }
}

export function RushReminderBridge({ owner, ready, enabled }: { owner: string | null; ready: boolean; enabled: Switches }) {
  const router = useRouter();
  const { bilan, nuit, calendrier, factures, complements } = enabled;

  useEffect(() => {
    if (Platform.OS !== "ios" || (owner && !ready)) return;
    let live = true;
    let generation = 0;
    let running = false;
    function refresh() {
      generation += 1;
      if (running) return;
      running = true;
      queue = queue.then(async () => {
        while (live) {
          const version = generation;
          try {
            await reconcile(owner, { bilan, nuit, calendrier, factures, complements }, () => live && generation === version);
          } catch { /* A later sync can retry scheduling. */ }
          if (version === generation) break;
        }
        running = false;
      });
    }
    refresh();
    const timer = setInterval(() => { if (AppState.currentState === "active") refresh(); }, 120_000);
    const app = AppState.addEventListener("change", state => { if (state === "active") refresh(); });
    const changes = subscribeReminders(user => { if (user === owner) refresh(); });
    const checkins = subscribeCheckinChanges(change => { if (change.owner === owner) refresh(); });
    return () => { live = false; clearInterval(timer); app.remove(); changes(); checkins(); };
  }, [owner, ready, bilan, nuit, calendrier, factures, complements]);

  useEffect(() => {
    if (Platform.OS !== "ios" || !owner || !ready) return;
    const available = { bilan, nuit, calendrier, factures, complements };
    function open(response: Notifications.NotificationResponse) {
      const { identifier, content: { data } } = response.notification.request;
      if (!identifier.startsWith(prefix) || !data || data.owner !== owner || !isKind(data.kind)) return;
      Notifications.clearLastNotificationResponse();
      if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER && available[data.kind]) {
        router.navigate({ pathname: "/module", params: routes[data.kind] } as Href);
      }
    }
    const listener = Notifications.addNotificationResponseReceivedListener(open);
    const last = Notifications.getLastNotificationResponse();
    if (last) open(last);
    return () => listener.remove();
  }, [owner, ready, bilan, nuit, calendrier, factures, complements, router]);

  return null;
}

export function RushReminderSettings({ owner }: { owner: string }) {
  const [permissions, setPermissions] = useState<Notifications.NotificationPermissionsStatus | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let live = true;
    function refresh() {
      void Notifications.getPermissionsAsync().then(value => { if (live) setPermissions(value); })
        .catch(() => { if (live) setError(true); });
    }
    refresh();
    const app = AppState.addEventListener("change", state => { if (state === "active") refresh(); });
    return () => { live = false; app.remove(); };
  }, []);

  if (Platform.OS !== "ios") return null;
  const granted = permissions ? permissionGranted(permissions) : false;
  async function configure() {
    setBusy(true);
    setError(false);
    try {
      if (granted || permissions?.canAskAgain === false) {
        await Linking.openSettings();
      } else {
        const value = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } });
        setPermissions(value);
        remindersChanged(owner);
      }
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <View style={s.card}>
    <Text style={s.title}>Notifications</Text>
    <Text style={s.body}>Bilans, calendrier, factures et compléments. Les rappels se mettent à jour quand tu ouvres Rush.</Text>
    {error && <Text accessibilityRole="alert" style={s.body}>Impossible de vérifier l’autorisation. Réessaie.</Text>}
    <Pressable accessibilityRole="button" onPress={() => void configure()} disabled={busy} style={s.button}>
      <Text style={s.label}>{granted || permissions?.canAskAgain === false ? "Réglages iPhone" : "Autoriser les notifications"}</Text>
    </Pressable>
  </View>;
}
const s = StyleSheet.create({
  card: { backgroundColor: "#14141E", borderRadius: 14, padding: 13, gap: 7 },
  title: { color: "#F8F7FC", fontSize: 17, fontWeight: "800" },
  body: { color: "#ABA8BD", fontSize: 13, lineHeight: 19 },
  button: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  label: { color: "#C6ABFF", fontSize: 14, fontWeight: "700" },
});
