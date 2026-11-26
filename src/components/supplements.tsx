import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { remindersChanged } from "./reminder-events";

const DAYS = [[1, "Lun", "Lundi"], [2, "Mar", "Mardi"], [3, "Mer", "Mercredi"], [4, "Jeu", "Jeudi"], [5, "Ven", "Vendredi"], [6, "Sam", "Samedi"], [0, "Dim", "Dimanche"]] as const;
const UNITS = [["mg", "mg"], ["g", "g"], ["ml", "mL"], ["capsule", "Capsule"], ["comprime", "Comprimé"], ["dose", "Dose"]] as const;
const TIMES = [["morning", "Matin"], ["noon", "Midi"], ["evening", "Soir"], ["anytime", "Quand tu veux"]] as const;
type Supplement = {
  id: string;
  name: string;
  dose_amount: number;
  dose_unit: typeof UNITS[number][0];
  intake_time: typeof TIMES[number][0];
  days_of_week: number[];
  notes: string | null;
  is_active: boolean;
};
type Intake = { id: string; supplement_id: string; intake_date: string; status?: "taken" | "skipped" };
type Draft = Omit<Supplement, "id" | "dose_amount" | "notes"> & { id?: string; dose: string; notes: string };
type Data = { start: string; supplements: Supplement[]; intakes: Intake[] };
const NEW: Draft = { name: "", dose: "", dose_unit: "g", intake_time: "anytime", days_of_week: DAYS.map(([day]) => day), notes: "", is_active: true };
const C = { bg: "#09090F", card: "#14141E", border: "#2C2939", title: "#F8F7FC", muted: "#ABA8BD", purple: "#C6ABFF", tint: "#241C39", green: "#91EAB2", error: "#FFA4AE" };
const number = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 6 });

function todayKey() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function weekOf(today: string) {
  const start = new Date(today + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  return DAYS.map(([weekday, short, label], index) => ({
    weekday, short, label,
    date: new Date(start.getTime() + index * 86_400_000).toISOString().slice(0, 10),
  }));
}

function doseLabel(item: Supplement) {
  const { dose_amount: amount, dose_unit: unit } = item;
  const label = UNITS.find(([key]) => key === unit)?.[1] ?? unit;
  const plural = amount > 1 && ["capsule", "comprime", "dose"].includes(unit);
  return `${number.format(amount)} ${label.toLowerCase() === "ml" ? "mL" : label.toLowerCase()}${plural ? "s" : ""}`;
}

export function Supplements({ owner }: { owner: string }) {
  const [today, setToday] = useState(todayKey);
  const [data, setData] = useState<Data | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const intakeRevision = useRef(0);
  const [pendingIntake, setPendingIntake] = useState<{ key: string; taken: boolean } | null>(null);
  const [intakeError, setIntakeError] = useState("");
  const week = weekOf(today);
  const start = week[0].date;
  const end = week[6].date;

  function refresh() {
    setToday(todayKey());
    setAttempt(value => value + 1);
  }

  useEffect(() => {
    const listener = AppState.addEventListener("change", status => {
      if (status === "active" && !operation.current) {
        setToday(todayKey());
        setAttempt(value => value + 1);
      }
    });
    return () => listener.remove();
  }, []);

  useEffect(() => {
    let current = true;
    const revision = intakeRevision.current;
    async function load() {
      try {
        const [supplements, intakes] = await Promise.all([
          supabase.from("supplements").select("id,name,dose_amount,dose_unit,intake_time,days_of_week,notes,is_active")
            .eq("user_id", owner).order("created_at"),
          supabase.from("supplement_intakes").select("id,supplement_id,intake_date,status")
            .eq("user_id", owner).gte("intake_date", start).lte("intake_date", end),
        ]);
        if (supplements.error || intakes.error) throw supplements.error ?? intakes.error;
        if (current && intakeRevision.current === revision) {
          setData({ start, supplements: (supplements.data ?? []) as Supplement[], intakes: (intakes.data ?? []) as Intake[] });
          setError("");
          setIntakeError("");
        }
      } catch {
        if (current && intakeRevision.current === revision) setError("Impossible de charger les compléments. Réessayer.");
      }
    }
    void load();
    return () => { current = false; };
  }, [owner, start, end, attempt]);

  const ready = data?.start === start;
  const supplements = ready ? data.supplements : [];
  const active = supplements.filter(item => item.is_active);
  const intakeKeys = new Set(ready ? data.intakes.filter(item => item.status !== "skipped").map(item => `${item.supplement_id}/${item.intake_date}`) : []);
  if (pendingIntake) {
    if (pendingIntake.taken) intakeKeys.add(pendingIntake.key);
    else intakeKeys.delete(pendingIntake.key);
  }
  const weekday = new Date(today + "T00:00:00Z").getUTCDay();
  const scheduled = active.filter(item => item.days_of_week.includes(weekday));
  const done = scheduled.filter(item => intakeKeys.has(`${item.id}/${today}`)).length;
  const daily = week.map(day => {
    const planned = active.filter(item => item.days_of_week.includes(day.weekday));
    return { ...day, planned: planned.length, checked: planned.filter(item => intakeKeys.has(`${item.id}/${day.date}`)).length };
  });
  const elapsed = daily.filter(day => day.date <= today);
  const expected = elapsed.reduce((sum, day) => sum + day.planned, 0);
  const checked = elapsed.reduce((sum, day) => sum + day.checked, 0);
  const regularity = expected ? Math.round(checked / expected * 100) : null;

  async function mutate(action: () => PromiseLike<{ error: unknown }>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setFormError("");
    try {
      const result = await action();
      if (result.error) throw result.error;
      remindersChanged(owner);
      setData(null);
      setDraft(null);
      refresh();
    } catch {
      setFormError("Modification non confirmée. Réessaie.");
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  function open(item?: Supplement) {
    setFormError("");
    setDraft(item ? { ...item, dose: String(item.dose_amount), notes: item.notes ?? "" } : { ...NEW });
  }

  function save() {
    if (!draft) return;
    const name = draft.name.trim();
    const raw = draft.dose.trim().replace(",", ".");
    const dose = Number(raw);
    if (!name || !/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(dose) || dose <= 0 || !draft.days_of_week.length) {
      setFormError(!name ? "Donne un nom au complément." : !draft.days_of_week.length ? "Choisis au moins un jour de prise." : "Entre une quantité positive.");
      return;
    }
    const payload = { name, dose_amount: dose, dose_unit: draft.dose_unit, intake_time: draft.intake_time, days_of_week: draft.days_of_week, notes: draft.notes.trim() || null, is_active: draft.is_active };
    const id = draft.id;
    void mutate(() => id
      ? supabase.from("supplements").update(payload).eq("id", id).eq("user_id", owner).select("id").single()
      : supabase.from("supplements").insert({ ...payload, user_id: owner }).select("id").single());
  }

  async function toggle(item: Supplement) {
    if (!ready || error || intakeError || operation.current) return;
    if (today !== todayKey()) {
      refresh();
      return;
    }
    const existing = data.intakes.find(entry => entry.supplement_id === item.id && entry.intake_date === today);
    const taken = Boolean(existing && existing.status !== "skipped");
    operation.current = true;
    intakeRevision.current += 1;
    setPendingIntake({ key: `${item.id}/${today}`, taken: !taken });
    try {
      const table = supabase.from("supplement_intakes");
      const query = taken && existing
        ? table.delete().eq("id", existing.id).eq("user_id", owner)
        : table.upsert({ supplement_id: item.id, user_id: owner, intake_date: today, status: "taken" },
          { onConflict: "supplement_id,intake_date" });
      const result = await query.select("id,supplement_id,intake_date,status").single();
      if (result.error || !result.data) throw result.error ?? new Error("Prise non confirmée");
      const saved = result.data as Intake;
      remindersChanged(owner);
      setData(current => {
        if (current?.start !== start) return current;
        const intakes = current.intakes.filter(entry => entry.supplement_id !== item.id || entry.intake_date !== today);
        if (!taken) intakes.push(saved);
        return { ...current, intakes };
      });
    } catch {
      setIntakeError("Prise non confirmée. Actualiser les prises.");
    } finally {
      setPendingIntake(null);
      operation.current = false;
    }
  }

  function remove(item: Draft) {
    const { id, name } = item;
    if (!id) return;
    Alert.alert("Supprimer ce complément ?", `« ${name} » et ses prises seront supprimés.`, [
      { text: "Annuler", style: "cancel" },
      { text: "Supprimer", style: "destructive", onPress: () => void mutate(
        () => supabase.from("supplements").delete().eq("id", id).eq("user_id", owner).select("id").single(),
      ) },
    ]);
  }

  return (
    <>
      {!ready && error ? (
        <Pressable accessibilityRole="button" style={s.card} onPress={() => { setError(""); setData(null); refresh(); }}>
          <Text style={s.error}>{error}</Text>
        </Pressable>
      ) : !ready ? (
        <ActivityIndicator color={C.purple} accessibilityLabel="Chargement des compléments" />
      ) : (
        <>
          <View style={s.hero}>
            <Text accessibilityRole="header" style={s.heading}>Aujourd’hui</Text>
            <Text style={s.total}>{done} / {scheduled.length}<Text style={s.muted}> prises</Text></Text>
            <View style={s.track}><View style={[s.fill, { width: `${scheduled.length ? done / scheduled.length * 100 : 0}%` }]} /></View>
            <Pressable accessibilityRole="button" onPress={() => open()} disabled={busy} style={s.primary}>
              <Text style={s.primaryText}>＋ Ajouter un complément</Text>
            </Pressable>
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.heading}>Prises du jour</Text>
            {!!(intakeError || error) && (
              <Pressable accessibilityRole="button" style={s.tap} onPress={refresh}>
                <Text style={s.error}>{intakeError || error}</Text>
              </Pressable>
            )}
            {scheduled.length === 0 && <Text style={s.muted}>{supplements.length ? "Aucun complément prévu aujourd’hui." : "Ajoute ton premier complément pour suivre tes prises."}</Text>}
            {scheduled.map(item => {
              const key = `${item.id}/${today}`;
              const taken = intakeKeys.has(key);
              const locked = busy || pendingIntake !== null || !!intakeError || !!error;
              return (
                <Pressable key={item.id} accessibilityRole="checkbox" accessibilityState={{ checked: taken, disabled: locked, busy: pendingIntake?.key === key }}
                  accessibilityLabel={`${item.name}, ${doseLabel(item)}`} disabled={locked} onPress={() => void toggle(item)} style={[s.row, s.divider]}>
                  <View style={[s.check, taken && s.checked]}><Text style={s.checkText}>{taken ? "✓" : ""}</Text></View>
                  <View style={s.info}>
                    <Text style={s.name}>{item.name}</Text>
                    <Text style={s.muted}>{doseLabel(item)} · {TIMES.find(([key]) => key === item.intake_time)?.[1]}</Text>
                  </View>
                  <Text style={taken ? s.success : s.action}>{taken ? "Pris" : "À prendre"}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.heading}>Cette semaine</Text>
            <Text style={s.muted}>{regularity === null ? "Aucune prise prévue à ce jour." : `${regularity} % de régularité · ${checked}/${expected} prises prévues à ce jour`}</Text>
            <View style={s.week}>
              {daily.map(day => {
                const future = day.date > today;
                return (
                  <View key={day.date} accessible
                    accessibilityLabel={`${day.label}, ${future ? `${day.planned} prévues` : `${day.checked} prises sur ${day.planned}`}`}
                    style={[s.dayTile, day.date === today && s.selected]}>
                    <Text style={s.dayLabel}>{day.short}</Text>
                    <Text style={day.planned && day.checked === day.planned && !future ? s.success : s.muted}>
                      {future || !day.planned ? "—" : `${day.checked}/${day.planned}`}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
          {supplements.length > 0 && (
            <View style={s.card}>
              <Text accessibilityRole="header" style={s.heading}>Ma routine</Text>
              {supplements.map(item => (
                <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Modifier ${item.name}`}
                  onPress={() => open(item)} disabled={busy} style={[s.row, s.divider]}>
                  <View style={s.info}>
                    <Text style={s.name}>{item.name}</Text>
                    <Text style={s.muted}>{doseLabel(item)} · {item.is_active ? item.days_of_week.length === 7 ? "Tous les jours" : DAYS.filter(([day]) => item.days_of_week.includes(day)).map(([, label]) => label).join(", ") : "En pause"}</Text>
                    {!!item.notes && <Text style={s.muted} numberOfLines={2}>{item.notes}</Text>}
                  </View>
                  <Text style={s.action}>Modifier</Text>
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}
      <Modal visible={draft !== null} animationType="slide" presentationStyle="pageSheet"
        onRequestClose={() => { if (!busy) setDraft(null); }}>
        {draft && (
          <SafeAreaView style={s.sheet}>
            <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === "ios" ? "padding" : undefined}>
              <View style={s.sheetHeader}>
                <Pressable accessibilityRole="button" disabled={busy} style={s.tap} onPress={() => setDraft(null)}><Text style={s.action}>Annuler</Text></Pressable>
                <Text accessibilityRole="header" style={s.heading}>{draft.id ? "Modifier le complément" : "Nouveau complément"}</Text>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
                <Text style={s.label}>Nom</Text>
                <TextInput accessibilityLabel="Nom du complément" value={draft.name} onChangeText={name => setDraft({ ...draft, name })}
                  editable={!busy} style={s.input} maxLength={120} />
                <Text style={s.label}>Quantité et unité</Text>
                <TextInput accessibilityLabel="Quantité" keyboardType="decimal-pad" value={draft.dose} onChangeText={dose => setDraft({ ...draft, dose })}
                  editable={!busy} style={s.input} />
                <View style={s.choices}>{UNITS.map(([value, label]) => (
                  <Choice key={value} label={label} selected={draft.dose_unit === value} disabled={busy} onPress={() => setDraft({ ...draft, dose_unit: value })} />
                ))}</View>
                <Text style={s.label}>Moment de la journée</Text>
                <View style={s.choices}>{TIMES.map(([value, label]) => (
                  <Choice key={value} label={label} selected={draft.intake_time === value} disabled={busy} onPress={() => setDraft({ ...draft, intake_time: value })} />
                ))}</View>
                <Text style={s.label}>Jours de prise</Text>
                <View style={s.choices}>{DAYS.map(([value, label, long]) => (
                  <Choice key={value} label={label} accessibilityLabel={long} selected={draft.days_of_week.includes(value)} disabled={busy}
                    onPress={() => setDraft({ ...draft, days_of_week: draft.days_of_week.includes(value)
                      ? draft.days_of_week.filter(day => day !== value)
                      : [...draft.days_of_week, value] })} />
                ))}</View>
                <Text style={s.label}>Notes</Text>
                <TextInput accessibilityLabel="Notes" multiline value={draft.notes} onChangeText={notes => setDraft({ ...draft, notes })}
                  editable={!busy} style={[s.input, s.notes]} />
                <View style={s.row}>
                  <Text style={[s.label, s.info]}>Complément actif</Text>
                  <Switch accessibilityLabel="Complément actif" disabled={busy} value={draft.is_active}
                    onValueChange={is_active => setDraft({ ...draft, is_active })} trackColor={{ false: C.border, true: "#8064C3" }} />
                </View>
                {!!formError && <Text accessibilityRole="alert" style={s.error}>{formError}</Text>}
                <Pressable accessibilityRole="button" disabled={busy} onPress={save} style={[s.primary, busy && s.dim]}>
                  <Text style={s.primaryText}>{busy ? "Enregistrement…" : "Enregistrer"}</Text>
                </Pressable>
                {draft.id && <Pressable accessibilityRole="button" disabled={busy} style={s.tap} onPress={() => remove(draft)}>
                  <Text style={s.error}>Supprimer le complément</Text>
                </Pressable>}
              </ScrollView>
            </KeyboardAvoidingView>
          </SafeAreaView>
        )}
      </Modal>
    </>
  );
}

function Choice({ label, accessibilityLabel = label, selected, disabled, onPress }: {
  label: string; accessibilityLabel?: string; selected: boolean; disabled: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected, disabled }}
      disabled={disabled} onPress={onPress} style={[s.choice, selected && s.selected]}>
      <Text style={selected ? s.action : s.muted}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  hero: { padding: 17, gap: 12, borderRadius: 22, borderWidth: 1, borderColor: "#3D3056", backgroundColor: C.tint },
  card: { padding: 14, gap: 9, borderRadius: 17, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  heading: { fontSize: 18, fontWeight: "800", color: C.title, flexShrink: 1 },
  label: { fontSize: 14, color: C.title, fontWeight: "700" },
  total: { fontSize: 31, fontWeight: "800", color: C.title, fontVariant: ["tabular-nums"] },
  muted: { fontSize: 13, color: C.muted, lineHeight: 19 },
  track: { height: 7, borderRadius: 7, overflow: "hidden", backgroundColor: "#3A2E54" },
  fill: { height: 7, borderRadius: 7, backgroundColor: C.purple },
  primary: { backgroundColor: C.purple, minHeight: 48, justifyContent: "center", alignItems: "center", borderRadius: 11, paddingHorizontal: 10 },
  primaryText: { color: "#190F2C", fontSize: 15, fontWeight: "800" },
  action: { color: C.purple, fontSize: 13, fontWeight: "800" },
  row: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7 },
  divider: { borderTopColor: C.border, borderTopWidth: StyleSheet.hairlineWidth },
  info: { flex: 1, gap: 2 },
  name: { color: C.title, fontSize: 15, fontWeight: "700" },
  check: { width: 28, height: 28, borderRadius: 8, borderColor: "#665482", borderWidth: 1, alignItems: "center", justifyContent: "center" },
  checked: { backgroundColor: "#214436", borderColor: C.green },
  checkText: { color: C.green, fontWeight: "800" },
  success: { color: C.green, fontSize: 13, fontWeight: "800" },
  week: { flexDirection: "row", gap: 3 },
  dayTile: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 51, borderRadius: 7, backgroundColor: "#201D2B", borderWidth: 1, borderColor: "transparent", gap: 2 },
  dayLabel: { color: C.muted, fontSize: 11, fontWeight: "700" },
  sheet: { flex: 1, backgroundColor: C.bg },
  sheetHeader: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderBottomColor: C.border, borderBottomWidth: 1 },
  tap: { minHeight: 44, paddingHorizontal: 6, justifyContent: "center" },
  form: { padding: 17, gap: 11 },
  input: { minHeight: 46, borderWidth: 1, borderColor: C.border, borderRadius: 10, color: C.title, backgroundColor: C.card, paddingHorizontal: 11, fontSize: 15 },
  notes: { minHeight: 84, paddingTop: 10, textAlignVertical: "top" },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  choice: { minHeight: 44, borderRadius: 9, backgroundColor: C.card, borderColor: C.border, borderWidth: 1, justifyContent: "center", paddingHorizontal: 10 },
  selected: { backgroundColor: C.tint, borderColor: "#8064C3" },
  error: { color: C.error, fontSize: 14, fontWeight: "700" },
  dim: { opacity: 0.5 },
});
