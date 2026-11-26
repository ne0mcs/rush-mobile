import { useRef, useState, type ComponentRef } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { DateCalendarField } from "./date-calendar-field";

export type RunningActivity = {
  id: number;
  date: string;
  title?: string;
  type?: string;
  distance?: number;
  durationSeconds?: number;
  programId?: number | null;
  plannedSessionId: number | null;
};
const types = ["Endurance", "Qualité", "Tempo", "Récupération", "Sortie longue", "Course"];
export function durationLabel(seconds: number | undefined) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.round(seconds);
  return String(Math.floor(total / 60)) + ":" + String(total % 60).padStart(2, "0");
}
type Values = { title: string; date: string; type: string; distance: number; durationSeconds: number };
type Draft = { id: number; original?: RunningActivity; title: string; date: string; type: string; distance: string; duration: number };

const DAY_MS = 86_400_000;
const weekdays = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const numberFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const shortDate = (iso: string) => {
  const [year, month, day] = iso.split("-");
  return day && month && year ? day + "/" + month : iso;
};
const pad = (value: number) => String(value).padStart(2, "0");

function weekSummary(running: RunningActivity[], today: string) {
  const date = new Date(today + "T00:00:00Z");
  const monday = date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS;
  const days = weekdays.map((label, index) => {
    const iso = new Date(monday + index * DAY_MS).toISOString().slice(0, 10);
    const entries = running.filter((item) => item.date === iso && item.date <= today);
    return {
      label, iso, count: entries.length,
      distance: entries.reduce((sum, item) => sum + (item.distance ?? 0), 0),
      seconds: entries.reduce((sum, item) => sum + (item.durationSeconds ?? 0), 0),
    };
  });
  const count = days.reduce((sum, day) => sum + day.count, 0);
  const distance = days.reduce((sum, day) => sum + day.distance, 0);
  const seconds = days.reduce((sum, day) => sum + day.seconds, 0);
  return { days, count, distance, seconds };
}

const WHEEL_ROW = 44;

function TimeWheel({ label, unit, value, max, disabled, onChange }: {
  label: string;
  unit: string;
  value: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offset = useRef({ x: 0, y: value * WHEEL_ROW });
  const current = useRef(value);

  function select(next: number, move = false) {
    if (disabled) return;
    const index = Math.max(0, Math.min(max, next));
    if (move) scroll.current?.scrollTo({ y: index * WHEEL_ROW, animated: false });
    if (current.current === index) return;
    current.current = index;
    onChange(index);
  }

  return (
    <View
      style={styles.wheelColumn}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max, now: value }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      accessibilityState={{ disabled }}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === "increment") select(current.current + 1, true);
        if (nativeEvent.actionName === "decrement") select(current.current - 1, true);
      }}
    >
      <ScrollView
        ref={scroll}
        style={styles.wheelScroll}
        contentContainerStyle={styles.wheelContent}
        contentOffset={offset.current}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        showsVerticalScrollIndicator={false}
        snapToInterval={WHEEL_ROW}
        decelerationRate="fast"
        scrollEventThrottle={16}
        bounces={false}
        nestedScrollEnabled
        keyboardShouldPersistTaps="always"
        scrollEnabled={!disabled}
        onScroll={({ nativeEvent }) => select(Math.round(nativeEvent.contentOffset.y / WHEEL_ROW))}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {Array.from({ length: max + 1 }, (_, index) => (
          <Pressable
            key={index}
            accessible={false}
            disabled={disabled}
            style={styles.wheelRow}
            onPress={() => select(index, true)}
          >
            <Text style={[
              styles.wheelNumber,
              Math.abs(index - value) === 2 && styles.wheelDistant,
              index === value && styles.wheelActive,
            ]}>
              {pad(index)}
            </Text>
            {index === value && <Text style={styles.wheelUnit}>{unit}</Text>}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function TimePicker({ value, disabled, onChange }: {
  value: number; disabled: boolean; onChange: (index: number, value: number) => void;
}) {
  const hours = Math.floor(value / 3600);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>Durée</Text>
      <View style={styles.wheelFrame}>
        <View pointerEvents="none" style={styles.wheelHighlight} />
        <TimeWheel label="Heures" unit="h" value={hours} max={Math.max(24, hours)} disabled={disabled} onChange={(next) => onChange(0, next)} />
        <TimeWheel label="Minutes" unit="min" value={Math.floor(value / 60) % 60} max={59} disabled={disabled} onChange={(next) => onChange(1, next)} />
        <TimeWheel label="Secondes" unit="s" value={value % 60} max={59} disabled={disabled} onChange={(next) => onChange(2, next)} />
      </View>
    </View>
  );
}

export function RunningLog({ running, today, owner, onChange }: {
  running: RunningActivity[];
  today: string;
  owner: string | null;
  onChange: (running: RunningActivity[]) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  function open(activity?: RunningActivity) {
    setCalendarOpen(false);
    setError("");
    setDraft({
      id: activity?.id ?? Date.now(), original: activity,
      title: activity?.title ?? "", date: activity?.date ?? today, type: activity?.type ?? types[0],
      distance: String(activity?.distance ?? ""), duration: activity?.durationSeconds ?? 0,
    });
  }

  async function read() {
    if (!owner) throw new Error("Reconnecte-toi.");
    const { data, error: loadError } = await supabase.from("user_sport_data")
      .select("running_data").eq("user_id", owner).single();
    if (loadError || !Array.isArray(data?.running_data?.activities)) {
      throw new Error("Historique indisponible.");
    }
    return data.running_data.activities as RunningActivity[];
  }

  async function write(action: "add" | "edit" | "delete", id: number, values: Partial<Values>, original?: RunningActivity) {
    if (!owner || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const before = await read();
      const latest = before.find((item) => item.id === id);
      const keys = ["title", "date", "type", "distance", "durationSeconds"] as const;
      if (original && (!latest || keys.some((key) => latest[key] !== original[key]))) {
        onChange(before);
        setDraft(null);
        setError("Cette sortie a changé depuis son ouverture. Vérifie la version actualisée.");
        return;
      }
      const { error: writeError } = await supabase.rpc("rush_modifier_course_v1", {
        p_action: action, p_id: id, p_values: values,
      });
      const after = await read();
      onChange(after);
      const saved = after.find((item) => item.id === id);
      const confirmed = action === "delete" ? !saved : !!saved &&
        keys.every((key) => values[key] === undefined || values[key] === saved[key]);
      if (confirmed) setDraft(null);
      else if (writeError) throw writeError;
      else throw new Error("Changement non retrouvé dans l’historique.");
    } catch {
      setError("Enregistrement non confirmé. Réessaie ou actualise l’historique avant une nouvelle saisie.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function submit() {
    if (!draft) return;
    const iso = draft.date.trim();
    const date = new Date(iso + "T00:00:00Z");
    const km = draft.distance.trim().replace(",", ".");
    const duration = draft.duration;
    if (!draft.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== iso || !/^\d+(?:\.\d+)?$/.test(km) ||
        !Number.isFinite(Number(km)) || Number(km) <= 0 || !Number.isSafeInteger(duration) || duration <= 0) {
      setError("Renseigne le nom, une date valide, la distance et une durée supérieure à zéro.");
      return;
    }
    const values: Values = { title: draft.title.trim(), date: iso, type: draft.type,
      distance: Number(km), durationSeconds: duration };
    if (!draft.original) {
      void write("add", draft.id, values);
      return;
    }
    const original = draft.original;
    const updates = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
      original[key as keyof Values] !== value,
    ));
    if (Object.keys(updates).length) void write("edit", draft.id, updates, original);
    else setDraft(null);
  }

  const week = weekSummary(running, today);
  const maxDistance = Math.max(1, ...week.days.map((day) => day.distance));
  const field = (label: string, key: "title" | "distance", placeholder: string) => draft && (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput style={styles.input} accessibilityLabel={label} value={draft[key]} editable={!busy}
        placeholder={placeholder} placeholderTextColor="#7C798D"
        keyboardType={key === "distance" ? "decimal-pad" : "default"}
        maxLength={key === "title" ? 160 : 16} onChangeText={(value) => setDraft({ ...draft, [key]: value })} />
    </View>
  );

  return (
    <View style={styles.log}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>Running</Text>
        <Pressable accessibilityRole="button" disabled={busy || !owner} style={styles.primary} onPress={() => open()}>
          <Text style={styles.primaryText}>+ Sortie</Text>
        </Pressable>
      </View>
      <View style={styles.hero}>
        <View style={styles.heading}>
          <Text style={styles.section}>Cette semaine</Text>
          <Text style={styles.muted}>{shortDate(week.days[0].iso)} – {shortDate(week.days[6].iso)}</Text>
        </View>
        <View style={styles.distance}>
          <Text style={styles.big}>{numberFormat.format(week.distance)}</Text>
          <Text style={styles.unit}>km</Text>
        </View>
        <View style={styles.metrics}>
          <View style={styles.metric}><Text style={styles.text}>{week.count}</Text><Text style={styles.muted}>Sorties</Text></View>
          <View style={styles.metric}><Text style={styles.text}>{durationLabel(week.seconds)}</Text><Text style={styles.muted}>Temps total</Text></View>
          <View style={styles.metric}><Text style={styles.text}>{week.distance && week.seconds ? durationLabel(week.seconds / week.distance) : "—"}</Text><Text style={styles.muted}>Allure / km</Text></View>
        </View>
        <View style={styles.chart}>
          {week.days.map((day) => (
            <View key={day.iso} accessible accessibilityLabel={day.label + " : " + numberFormat.format(day.distance) + " kilomètres"} style={styles.chartDay}>
              <View style={styles.chartTrack}>
                <View style={[styles.bar, { height: day.distance > 0 ? Math.max(5, day.distance / maxDistance * 44) : 2 },
                  !day.distance && styles.zero, day.iso === today && day.distance > 0 && styles.todayBar]} />
              </View>
              <Text style={[styles.muted, day.iso === today && styles.accent]}>{day.label}</Text>
            </View>
          ))}
        </View>
      </View>
      <Pressable accessibilityRole="button" disabled accessibilityState={{ disabled: true }} style={styles.strava}>
        <View style={styles.stravaIcon}><Text style={styles.stravaMark}>Λ</Text></View>
        <View style={styles.grow}>
          <Text style={styles.text}>Connecter Strava</Text>
          <Text style={styles.stravaStatus}>Bientôt dispo</Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>

      <Text accessibilityRole="header" style={styles.section}>Historique des sorties</Text>
      {!draft && !!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {[...running].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).map((item) => {
        const pace = item.distance && item.distance > 0 && item.durationSeconds
          ? durationLabel(item.durationSeconds / item.distance) : "";
        return (
          <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={"Modifier " + (item.title || "la sortie")}
            disabled={busy || !owner} style={styles.card} onPress={() => open(item)}>
            <View style={styles.heading}>
              <Text numberOfLines={2} style={[styles.text, styles.grow]}>{item.title || "Course"}</Text>
              <Text style={styles.accent}>›</Text>
            </View>
            <Text style={styles.muted}>{shortDate(item.date)}{item.type ? " · " + item.type : ""}</Text>
            <Text style={styles.runMetrics}>{[
              typeof item.distance === "number" ? numberFormat.format(item.distance) + " km" : "",
              durationLabel(item.durationSeconds), pace ? pace + " /km" : "",
            ].filter(Boolean).join("   ·   ")}</Text>
          </Pressable>
        );
      })}
      {!running.length && <View style={styles.card}><Text style={styles.muted}>Aucune sortie enregistrée.</Text></View>}

      {!!draft && (
        <Modal visible animationType="slide" onRequestClose={() => { if (!busy) setDraft(null); }}>
          <SafeAreaView style={styles.modal}>
            <View style={styles.modalHeader}>
              <Pressable accessibilityRole="button" disabled={busy} style={styles.action} onPress={() => { setDraft(null); setError(""); }}>
                <Text style={styles.accent}>Annuler</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={busy} style={styles.primary} onPress={submit}>
                <Text style={styles.primaryText}>{busy ? "Enregistrement…" : "Enregistrer"}</Text>
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
              <Text accessibilityRole="header" style={styles.title}>{draft.original ? "Modifier la sortie" : "Nouvelle sortie"}</Text>
              {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
              {field("Nom de la sortie", "title", "Ex. Footing du dimanche")}
              <DateCalendarField label="Date de la sortie" value={draft.date} today={today}
                open={calendarOpen} disabled={busy}
                onToggle={() => setCalendarOpen((current) => !current)}
                onChange={(date) => {
                  setDraft((current) => current ? { ...current, date } : current);
                  setCalendarOpen(false);
                }} />
              {field("Distance · km", "distance", "Ex. 5,2")}
              <TimePicker value={draft.duration} disabled={busy} onChange={(index, value) => {
                setDraft((current) => {
                  if (!current) return current;
                  const parts = [Math.floor(current.duration / 3600), Math.floor(current.duration / 60) % 60, current.duration % 60];
                  parts[index] = value;
                  return { ...current, duration: parts[0] * 3600 + parts[1] * 60 + parts[2] };
                });
              }} />
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Type de sortie</Text>
                <View style={styles.row}>{types.map((type) => (
                  <Pressable key={type} accessibilityRole="button" accessibilityState={{ selected: draft.type === type }}
                    disabled={busy} style={[styles.chip, draft.type === type && styles.selected]}
                    onPress={() => setDraft({ ...draft, type })}><Text style={styles.text}>{type}</Text></Pressable>
                ))}</View>
              </View>
              {draft.original && (
                <Pressable accessibilityRole="button" disabled={busy} style={styles.action}
                  onPress={() => Alert.alert("Supprimer la sortie ?", draft.title, [
                    { text: "Annuler", style: "cancel" },
                    { text: "Supprimer", style: "destructive", onPress: () => void write("delete", draft.id, {}, draft.original) },
                  ])}>
                  <Text style={styles.error}>Supprimer cette sortie</Text>
                </Pressable>
              )}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  log: { gap: 14 },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  grow: { flex: 1 },
  title: { color: "#F8F7FC", fontSize: 32, fontWeight: "800", letterSpacing: -0.8 },
  section: { color: "#F8F7FC", fontSize: 18, fontWeight: "800" },
  hero: { backgroundColor: "#171325", borderColor: "#3B3056", borderWidth: 1, borderRadius: 20, padding: 16, gap: 12 },
  distance: { flexDirection: "row", alignItems: "baseline", gap: 7 },
  big: { color: "#F8F7FC", fontSize: 52, fontWeight: "800", letterSpacing: -2, fontVariant: ["tabular-nums"] },
  unit: { color: "#BBA7FF", fontSize: 20, fontWeight: "700" },
  metrics: { flexDirection: "row", borderTopWidth: 1, borderTopColor: "#3B3056", paddingTop: 12, gap: 10 },
  metric: { flex: 1, gap: 4 },
  chart: { flexDirection: "row", gap: 4, paddingTop: 3 },
  chartDay: { flex: 1, alignItems: "center", gap: 5 },
  chartTrack: { height: 44, justifyContent: "flex-end", alignItems: "center", width: "100%" },
  bar: { backgroundColor: "#8665D6", width: "58%", borderRadius: 5 },
  zero: { backgroundColor: "#3B3056" },
  todayBar: { backgroundColor: "#C6ABFF" },
  card: { backgroundColor: "#14141E", borderColor: "#292936", borderWidth: 1, borderRadius: 15, padding: 14, gap: 7 },
  text: { color: "#F8F7FC", fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },
  muted: { color: "#B6B4C5", fontSize: 12 },
  accent: { color: "#C6ABFF", fontWeight: "700" },
  runMetrics: { color: "#C6ABFF", fontSize: 14, fontWeight: "600", marginTop: 2 },
  primary: { minHeight: 44, justifyContent: "center", paddingHorizontal: 15, borderRadius: 12, backgroundColor: "#BFA5FF" },
  primaryText: { color: "#170E28", fontWeight: "800" },
  strava: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 15, borderWidth: 1, borderColor: "#3D2E2A", backgroundColor: "#1C1516" },
  stravaIcon: { width: 40, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#3A231F" },
  stravaMark: { fontSize: 26, fontWeight: "900", color: "#FF8A56" },
  stravaStatus: { color: "#FFAA87", fontSize: 12, marginTop: 3 },
  modal: { flex: 1, backgroundColor: "#09090F" },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomColor: "#292936", borderBottomWidth: 1, padding: 14, gap: 10 },
  form: { padding: 18, paddingBottom: 32, gap: 17 },
  action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  input: { backgroundColor: "#14141E", color: "#F8F7FC", borderColor: "#292936", borderWidth: 1, padding: 12, minHeight: 47, borderRadius: 11, fontSize: 16 },
  field: { gap: 7 },
  fieldLabel: { color: "#E3DEEF", fontSize: 14, fontWeight: "700" },
  wheelFrame: { flexDirection: "row", position: "relative", overflow: "hidden", borderRadius: 14, backgroundColor: "#14141E", paddingHorizontal: 4 },
  wheelHighlight: { position: "absolute", top: WHEEL_ROW * 2, height: WHEEL_ROW, left: 4, right: 4, borderRadius: 9, backgroundColor: "#302642" },
  wheelColumn: { flex: 1 },
  wheelScroll: { height: WHEEL_ROW * 5 },
  wheelContent: { paddingVertical: WHEEL_ROW * 2 },
  wheelRow: { height: WHEEL_ROW, justifyContent: "center", alignItems: "baseline", flexDirection: "row", gap: 5, paddingTop: 8 },
  wheelNumber: { color: "#9390A6", fontSize: 21, fontWeight: "500", fontVariant: ["tabular-nums"] },
  wheelDistant: { color: "#69667D" },
  wheelActive: { color: "#F8F7FC", fontSize: 23, fontWeight: "800" },
  wheelUnit: { color: "#C6ABFF", fontSize: 11, fontWeight: "700", position: "absolute", left: "66%", top: 16 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 11, borderWidth: 1, borderColor: "#343442", backgroundColor: "#14141E" },
  selected: { backgroundColor: "#342350", borderColor: "#BFA5FF" },
  error: { color: "#FF8E9A", fontSize: 14 },
});
