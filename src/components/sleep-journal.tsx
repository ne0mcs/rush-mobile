import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { DateCalendarField } from "./date-calendar-field";
import { publishSleepSaved } from "./use-sleep-reminder";

const fields = "id,sleep_date,bedtime,wake_time,duration_minutes,quality,awakenings,notes,updated_at";
type Night = {
  id: string; sleep_date: string; bedtime: string; wake_time: string; duration_minutes: number;
  quality: number; awakenings: number; notes: string | null; updated_at: string;
};
type Draft = {
  date: string; bedtime: string; wake: string; quality: number; awakenings: string; notes: string; original?: Night;
};
const C = { bg: "#09090F", card: "#14141E", border: "#2C2939", text: "#F8F7FC", muted: "#ABA8BD", accent: "#C6ABFF", tint: "#241C39", error: "#FFA4AE" };
const pretty = new Intl.DateTimeFormat("fr-CH", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const zurich = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });

function todayKey() {
  const parts = zurich.formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
}
function dayLabel(date: string) {
  return pretty.format(new Date(date + "T00:00:00Z"));
}
function durationLabel(minutes: number) {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}
function duration(bedtime: string, wake: string) {
  const minutes = (value: string) => {
    const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
    if (!match || Number(match[1]) > 23) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  };
  const start = minutes(bedtime);
  const end = minutes(wake);
  return start === null || end === null ? 0 : (end - start + 1440) % 1440;
}

export function SleepJournal({ owner }: { owner: string }) {
  const [nights, setNights] = useState<Night[] | null>(null);
  const [attempt, refresh] = useState(0);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [calendar, showCalendar] = useState(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    let alive = true;
    const request = revision.current;
    async function load() {
      try {
        const { data, error: readError } = await supabase.from("sleep_entries").select(fields)
          .eq("user_id", owner).order("sleep_date", { ascending: false }).limit(60);
        if (readError) throw readError;
        if (alive && request === revision.current) {
          setNights((data ?? []) as Night[]);
          setError("");
        }
      } catch {
        if (alive && request === revision.current) setError("Impossible de charger les nuits. Actualiser.");
      }
    }
    void load();
    return () => { alive = false; };
  }, [owner, attempt]);

  const today = todayKey();
  const first = new Date(today + "T00:00:00Z");
  first.setUTCDate(first.getUTCDate() - 6);
  const recent = (nights ?? []).filter(night => night.sleep_date >= first.toISOString().slice(0, 10) && night.sleep_date <= today);
  const average = recent.length ? Math.round(recent.reduce((total, night) => total + night.duration_minutes, 0) / recent.length) : null;

  function open(night?: Night) {
    setFormError("");
    showCalendar(false);
    setDraft(night ? {
      date: night.sleep_date, bedtime: night.bedtime.slice(0, 5), wake: night.wake_time.slice(0, 5),
      quality: night.quality, awakenings: String(night.awakenings ?? 0), notes: night.notes ?? "", original: night,
    } : { date: todayKey(), bedtime: "", wake: "", quality: 3, awakenings: "0", notes: "" });
  }
  function changeDate(date: string) {
    if (date > todayKey()) {
      setFormError("Choisis une date de réveil passée ou celle d’aujourd’hui.");
      return;
    }
    if (draft) setDraft({ ...draft, date });
    showCalendar(false);
    setFormError("");
  }
  async function save() {
    if (!draft || operation.current) return;
    const elapsed = duration(draft.bedtime, draft.wake);
    const awakenings = Number(draft.awakenings);
    if (!elapsed) { setFormError("Entre deux horaires différents au format HH:MM."); return; }
    if (draft.date > todayKey()) { setFormError("La date du réveil est dans le futur."); return; }
    if (!/^\d+$/.test(draft.awakenings.trim()) || awakenings > 50) {
      setFormError("Indique entre 0 et 50 réveils nocturnes."); return;
    }
    const previous = draft.original;
    if (nights?.some(night => night.sleep_date === draft.date && night.id !== previous?.id)) {
      setFormError("Une nuit existe déjà à cette date. Ouvre-la depuis le journal pour la modifier."); return;
    }
    operation.current = true;
    revision.current += 1;
    setBusy(true);
    setFormError("");
    const payload = {
      sleep_date: draft.date, bedtime: draft.bedtime.trim().padStart(5, "0"), wake_time: draft.wake.trim().padStart(5, "0"),
      duration_minutes: elapsed, quality: draft.quality, awakenings, notes: draft.notes.trim() || null,
    };
    try {
      const table = supabase.from("sleep_entries");
      const query = previous
        ? table.update(payload).eq("id", previous.id).eq("user_id", owner).eq("updated_at", previous.updated_at)
        : table.insert({ ...payload, user_id: owner });
      const result = await query.select(fields).single();
      if (result.error || !result.data) throw result.error ?? new Error("Sauvegarde non confirmée");
      const night = result.data as Night;
      publishSleepSaved(owner, night.sleep_date);
      setNights(current => [night, ...(current ?? []).filter(item => item.id !== night.id)]
        .sort((a, b) => b.sleep_date.localeCompare(a.sleep_date)).slice(0, 60));
      setDraft(null);
    } catch {
      setFormError("Enregistrement non confirmé. Ferme le formulaire et actualise le journal pour vérifier.");
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <View style={s.hero}>
        <Text style={s.muted}>Moyenne sur les 7 derniers jours</Text>
        <Text style={s.amount}>{average === null ? "—" : durationLabel(average)}</Text>
        <Text style={s.muted}>{recent.length} / 7 nuits enregistrées</Text>
        <Pressable accessibilityRole="button" disabled={!nights} onPress={() => open()} style={[s.primary, !nights && s.dim]}>
          <Text style={s.primaryText}>＋ Enregistrer une nuit</Text>
        </Pressable>
      </View>
      <View style={s.card}>
        <View style={s.row}>
          <Text accessibilityRole="header" style={[s.heading, s.fill]}>Journal de sommeil</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Actualiser les nuits" style={s.tap} onPress={() => refresh(value => value + 1)}>
            <Text style={s.action}>Actualiser</Text>
          </Pressable>
        </View>
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        {!nights && !error ? <ActivityIndicator accessibilityLabel="Chargement du journal" color={C.accent} />
          : nights?.length === 0 ? <Text style={s.muted}>Tes nuits enregistrées apparaîtront ici.</Text>
          : nights?.map(night => (
            <Pressable key={night.id} accessibilityRole="button" accessibilityLabel={`Modifier la nuit du ${dayLabel(night.sleep_date)}`}
              onPress={() => open(night)} style={[s.row, s.divider]}>
              <View style={s.fill}>
                <Text style={s.label}>{dayLabel(night.sleep_date)}</Text>
                <Text style={s.muted}>{night.bedtime.slice(0, 5)} → {night.wake_time.slice(0, 5)} · Qualité {night.quality}/5</Text>
              </View>
              <Text style={s.action}>{durationLabel(night.duration_minutes)} ›</Text>
            </Pressable>
          ))}
      </View>
      <Modal visible={draft !== null} animationType="slide" presentationStyle="pageSheet"
        onRequestClose={() => { if (!busy) setDraft(null); }}>
        {draft && (
          <SafeAreaView style={s.sheet}>
            <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === "ios" ? "padding" : undefined}>
              <View style={s.header}>
                <Pressable accessibilityRole="button" disabled={busy} style={s.tap} onPress={() => setDraft(null)}><Text style={s.action}>Annuler</Text></Pressable>
                <Text accessibilityRole="header" style={s.heading}>{draft.original ? "Modifier la nuit" : "Nouvelle nuit"}</Text>
              </View>
              <ScrollView contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
                <DateCalendarField label="Date du réveil" value={draft.date} today={today} open={calendar} disabled={busy}
                  onToggle={() => showCalendar(!calendar)} onChange={changeDate} />
                <View style={s.row}>
                  {([["bedtime", "Coucher"], ["wake", "Réveil"]] as const).map(([key, label]) => (
                    <View key={key} style={s.fill}>
                      <Text style={s.label}>{label}</Text>
                      <TextInput accessibilityLabel={label} value={draft[key]} maxLength={5} placeholder="HH:MM" placeholderTextColor={C.muted}
                        editable={!busy} style={s.input} onChangeText={value => setDraft({ ...draft, [key]: value })} />
                    </View>
                  ))}
                </View>
                {duration(draft.bedtime, draft.wake) > 0 && <Text style={s.action}>{durationLabel(duration(draft.bedtime, draft.wake))} de sommeil</Text>}
                <Text style={s.label}>Qualité du sommeil</Text>
                <View style={s.row}>
                  {[1, 2, 3, 4, 5].map(value => (
                    <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Qualité ${value} sur 5`}
                      accessibilityState={{ selected: draft.quality === value }} disabled={busy}
                      onPress={() => setDraft({ ...draft, quality: value })} style={[s.choice, draft.quality === value && s.selected]}>
                      <Text style={draft.quality === value ? s.action : s.muted}>{value}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={s.muted}>1 · Très mauvaise    5 · Très bonne</Text>
                <Text style={s.label}>Réveils nocturnes</Text>
                <TextInput accessibilityLabel="Réveils nocturnes" value={draft.awakenings} maxLength={2} keyboardType="number-pad"
                  editable={!busy} style={s.input} onChangeText={awakenings => setDraft({ ...draft, awakenings })} />
                <Text style={s.label}>Notes</Text>
                <TextInput accessibilityLabel="Notes" value={draft.notes} multiline maxLength={4000}
                  editable={!busy} style={[s.input, s.notes]} onChangeText={notes => setDraft({ ...draft, notes })} />
                {!!formError && <Text accessibilityRole="alert" style={s.error}>{formError}</Text>}
                <Pressable accessibilityRole="button" disabled={busy} style={[s.primary, busy && s.dim]} onPress={() => void save()}>
                  <Text style={s.primaryText}>{busy ? "Enregistrement…" : "Enregistrer"}</Text>
                </Pressable>
              </ScrollView>
            </KeyboardAvoidingView>
          </SafeAreaView>
        )}
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  hero: { padding: 17, gap: 9, borderRadius: 22, borderWidth: 1, borderColor: "#3D3056", backgroundColor: C.tint },
  card: { padding: 12, gap: 5, borderRadius: 17, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  amount: { color: C.text, fontSize: 34, fontWeight: "800", fontVariant: ["tabular-nums"] },
  heading: { color: C.text, fontSize: 18, fontWeight: "800", flexShrink: 1 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 19 },
  label: { color: C.text, fontSize: 15, fontWeight: "700" },
  action: { color: C.accent, fontSize: 14, fontWeight: "700" },
  primary: { minHeight: 48, paddingHorizontal: 12, justifyContent: "center", alignItems: "center", borderRadius: 11, backgroundColor: C.accent },
  primaryText: { color: "#190F2C", fontWeight: "800", fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
  divider: { paddingVertical: 7, borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  fill: { flex: 1, gap: 5 },
  tap: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  sheet: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: "row", gap: 14, paddingHorizontal: 14, alignItems: "center", borderBottomWidth: 1, borderBottomColor: C.border },
  form: { padding: 17, gap: 11 },
  input: { minHeight: 46, paddingHorizontal: 10, backgroundColor: C.card, color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10 },
  notes: { minHeight: 75, paddingTop: 10, textAlignVertical: "top" },
  choice: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.border, borderRadius: 10 },
  selected: { backgroundColor: C.tint, borderColor: C.accent },
  dim: { opacity: 0.5 },
  error: { color: C.error, fontSize: 14 },
});
