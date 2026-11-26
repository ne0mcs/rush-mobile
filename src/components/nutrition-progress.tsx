import { Pressable, StyleSheet, Text, View } from "react-native";

const C = {
  card: "#14141E", border: "#2C2939", text: "#F8F7FC", muted: "#ABA8BD",
  water: "#79D6FF", waterBorder: "#28526A", waterDeep: "#102635",
};
const numbers = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 2 });
const tones = {
  blue: { label: "En cours", color: "#A8C7FF", bar: "#75A7FF", background: "#1D2D4B" },
  green: { label: "Bien", color: "#72E8AA", bar: "#62E6A7", background: "#173727" },
  amber: { label: "Attention", color: "#FFCF84", bar: "#FFBD59", background: "#3E2B19" },
  red: { label: "Hors cible", color: "#FFABB9", bar: "#FF718B", background: "#41232E" },
};

type ProgressProps = {
  label: string;
  amount: number;
  target?: number;
  unit: string;
  past: boolean;
  ready?: boolean;
  kind?: "target" | "protein" | "limit";
};

function status(ratio: number, past: boolean, kind: NonNullable<ProgressProps["kind"]>) {
  if (kind === "limit") return ratio > 1 ? tones.red : tones.blue;
  if (kind === "protein") {
    if (ratio >= 0.9) return tones.green;
    if (past) return ratio < 0.7 ? tones.red : tones.amber;
    return tones.blue;
  }
  if (ratio > 1.1) return tones.red;
  if (ratio > 1) return tones.amber;
  if (ratio >= 0.9) return tones.green;
  if (past) return ratio < 0.75 ? tones.red : tones.amber;
  return tones.blue;
}

function barPercent(ratio: number): `${number}%` {
  return `${Math.min(100, Math.max(0, ratio * 100))}%`;
}

export function NutritionProgress({ label, amount, target, unit, past, ready = true, kind = "target" }: ProgressProps) {
  const goal = target && target > 0 ? target : null;
  const ratio = goal ? amount / goal : 0;
  const tone = ready && goal ? status(ratio, past, kind) : null;
  const badge = tone === tones.red && kind === "limit" ? "Seuil dépassé" : tone?.label;
  const spokenValue = `${numbers.format(amount)} ${unit}${goal ? ` sur ${numbers.format(goal)} ${unit}` : ""}`;
  return (
    <View accessible accessibilityLabel={`${label}, ${ready ? spokenValue : "total indisponible"}${badge ? `, ${badge}` : ""}`} style={s.stat}>
      <View style={s.statHeader}>
        <Text style={s.label}>{label}</Text>
        {tone && <Text style={[s.badge, { color: tone.color, backgroundColor: tone.background }]}>{badge}</Text>}
      </View>
      <Text style={[s.value, tone && { color: tone.color }]}>
        {ready ? numbers.format(amount) : "—"} <Text style={s.target}>{goal ? `/ ${numbers.format(goal)} ${unit}` : unit}</Text>
      </Text>
      {tone && (
        <>
          <View style={s.track}><View style={[s.fill, { width: barPercent(ratio), backgroundColor: tone.bar }]} /></View>
          <Text style={s.percent}>{Math.round(ratio * 100)} %</Text>
        </>
      )}
    </View>
  );
}

export function HydrationCard({ amount, target, ready, busy, onQuickAdd }: {
  amount: number; target?: number; ready: boolean; busy: boolean; onQuickAdd?: (amount: number) => void;
}) {
  const goal = target && target > 0 ? target : null;
  const ratio = goal ? amount / goal : 0;
  const remaining = Math.max(0, (goal ?? 0) - amount);
  return (
    <View style={s.waterCard}>
      <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={s.bottle}>
        <View style={s.cap} />
        <View style={s.neck} />
        <View style={s.body}>
          {ready && goal && amount > 0 ? <View style={[s.water, { height: barPercent(ratio) }]} /> : null}
          <View style={s.shine} />
        </View>
      </View>
      <View style={s.waterInfo}>
        <Text accessibilityRole="header" style={s.waterHeading}>Eau</Text>
        <Text style={s.waterValue}>
          {ready ? `${numbers.format(amount)} mL` : "—"} {goal ? <Text style={s.target}>/ {numbers.format(goal)} mL</Text> : null}
        </Text>
        {ready && goal ? (
          <Text style={s.label}>{remaining ? `Encore ${numbers.format(remaining)} mL` : "Objectif atteint"}</Text>
        ) : null}
        {onQuickAdd && (
          <View style={s.quickRow}>
            {[250, 500].map((delta) => (
              <Pressable key={delta} accessibilityRole="button" accessibilityLabel={`Ajouter ${delta} millilitres d’eau`}
                accessibilityState={{ disabled: busy }} disabled={busy}
                onPress={() => onQuickAdd(delta)} style={[s.quickButton, busy && s.disabled]}>
                <Text style={s.quickLabel}>+{delta} mL</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  stat: { minWidth: 130, flexBasis: "46%", flexGrow: 1, padding: 13, borderRadius: 16, gap: 7, backgroundColor: C.card, borderWidth: 1, borderColor: C.border },
  statHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 5 },
  label: { color: C.muted, fontSize: 13, lineHeight: 18 },
  badge: { borderRadius: 20, overflow: "hidden", paddingHorizontal: 7, paddingVertical: 4, fontSize: 10, fontWeight: "800", textTransform: "uppercase" },
  value: { color: C.text, fontSize: 21, fontWeight: "800", fontVariant: ["tabular-nums"] },
  target: { color: C.muted, fontSize: 13, fontWeight: "600" },
  track: { height: 6, overflow: "hidden", borderRadius: 6, backgroundColor: "#2C2939" },
  fill: { height: 6, borderRadius: 6 },
  percent: { color: C.muted, fontSize: 12, textAlign: "right" },
  waterCard: { padding: 15, borderWidth: 1, borderColor: C.waterBorder, borderRadius: 18, backgroundColor: C.card, flexDirection: "row", alignItems: "center", gap: 15 },
  bottle: { width: 47, alignItems: "center" },
  cap: { width: 21, height: 7, backgroundColor: "#21475D", borderRadius: 3, borderWidth: 1, borderColor: "#4D9BC0" },
  neck: { width: 15, height: 6, backgroundColor: C.waterDeep, borderLeftWidth: 1, borderRightWidth: 1, borderColor: "#4D9BC0" },
  body: { width: 43, height: 84, borderRadius: 13, backgroundColor: C.waterDeep, borderWidth: 1, borderColor: "#4D9BC0", overflow: "hidden" },
  water: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "#29A6F3", borderTopWidth: 2, borderTopColor: "#A3EBFF" },
  shine: { position: "absolute", width: 2, top: 10, bottom: 10, left: 6, borderRadius: 2, backgroundColor: "#CDEEFF44" },
  waterInfo: { flex: 1, gap: 5 },
  waterHeading: { color: C.text, fontSize: 16, fontWeight: "800" },
  waterValue: { color: C.water, fontSize: 21, fontWeight: "800", fontVariant: ["tabular-nums"] },
  quickRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  quickButton: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderRadius: 10, borderWidth: 1, borderColor: C.waterBorder, backgroundColor: C.waterDeep },
  quickLabel: { color: C.water, fontSize: 13, fontWeight: "800" },
  disabled: { opacity: 0.45 },
});
