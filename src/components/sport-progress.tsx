import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { WorkoutRecord } from "../app/sport";

type Metric = "Charge" | "Volume" | "Répétitions";
type RecordedSet = WorkoutRecord["exercises"][number]["sets"][number];
type Visit = { id: string; date: string; session: string; sets: RecordedSet[] };
type ExerciseProgress = { id: string; name: string; visits: Visit[] };

const METRICS: Metric[] = ["Charge", "Volume", "Répétitions"];
const UNITS: Record<Metric, string> = { Charge: "kg", Volume: "kg", Répétitions: "reps" };
const COLORS = {
  card: "#14141E", border: "#292936", text: "#F8F7FC", muted: "#A7A4B7",
  accent: "#BFA5FF", tint: "#211933", green: "#62E6A7",
};
const format = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 2 });

function dateLabel(value: string, short = false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date inconnue";
  return date.toLocaleDateString("fr-CH", { day: "numeric", month: short ? "numeric" : "short", ...(short ? {} : { year: "numeric" }) });
}

function amount(value: string, load = false) {
  if (value == null) return null;
  const match = (load ? /^(?:\+\s*)?(\d+(?:[.,]\d+)?)\s*(?:kg)?$/i : /^(\d+)$/).exec(String(value).trim());
  if (!match) return null;
  const number = Number(match[1].replace(",", "."));
  return Number.isFinite(number) ? number : null;
}

function valueFor(visit: Visit, metric: Metric) {
  const values = visit.sets.flatMap((set) => {
    const reps = amount(set.reps);
    const load = amount(set.load, true);
    if (reps === null || reps <= 0) return [];
    if (metric === "Répétitions") return [reps];
    if (load === null) return [];
    return [metric === "Charge" ? load : load * reps];
  });
  if (values.length === 0) return null;
  return metric === "Charge" ? Math.max(...values) : values.reduce((sum, value) => sum + value, 0);
}

function groupHistory(history: WorkoutRecord[]) {
  const exercises = new Map<string, ExerciseProgress>();
  for (const workout of history) {
    const date = workout.completedAt;
    if (!date) continue;
    const visits = new Map<string, Visit>();
    for (const exercise of workout.exercises) {
      const sets = exercise.sets.filter((set) => set.completed);
      if (sets.length === 0) continue;
      const id = exercise.name.trim().toLocaleLowerCase("fr-CH");
      if (!id) continue;
      const previous = visits.get(id);
      if (previous) {
        previous.sets.push(...sets);
        continue;
      }
      const entry = exercises.get(id) ?? { id, name: exercise.name, visits: [] };
      const visit = { id: String(workout.id), date, session: workout.sessionName, sets };
      visits.set(id, visit);
      entry.visits.push(visit);
      exercises.set(entry.id, entry);
    }
  }
  return Array.from(exercises.values()).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

function Chart({ exercise, metric }: { exercise: ExerciseProgress; metric: Metric }) {
  const [width, setWidth] = useState(0);
  const measured = exercise.visits.flatMap((visit) => {
    const value = valueFor(visit, metric);
    return value === null ? [] : [{ date: visit.date, value }];
  });
  const points = measured.slice(0, 8).reverse();
  if (points.length === 0) {
    return <Text style={styles.muted}>{metric === "Répétitions" ? "Aucune répétition chiffrée dans ces séries." : "Aucune charge en kg renseignée. Tu peux suivre les répétitions."}</Text>;
  }
  const unit = UNITS[metric];
  const latest = points[points.length - 1];
  const best = Math.max(...measured.map((point) => point.value));
  const low = Math.min(...points.map((point) => point.value));
  const high = Math.max(...points.map((point) => point.value));
  const center = 62;
  const coordinates = points.map((point, index) => ({
    x: points.length === 1 ? width / 2 : 7 + index * (width - 14) / (points.length - 1),
    y: high === low ? center : 9 + (high - point.value) * 105 / (high - low),
  }));

  return (
    <>
      <View style={styles.metrics}>
        <View style={styles.stat}><Text style={styles.muted}>Dernière valeur</Text><Text style={styles.value}>{format.format(latest.value)} {unit}</Text></View>
        <View style={styles.stat}><Text style={styles.muted}>Record</Text><Text style={[styles.value, styles.record]}>{format.format(best)} {unit}</Text></View>
      </View>
      <View style={styles.chartRow}>
        <View
          accessible
          accessibilityLabel={points.map((point) => `${dateLabel(point.date)}, ${format.format(point.value)} ${unit}`).join(" · ")}
          style={styles.chart}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {[9, center, 114].map((top) => <View key={top} style={[styles.guide, { top }]} />)}
          {width > 14 && coordinates.slice(1).map((point, index) => {
            const start = coordinates[index];
            const dx = point.x - start.x;
            const dy = point.y - start.y;
            const length = Math.hypot(dx, dy);
            return <View key={index} style={[styles.line, {
              width: length, left: (point.x + start.x - length) / 2, top: (point.y + start.y) / 2 - 1,
              transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
            }]} />;
          })}
          {width > 14 && coordinates.map((point, index) => <View key={index} style={[styles.dot, { left: point.x - 4, top: point.y - 4 }]} />)}
        </View>
        <View accessible={false} style={[styles.scale, high === low && styles.scaleCentered]}>
          {high === low ? <Text style={styles.muted}>{format.format(high)}</Text> : (
            <>
              <Text style={styles.muted}>{format.format(high)}</Text>
              <Text style={styles.muted}>{format.format(low)}</Text>
            </>
          )}
        </View>
      </View>
      <View style={styles.axis}>
        <Text style={styles.muted}>{dateLabel(points[0].date, true)}</Text>
        {points.length > 1 && <Text style={styles.muted}>{dateLabel(latest.date, true)}</Text>}
      </View>
      <Text style={styles.muted}>
        {metric === "Charge" ? "Charge la plus élevée par séance" : metric === "Volume" ? "Somme des charges × répétitions par séance" : "Total de répétitions par séance"}
        {" · "}{points.length} relevé{points.length === 1 ? "" : "s"}
      </Text>
    </>
  );
}

export function SportProgress({ history, selectedExercise, onSelect }: {
  history: WorkoutRecord[];
  selectedExercise: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [metric, setMetric] = useState<Metric>("Charge");
  const exercises = useMemo(() => groupHistory(history), [history]);
  const exercise = exercises.find((item) => item.id === selectedExercise);
  const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const matches = exercises.filter((item) => normalize(item.name).includes(normalize(query.trim())));

  if (exercise) return (
    <>
      <View style={styles.hero}>
        <Text style={styles.kicker}>PROGRESSION</Text>
        <Text accessibilityRole="header" style={styles.title}>{exercise.name}</Text>
        <Text style={styles.muted}>{exercise.visits.length} séance{exercise.visits.length === 1 ? "" : "s"} enregistrée{exercise.visits.length === 1 ? "" : "s"}</Text>
        <Pressable accessibilityRole="button" style={styles.change} onPress={() => onSelect(null)}>
          <Text style={styles.kicker}>Changer d’exercice</Text>
        </Pressable>
      </View>
      <View style={styles.card}>
        <View style={styles.picker}>
          {METRICS.map((item) => (
            <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: item === metric }}
              style={[styles.option, item === metric && styles.active]} onPress={() => setMetric(item)}>
              <Text style={[styles.optionText, item === metric && styles.activeText]}>{item}</Text>
            </Pressable>
          ))}
        </View>
        <Chart exercise={exercise} metric={metric} />
      </View>
      <Text accessibilityRole="header" style={styles.heading}>Séries enregistrées</Text>
      {exercise.visits.map((visit) => (
        <View key={visit.id} style={styles.card}>
          <Text style={styles.rowTitle}>{visit.session}</Text>
          <Text style={styles.muted}>{dateLabel(visit.date)}</Text>
          {visit.sets.map((set, index) => (
            <View key={`${set.id}-${index}`} style={styles.set}>
              <Text style={styles.muted}>Série {index + 1}</Text>
              <Text style={styles.setText}>{set.reps ? `${set.reps} reps` : "—"}{set.load ? ` · ${set.load}` : ""}{set.reachedFailure ? " · Échec" : ""}</Text>
            </View>
          ))}
        </View>
      ))}
    </>
  );

  return (
    <>
      <View style={styles.hero}>
        <Text accessibilityRole="header" style={styles.title}>Progression</Text>
        <Text style={styles.muted}>Retrouve tes charges, ton volume et tes répétitions par exercice.</Text>
      </View>
      {exercises.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.rowTitle}>Tes premiers relevés</Text>
          <Text style={styles.muted}>Valide une série et termine ta séance pour voir ton exercice ici.</Text>
        </View>
      ) : (
        <>
          <TextInput accessibilityLabel="Rechercher un exercice" value={query} onChangeText={setQuery}
            placeholder="Rechercher un exercice" placeholderTextColor={COLORS.muted}
            autoCorrect={false} returnKeyType="search" style={styles.search} />
          <View style={styles.rows}>
            {matches.map((item) => (
              <Pressable key={item.id} accessibilityRole="button" onPress={() => { setMetric("Charge"); onSelect(item.id); }}
                style={({ pressed }) => [styles.row, pressed && styles.active]}>
                <View style={styles.rowInfo}>
                  <Text style={styles.rowTitle}>{item.name}</Text>
                  <Text style={styles.muted}>{item.visits.length} séance{item.visits.length === 1 ? "" : "s"} · {dateLabel(item.visits[0].date)}</Text>
                </View>
                <Text accessible={false} style={styles.chevron}>›</Text>
              </Pressable>
            ))}
            {matches.length === 0 && <Text style={styles.noResults}>Aucun exercice trouvé.</Text>}
          </View>
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: COLORS.tint, borderWidth: 1, borderColor: "#392952", borderRadius: 24, padding: 19, gap: 8, marginBottom: 14 },
  kicker: { color: COLORS.accent, fontWeight: "800", fontSize: 13 },
  title: { color: COLORS.text, fontSize: 31, fontWeight: "800", letterSpacing: -0.75 },
  muted: { color: COLORS.muted, fontSize: 13, lineHeight: 19 },
  change: { alignSelf: "flex-start", justifyContent: "center", minHeight: 44 },
  card: { backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, padding: 14, gap: 9, marginBottom: 12 },
  picker: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  option: { flexGrow: 1, alignItems: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 8, borderRadius: 10 },
  optionText: { color: COLORS.muted, fontSize: 13, fontWeight: "700" },
  active: { backgroundColor: COLORS.tint },
  activeText: { color: COLORS.accent },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  stat: { flexGrow: 1, flexBasis: 110, padding: 10, borderRadius: 12, backgroundColor: "#1B1B27", gap: 4 },
  value: { color: COLORS.text, fontWeight: "800", fontSize: 20 },
  record: { color: COLORS.green },
  chartRow: { flexDirection: "row", gap: 8, marginTop: 6 },
  chart: { flex: 1, height: 124, position: "relative" },
  scale: { justifyContent: "space-between" },
  scaleCentered: { justifyContent: "center" },
  guide: { position: "absolute", left: 0, right: 0, height: 1, backgroundColor: COLORS.border },
  line: { position: "absolute", height: 2, backgroundColor: COLORS.accent },
  dot: { position: "absolute", width: 8, height: 8, backgroundColor: COLORS.accent, borderRadius: 4 },
  axis: { flexDirection: "row", justifyContent: "space-between" },
  heading: { color: COLORS.text, fontSize: 19, fontWeight: "800", marginTop: 6, marginBottom: 10 },
  set: { flexDirection: "row", justifyContent: "space-between", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: COLORS.border, paddingTop: 8 },
  setText: { color: COLORS.text, flexShrink: 1, textAlign: "right", fontSize: 13 },
  search: { color: COLORS.text, backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, paddingHorizontal: 14, minHeight: 48, marginBottom: 12 },
  rows: { backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, overflow: "hidden" },
  row: { minHeight: 64, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "space-between", padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: COLORS.border },
  rowInfo: { flex: 1, gap: 3 },
  rowTitle: { color: COLORS.text, fontWeight: "800", fontSize: 15 },
  chevron: { color: COLORS.accent, fontSize: 25 },
  noResults: { color: COLORS.muted, padding: 14 },
});
