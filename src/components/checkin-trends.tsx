import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { DateCalendarField } from "./date-calendar-field";
import { supabase } from "../lib/supabase";

const METRICS = [
  ["mood", "Humeur", "score"],
  ["energy", "Énergie", "score"],
  ["stress", "Calme", "score"],
  ["focus", "Concentration", "score"],
  ["steps", "Pas", "count"],
  ["screen_time_minutes", "Écran", "duration"],
  ["outdoor_minutes", "Temps dehors", "duration"],
] as const;
type Metric = typeof METRICS[number];
type Key = Metric[0];
type Range = { start: string; end: string };
type Row = { checkin_date: string } & Record<Key, number | null>;
type Point = { date: string; value: number };
const PRESETS = [7, 30, 90] as const;
type Period = typeof PRESETS[number] | "custom";
const fields = "checkin_date,mood,energy,stress,focus,steps,screen_time_minutes,outdoor_minutes";
const ms = 86_400_000;
const date = new Intl.DateTimeFormat("fr-CH", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const short = new Intl.DateTimeFormat("fr-CH", { timeZone: "UTC", day: "2-digit", month: "2-digit" });
const integer = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 1 });
const C = { text: "#F8F7FC", muted: "#ABA8BD", accent: "#C6ABFF", tint: "#2A2040", border: "#302941", card: "#14141E", panel: "#100E19", green: "#78EDB6", error: "#FFA4AE" };

function millis(value: string) {
  return Date.parse(value + "T00:00:00Z");
}
function shift(value: string, days: number) {
  return new Date(millis(value) + days * ms).toISOString().slice(0, 10);
}
function span({ start, end }: Range) {
  return (millis(end) - millis(start)) / ms + 1;
}
function previous(range: Range): Range {
  return { start: shift(range.start, -span(range)), end: shift(range.start, -1) };
}
function average(rows: Row[], key: Key) {
  const values = rows.flatMap(row => row[key] == null ? [] : [row[key]]);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}
function format(value: number, type: Metric[2]) {
  if (type === "score") return `${decimal.format(value)}/5`;
  if (type === "count") return integer.format(value);
  const rounded = Math.round(value);
  return rounded < 60 ? `${rounded} min` : `${Math.floor(rounded / 60)} h ${String(rounded % 60).padStart(2, "0")}`;
}
function rangeText(range: Range) {
  return `${date.format(millis(range.start))} – ${date.format(millis(range.end))}`;
}
function pointsOf(rows: Row[], key: Key): Point[] {
  return rows.flatMap(row => row[key] == null ? [] : [{ date: row.checkin_date, value: row[key] }]);
}

export function CheckinTrends({ owner, today, refreshKey }: { owner: string; today: string; refreshKey: string }) {
  const [period, setPeriod] = useState<Period>(7);
  const [offset, setOffset] = useState(0);
  const [custom, setCustom] = useState<Range>(() => ({ start: shift(today, -6), end: today }));
  const [picker, setPicker] = useState<keyof Range | null>(null);
  const [metric, setMetric] = useState<Metric>(METRICS[0]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [data, setData] = useState<{ key: string; rows: Row[] } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [attempt, retry] = useState(0);
  const [dateError, setDateError] = useState("");
  const end = period === "custom" ? custom.end : shift(today, offset * period);
  const start = period === "custom" ? custom.start : shift(end, 1 - period);
  const range = { start, end };
  const prior = previous(range);
  const queryStart = prior.start;
  const key = `${queryStart}/${end}`;

  useEffect(() => {
    let active = true;
    async function load() {
      setError(null);
      try {
        const rows: Row[] = [];
        const batch = 366;
        for (let from = 0; active; from += batch) {
          const { data: records, error: readError } = await supabase.from("daily_checkins")
            .select(fields).eq("user_id", owner).gte("checkin_date", queryStart).lte("checkin_date", end)
            .not("completed_at", "is", null).order("checkin_date").range(from, from + batch - 1);
          if (readError) throw readError;
          rows.push(...((records ?? []) as Row[]));
          if ((records?.length ?? 0) < batch) break;
        }
        if (active) setData({ key, rows });
      } catch {
        if (active) setError({ key, message: "Impossible de charger les tendances." });
      }
    }
    void load();
    return () => { active = false; };
  }, [owner, queryStart, end, key, refreshKey, attempt]);

  const ready = data?.key === key;
  const current = ready ? data.rows.filter(row => row.checkin_date >= start) : [];
  const last = ready ? data.rows.filter(row => row.checkin_date < start) : [];
  const points = pointsOf(current, metric[0]);
  const picked = points.find(point => point.date === selectedDate) ?? points[points.length - 1];

  function pickPeriod(value: Period) {
    setPeriod(value);
    setOffset(0);
    setPicker(null);
    setSelectedDate(null);
    setDateError("");
  }
  function changeDate(field: keyof Range, value: string) {
    if (value > today || (field === "end" && value < custom.start) || (field === "start" && value > custom.end)) {
      setDateError("Choisis des dates dans l’ordre, jusqu’à la date du bilan.");
      return;
    }
    setCustom({ ...custom, [field]: value });
    setPicker(null);
    setSelectedDate(null);
    setDateError("");
  }

  return (
    <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>Tes tendances</Text>
      <Text style={s.muted}>{rangeText(range)}</Text>
      <View style={s.actions}>
        {PRESETS.map(value => <Chip key={value} label={`${value} j`} active={period === value} onPress={() => pickPeriod(value)} />)}
        <Chip label="Dates" active={period === "custom"} onPress={() => pickPeriod("custom")} />
      </View>
      {period === "custom" ? (
        <View style={s.pickers}>
          <DateCalendarField label="Début" today={today} value={custom.start} disabled={false} open={picker === "start"}
            onToggle={() => setPicker(picker === "start" ? null : "start")} onChange={value => changeDate("start", value)} />
          <DateCalendarField label="Fin" today={today} value={custom.end} minimum={custom.start} disabled={false} open={picker === "end"}
            onToggle={() => setPicker(picker === "end" ? null : "end")} onChange={value => changeDate("end", value)} />
          {!!dateError && <Text accessibilityRole="alert" style={s.error}>{dateError}</Text>}
        </View>
      ) : (
        <View style={s.actions}>
          <Chip label="‹  Précédente" accessibilityLabel="Période précédente" onPress={() => { setOffset(offset - 1); setSelectedDate(null); }} />
          <Chip label="Suivante  ›" accessibilityLabel="Période suivante" disabled={offset === 0}
            onPress={() => { setOffset(offset + 1); setSelectedDate(null); }} />
        </View>
      )}

      {error?.key === key ? (
        <Pressable accessibilityRole="button" style={s.tap} onPress={() => retry(value => value + 1)}>
          <Text style={s.error}>{error.message} Réessayer.</Text>
        </Pressable>
      ) : !ready ? <ActivityIndicator color={C.accent} accessibilityLabel="Chargement des tendances" />
        : current.length === 0 ? <Text style={s.empty}>Aucun bilan terminé sur cette période.</Text>
        : (
          <>
            <View style={s.metrics}>
              {METRICS.map(item => {
                const [field, label, type] = item;
                const value = average(current, field);
                const old = average(last, field);
                const delta = value !== null && old !== null && old > 0 ? Math.round((value - old) / old * 100) : null;
                const selected = field === metric[0];
                return (
                  <Pressable key={field} accessibilityRole="button" accessibilityState={{ selected }} style={[s.metric, selected && s.selected]}
                    onPress={() => { setMetric(item); setSelectedDate(null); }}>
                    <Text style={s.muted}>{label}</Text>
                    <Text style={s.value}>{value === null ? "—" : format(value, type)}</Text>
                    {delta !== null && <Text style={[s.delta, delta !== 0 && { color: (field === "screen_time_minutes" ? delta < 0 : delta > 0) ? C.green : C.error }]}>
                      {delta > 0 ? "+" : ""}{delta} % vs période préc.
                    </Text>}
                  </Pressable>
                );
              })}
              <View style={s.metric}>
                <Text style={s.muted}>Bilans terminés</Text>
                <Text style={s.value}>{current.length} <Text style={s.muted}>/ {span(range)} jours</Text></Text>
              </View>
            </View>
            <View style={s.chartCard}>
              <Text style={s.muted}>Évolution quotidienne</Text>
              <Text accessibilityRole="header" style={s.subhead}>{metric[1]}</Text>
              {picked ? (
                <>
                  <Text style={s.detail}>{format(picked.value, metric[2])} · {date.format(millis(picked.date))}</Text>
                  <Chart range={range} points={points} metric={metric} picked={picked} onPick={point => setSelectedDate(point.date)} />
                </>
              ) : <Text style={s.empty}>Aucune valeur enregistrée pour cette métrique.</Text>}
            </View>
          </>
        )}
    </View>
  );
}

function Chip({ label, active = false, disabled = false, accessibilityLabel = label, onPress }: {
  label: string; active?: boolean; disabled?: boolean; accessibilityLabel?: string; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected: active, disabled }}
      disabled={disabled} onPress={onPress} style={[s.chip, active && s.selected, disabled && s.dim]}>
      <Text style={active ? s.accent : s.muted}>{label}</Text>
    </Pressable>
  );
}

function Chart({ range, points, metric, picked, onPick }: {
  range: Range; points: Point[]; metric: Metric; picked: Point; onPick: (point: Point) => void;
}) {
  const [width, setWidth] = useState(0);
  const chartHeight = 128;
  const inset = 9;
  const largest = Math.max(1, ...points.map(p => p.value));
  const step = 10 ** Math.floor(Math.log10(largest));
  const max = metric[2] === "score" ? 5 : Math.ceil(largest / step) * step;
  const total = millis(range.end) - millis(range.start);
  const positions = points.map(point => ({
    ...point,
    x: total ? inset + (millis(point.date) - millis(range.start)) / total * Math.max(0, width - 2 * inset) : width / 2,
    y: chartHeight - inset - (point.value / max) * (chartHeight - 2 * inset),
  }));
  const axis = (value: number) => metric[2] === "score" ? decimal.format(value)
    : metric[2] === "duration" ? `${integer.format(value)} min`
    : new Intl.NumberFormat("fr-CH", { notation: "compact", maximumFractionDigits: 1 }).format(value);

  return (
    <>
      <View style={s.chartRow}>
        <View style={s.axis}><Text style={s.axisText}>{axis(max)}</Text><Text style={s.axisText}>{axis(max / 2)}</Text><Text style={s.axisText}>0</Text></View>
        <View style={s.plot} onLayout={event => setWidth(event.nativeEvent.layout.width)} onStartShouldSetResponder={() => width > 0}
          onResponderRelease={event => {
            const x = event.nativeEvent.locationX;
            const nearest = positions.reduce((best, point) => Math.abs(point.x - x) < Math.abs(best.x - x) ? point : best, positions[0]);
            if (nearest) onPick(nearest);
          }}
          accessible accessibilityLabel={`Graphique ${metric[1]}, ${points.length} relevés`}
          accessibilityRole="adjustable" accessibilityValue={{ text: `${format(picked.value, metric[2])}, ${date.format(millis(picked.date))}` }}
          accessibilityActions={[{ name: "increment", label: "Relevé suivant" }, { name: "decrement", label: "Relevé précédent" }]}
          onAccessibilityAction={event => {
            const index = points.findIndex(point => point.date === picked.date);
            const next = index + (event.nativeEvent.actionName === "increment" ? 1 : -1);
            if (points[next]) onPick(points[next]);
          }}>
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {[inset, chartHeight / 2, chartHeight - inset].map(top => <View key={top} style={[s.guide, { top }]} />)}
            {width > 0 && positions.slice(1).map((point, index) => {
              const last = positions[index];
              const dx = point.x - last.x;
              const dy = point.y - last.y;
              const length = Math.hypot(dx, dy);
              return <View key={point.date} style={[s.line, { width: length, left: (point.x + last.x - length) / 2,
                top: (point.y + last.y) / 2 - 1, transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }] }]} />;
            })}
            {width > 0 && positions.map(point => (
              <View key={point.date} style={[s.dot, { left: point.x - 3, top: point.y - 3 },
                point.date === picked.date && [s.currentDot, { left: point.x - 5, top: point.y - 5 }]]} />
            ))}
          </View>
        </View>
      </View>
      <View style={s.dates}><Text style={s.axisText}>{short.format(millis(range.start))}</Text><Text style={s.axisText}>{short.format(millis(range.end))}</Text></View>
    </>
  );
}

const s = StyleSheet.create({
  section: { padding: 14, gap: 8, borderWidth: 1, borderColor: C.border, borderRadius: 20, backgroundColor: C.card },
  heading: { fontSize: 23, letterSpacing: -0.4, color: C.text, fontWeight: "800" },
  subhead: { fontSize: 18, color: C.text, fontWeight: "800" },
  muted: { fontSize: 13, color: C.muted, lineHeight: 18 },
  accent: { fontSize: 13, color: C.accent, fontWeight: "800" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 11, borderWidth: 1, borderColor: C.border, borderRadius: 9, backgroundColor: C.panel },
  dim: { opacity: 0.45 },
  pickers: { gap: 8 },
  selected: { borderColor: "#9275D0", backgroundColor: C.tint },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  metric: { flexBasis: "45%", flexGrow: 1, padding: 10, minHeight: 78, gap: 3, borderRadius: 11, borderWidth: 1, borderColor: C.border, backgroundColor: C.panel },
  value: { fontSize: 18, color: C.text, fontWeight: "800", fontVariant: ["tabular-nums"] },
  delta: { color: C.muted, fontSize: 11, fontWeight: "600" },
  chartCard: { padding: 10, gap: 6, marginTop: 4, borderRadius: 12, backgroundColor: C.panel, borderColor: C.border, borderWidth: 1 },
  detail: { color: C.green, fontSize: 13, fontWeight: "700" },
  chartRow: { flexDirection: "row", alignItems: "stretch", marginTop: 4, gap: 6 },
  axis: { minWidth: 20, justifyContent: "space-between", marginVertical: 3, alignItems: "flex-end" },
  axisText: { color: C.muted, fontSize: 10 },
  plot: { flex: 1, height: 128, position: "relative" },
  guide: { position: "absolute", left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: C.border },
  line: { position: "absolute", height: 2, backgroundColor: C.green },
  dot: { position: "absolute", width: 6, height: 6, borderRadius: 3, backgroundColor: C.green, borderWidth: 1, borderColor: C.panel },
  currentDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "#E1F5C6", borderWidth: 1 },
  dates: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 28, paddingRight: 4 },
  empty: { color: C.muted, paddingVertical: 12, fontSize: 14 },
  tap: { minHeight: 44, justifyContent: "center" },
  error: { color: C.error, fontSize: 14 },
});
