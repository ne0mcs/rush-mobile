import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { canEdit, defaultZone, localDate, subscribeCheckinChanges } from "./checkin-window";
import { useRushNavigation } from "./rush-navigation";
import { calendarDay, loadToday, nextTasks, type Snapshot, type Visibility } from "./today-data";

const C = { bg: "#09090F", card: "#14141E", edge: "#2D293B", muted: "#ABA8BD", text: "#F8F7FC", purple: "#CBB4FF",
  green: "#91EAB2", amber: "#FFD089", rose: "#FFA4AE", blue: "#A3C3FF" };
const longDate = new Intl.DateTimeFormat("fr-CH", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("fr-CH", { day: "numeric", month: "short", timeZone: "UTC" });
const integer = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 0 });

function formatDuration(minutes: number) {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

export function RushToday({ owner, name, signOut, signingOut, authError }: {
  owner: string; name?: string; signOut: () => void; signingOut: boolean; authError: string;
}) {
  const router = useRouter();
  const navigation = useRushNavigation();
  const { enabled, ready } = navigation;
  const [now, setNow] = useState(() => new Date());
  const [request, setRequest] = useState(0);
  const [snapshot, setSnapshot] = useState<{ key: string; request: number; data: Snapshot } | null>(null);
  const [pullRequest, setPullRequest] = useState<number | null>(null);
  const date = calendarDay(now);
  const agenda = true;
  const sport = enabled("sport_enabled") && enabled("sport_program_enabled");
  const running = enabled("sport_enabled") && enabled("sport_running_enabled");
  const health = enabled("health_enabled");
  const checkin = health && enabled("daily_checkin_enabled");
  const sleep = health && enabled("health_sleep_enabled");
  const nutrition = health && enabled("health_nutrition_enabled");
  const supplements = health && enabled("health_supplements_enabled");
  const projects = enabled("projects_enabled");
  const goals = enabled("goals_enabled");
  const bills = enabled("finances_enabled") && enabled("finance_bills_enabled");
  const checkDate = localDate(now, snapshot?.data.checkin?.zone ?? defaultZone).date;
  const key = JSON.stringify([owner, date, agenda, sport, checkin, sleep, nutrition, supplements, projects, goals, bills]);
  const data = snapshot?.key === key ? snapshot.data : null;

  const refresh = useCallback(() => {
    setNow(new Date());
    setRequest(value => value + 1);
  }, []);

  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    const app = AppState.addEventListener("change", status => { if (status === "active") refresh(); });
    const checkins = subscribeCheckinChanges(change => { if (change.owner === owner) refresh(); });
    return () => { clearInterval(timer); app.remove(); checkins(); };
  }, [owner, refresh]);

  // The focus/app-state refreshes carry the time. A date boundary also refreshes the snapshot.
  useEffect(() => {
    if (!ready) return;
    let current = true;
    const visibility: Visibility = { agenda, sport, checkin, sleep, nutrition, supplements, projects, goals, bills };
    void loadToday(owner, new Date(), visibility).then(result => {
      if (current) setSnapshot({ key, request, data: result });
    }).catch(() => {
      if (current) setSnapshot({ key, request, data: { failed: true } });
    });
    return () => { current = false; };
  }, [owner, ready, key, request, checkDate, agenda, sport, checkin, sleep, nutrition, supplements, projects, goals, bills]);

  const loading = ready && snapshot?.key !== key;
  const pending = ready && (loading || snapshot?.request !== request);
  const tasks = data ? nextTasks(data) : [];
  const status = data?.checkin;
  const checkinClock = status ? localDate(now, status.zone) : null;
  const checkinCurrent = status && checkinClock?.date === status.date;
  const checkinOpen = !!(checkinCurrent && checkinClock && !status.done && canEdit(checkinClock.minutes, status.cutoff));
  const dateLabel = longDate.format(new Date(date + "T12:00:00Z"));

  function module(categorie: string, section = "") {
    router.navigate({ pathname: "/module", params: { categorie, section } } as Href);
  }
  function workout(section = "programme") {
    router.navigate({ pathname: "/sport", params: { section } } as Href);
  }
  function pull() {
    setPullRequest(request + 1);
    refresh();
  }

  return <SafeAreaView edges={["top", "left", "right"]} style={s.screen}>
    <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={pullRequest === request && pending} onRefresh={pull} tintColor={C.purple} progressBackgroundColor={C.card} />}>
      <View style={s.hero}>
        <View style={s.line}>
          <View style={s.brand}><Text style={s.brandLabel}>Rush</Text></View>
          <Pressable accessibilityRole="button" accessibilityLabel="Paramètres" style={s.settings} onPress={() => module("parametres")}>
            <Text style={s.settingsIcon}>⚙</Text>
          </Pressable>
        </View>
        <Text style={s.date}>{dateLabel}</Text>
        <Text accessibilityRole="header" style={s.heading}>Aujourd’hui</Text>
        {!!name && <Text style={s.greeting}>Bonjour {name}</Text>}
      </View>
      {(!ready || loading) && <View style={s.card}>
        {navigation.error && !ready
          ? <><Text style={s.muted}>{navigation.error}</Text><Link label="Réessayer" onPress={navigation.reload} /></>
          : <ActivityIndicator accessibilityLabel="Chargement de la journée" color={C.purple} />}
      </View>}
      {data?.failed && <View style={s.notice}>
        <Text style={s.muted}>Certaines infos sont indisponibles.</Text><Link label="Actualiser" onPress={refresh} />
      </View>}

      {checkinCurrent && checkin && <Pressable accessibilityRole="button" onPress={() => module("bilan")}
        style={({ pressed }) => [s.card, checkinOpen && s.ready, pressed && s.dim]}>
        <View style={s.line}>
          <View style={s.body}>
            <Text style={s.label}>Bilan quotidien</Text>
            <Text style={checkinOpen ? s.green : s.muted}>{status.done ? "Complété" : checkinOpen ? "À compléter" : `Disponible à ${status.cutoff}`}</Text>
          </View>
          <Text style={s.arrow}>›</Text>
        </View>
      </Pressable>}

      {data && <>
        <Section title="Au programme" action="Calendrier" onPress={() => module("calendrier")}>
          {data.sport?.slice(0, 3).map((session) => (
            <TodayRow key={session.key} badge="↗" color={C.green} title={session.label} detail={session.state}
              onPress={() => workout(session.running && running && !session.active ? "running" : "programme")} />
          ))}
          {data.agenda?.slice(0, 3).map(event => (
            <TodayRow key={event.id} badge="▦" color={C.blue} title={event.title}
              detail={[event.start_time?.slice(0, 5) ?? "Sans heure", event.location].filter(Boolean).join(" · ")}
              onPress={() => module("calendrier")} />
          ))}
          {(data.agenda?.length ?? 0) > 3 && <Link label="Voir le reste de la journée" onPress={() => module("calendrier")} />}
          {data.agenda && !data.agenda.length && (!sport || data.sport?.length === 0) &&
            <Text style={s.muted}>Rien de prévu aujourd’hui.</Text>}
          {!data.agenda?.length && !data.sport?.length && (data.agenda === undefined || (sport && data.sport === undefined)) &&
            <Text style={s.muted}>Programme partiellement disponible.</Text>}
        </Section>
        {(projects || goals) && (tasks.length > 0 || data.projects || data.goals) && <Section title="Prochaines actions">
          {tasks.map(task => <TodayRow key={task.module + task.id} badge={task.module === "projets" ? "◎" : "◇"} color={C.purple}
            title={task.text} detail={task.parent} onPress={() => module(task.module)} />)}
          {!tasks.length && <Text style={s.muted}>Aucune prochaine action définie.</Text>}
        </Section>}
        {(data.nutrition || data.supplements || data.sleep !== undefined) && <Section title="Mes repères">
          {data.sleep !== undefined && <TodayRow badge="☾" color={C.blue} title="Sommeil"
            detail={data.sleep ? [formatDuration(data.sleep.duration_minutes), data.sleep.quality == null ? null : `Qualité ${data.sleep.quality}/5`].filter(Boolean).join(" · ") : "À renseigner"}
            onPress={() => module("sante", "sommeil")} />}
          {data.nutrition && <TodayRow badge="♡" color={C.rose} title="Nutrition"
            detail={data.nutrition.meals ? `${integer.format(data.nutrition.calories)} kcal · ${integer.format(data.nutrition.protein)} g de protéines` : "Aucun repas enregistré"}
            onPress={() => module("sante", "nutrition")} />}
          {data.supplements && <TodayRow badge="＋" color={C.green} title="Compléments"
            detail={data.supplements.total ? `${data.supplements.taken}/${data.supplements.total} pris` : "Aucune prise prévue"}
            onPress={() => module("sante", "complements")} />}
        </Section>}
        {!!data.bills?.length && <Section title="Factures à échéance" action="Factures" onPress={() => module("finances", "factures")}>
          {data.bills.map(bill => <TodayRow key={bill.id} badge="₣" color={bill.next_due_date < date ? C.rose : C.amber}
            title={bill.name} detail={bill.next_due_date === date ? "Aujourd’hui" : shortDate.format(new Date(bill.next_due_date + "T12:00:00Z"))}
            onPress={() => module("finances", "factures")} />)}
        </Section>}
      </>}

      {!!authError && <Text accessibilityRole="alert" style={s.error}>{authError}</Text>}
      <Pressable accessibilityRole="button" onPress={signOut} disabled={signingOut} style={[s.signOut, signingOut && s.dim]}>
        <Text style={s.muted}>{signingOut ? "Déconnexion…" : "Se déconnecter"}</Text>
      </Pressable>
    </ScrollView>
  </SafeAreaView>;
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={s.link}>
    <Text style={s.linkText}>{label}</Text>
  </Pressable>;
}

function Section({ title, action, onPress, children }: { title: string; action?: string; onPress?: () => void; children: ReactNode }) {
  return <View style={s.card}>
    <View style={s.line}>
      <Text accessibilityRole="header" style={[s.section, s.body]}>{title}</Text>
      {action && onPress && <Link label={action} onPress={onPress} />}
    </View>
    <View style={s.rows}>{children}</View>
  </View>;
}

function TodayRow({ badge, color, title, detail, onPress }: { badge: string; color: string; title: string; detail: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({ pressed }) => [s.row, pressed && s.dim]}>
    <View style={[s.badge, { backgroundColor: color + "19" }]}><Text style={[s.badgeText, { color }]}>{badge}</Text></View>
    <View style={s.body}>
      <Text style={s.label}>{title}</Text>
      <Text style={s.muted}>{detail}</Text>
    </View>
    <Text style={s.arrow}>›</Text>
  </Pressable>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  content: { width: "100%", maxWidth: 620, alignSelf: "center", paddingHorizontal: 18, paddingVertical: 14, gap: 13 },
  hero: { backgroundColor: "#211A31", borderColor: "#483865", borderWidth: 1, borderRadius: 24, padding: 17, gap: 4 },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 9 },
  body: { flex: 1, minWidth: 0, gap: 3 },
  brand: { borderRadius: 10, borderWidth: 1, borderColor: "#514172", paddingHorizontal: 10, paddingVertical: 5 },
  brandLabel: { color: C.purple, fontSize: 14, fontWeight: "800" },
  date: { color: C.purple, fontSize: 13, fontWeight: "700", marginTop: 8, textTransform: "capitalize" },
  heading: { color: C.text, fontSize: 36, fontWeight: "800", letterSpacing: -1 },
  greeting: { color: C.muted, fontSize: 15 },
  settings: { width: 44, height: 44, borderRadius: 13, justifyContent: "center", alignItems: "center", backgroundColor: "#322647" },
  settingsIcon: { color: C.purple, fontSize: 20 },
  card: { backgroundColor: C.card, borderColor: C.edge, borderWidth: 1, borderRadius: 18, padding: 13, gap: 7 },
  notice: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 7 },
  ready: { borderColor: "#376B55", backgroundColor: "#152720" },
  section: { color: C.text, fontWeight: "800", fontSize: 19 },
  label: { color: C.text, fontSize: 15, fontWeight: "700" },
  muted: { color: C.muted, fontSize: 13, lineHeight: 18 },
  green: { color: C.green, fontSize: 13, fontWeight: "700" },
  arrow: { color: C.purple, fontSize: 22 },
  link: { minHeight: 44, paddingHorizontal: 3, justifyContent: "center" },
  linkText: { color: C.purple, fontSize: 13, fontWeight: "700" },
  rows: { gap: 5 },
  row: { flexDirection: "row", alignItems: "center", minHeight: 57, padding: 8, borderRadius: 12, backgroundColor: "#101019", gap: 8 },
  badge: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 19, fontWeight: "700" },
  error: { color: C.rose, fontSize: 14 },
  signOut: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.65 },
});
