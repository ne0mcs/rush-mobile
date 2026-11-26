import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { DateCalendarField } from "./date-calendar-field";
import { SeparateDrinks, useNutritionDrinks } from "./nutrition-drinks";
import { HydrationCard, NutritionProgress } from "./nutrition-progress";
import { nutritionTargets, type NutritionProfile } from "./nutrition-targets";

const MEALS = [
  ["breakfast", "Petit-déjeuner"], ["lunch", "Déjeuner"], ["dinner", "Dîner"], ["snack", "Collation"],
] as const;
const FIELDS = [
  ["calories", "Calories", "kcal"],
  ["protein", "Protéines", "g"],
  ["carbohydrates", "Glucides", "g"],
  ["fat", "Lipides", "g"],
  ["water_ml", "Eau", "mL"],
  ["caffeine_mg", "Caféine", "mg"],
] as const;
type MealType = typeof MEALS[number][0];
type Field = typeof FIELDS[number][0];
type Values = Record<Field, number>;
type Meal = { id: string; name: string; meal_type: MealType; created_at: string } & Values;
type Draft = { id?: string; name: string; type: MealType; date: string; values: Record<Field, string> };
type Day = { date: string; meals: Meal[] };
const ZERO: Values = { calories: 0, protein: 0, carbohydrates: 0, fat: 0, water_ml: 0, caffeine_mg: 0 };
const EMPTY = { calories: "", protein: "", carbohydrates: "", fat: "", water_ml: "", caffeine_mg: "" };
const C = { bg: "#09090F", card: "#14141E", border: "#2C2939", text: "#F8F7FC", muted: "#ABA8BD", purple: "#C6ABFF", cyan: "#78CFFE", error: "#FFA4AE" };
const numbers = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 2 });

function todayKey() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function fromDraft(draft: Draft) {
  if (!draft.name.trim()) throw new Error("Donne un nom au repas ou à la boisson.");
  const amounts = { ...ZERO };
  for (const [field, label] of FIELDS) {
    const raw = draft.values[field].trim().replace(",", ".");
    if (raw === "") continue;
    const amount = Number(raw);
    if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(amount) || amount > 99999) {
      throw new Error(`${label} doit être un nombre compris entre 0 et 99’999.`);
    }
    amounts[field] = amount;
  }
  amounts.calories = Math.round(draft.values.calories.trim() === ""
    ? amounts.protein * 4 + amounts.carbohydrates * 4 + amounts.fat * 9
    : amounts.calories);
  amounts.water_ml = Math.round(amounts.water_ml);
  amounts.caffeine_mg = Math.round(amounts.caffeine_mg);
  return { ...amounts, name: draft.name.trim(), meal_type: draft.type, entry_date: draft.date };
}

export function NutritionJournal({ owner }: { owner: string }) {
  const today = todayKey();
  const [date, setDate] = useState(today);
  const [calendar, showCalendar] = useState(false);
  const [day, setDay] = useState<Day | null>(null);
  const [profile, setProfile] = useState<NutritionProfile | null>(null);
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [profileError, setProfileError] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const drinks = useNutritionDrinks(date, reload);
  const targets = profile ? nutritionTargets(profile, today) : null;

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const { data, error } = await supabase.from("nutrition_entries")
          .select("id,name,meal_type,calories,protein,carbohydrates,fat,water_ml,caffeine_mg,created_at")
          .eq("user_id", owner).eq("entry_date", date).order("created_at", { ascending: true });
        if (error) throw error;
        if (current) setDay({ date, meals: (data ?? []) as Meal[] });
      } catch {
        if (current) setLoadError("Le journal est indisponible. Réessaie.");
      }
    }
    void load();
    return () => { current = false; };
  }, [owner, date, reload]);

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const { data, error } = await supabase.from("health_profiles")
          .select("calculation_sex,birth_date,height_cm,starting_weight_kg,current_weight_kg,activity_level,nutrition_goal,protein_per_kg,calorie_target_override,protein_target_override,carbohydrate_target_override,fat_target_override,water_tracking_enabled,water_target_override_ml,caffeine_limit_override_mg")
          .eq("user_id", owner).maybeSingle();
        if (error) throw error;
        if (current) {
          setProfile(data as NutritionProfile | null);
          setProfileError(false);
        }
      } catch {
        if (current) setProfileError(true);
      }
    }
    void load();
    return () => { current = false; };
  }, [owner, reload]);

  const meals = day?.date === date ? day.meals : [];
  const totals = meals.reduce((acc, meal) => {
    for (const [field] of FIELDS) acc[field] += Number(meal[field] ?? 0);
    return acc;
  }, { ...ZERO });
  const ready = day?.date === date && !loadError;
  const drinksReady = ready && drinks.ready;
  for (const entry of drinks.entries) {
    totals[entry.kind === "water" ? "water_ml" : "caffeine_mg"] += Number(entry.amount);
  }
  function changeDay(next: string) {
    showCalendar(false);
    if (next === date) return;
    setDay(null);
    setLoadError("");
    setDate(next);
  }
  function refresh() {
    setLoadError("");
    setReload((count) => count + 1);
  }
  function openMeal(type: MealType, meal?: Meal) {
    if (operation.current) return;
    const values = { ...EMPTY };
    if (meal) for (const [field] of FIELDS) values[field] = String(meal[field] ?? "");
    setFormError("");
    setDraft({ id: meal?.id, name: meal?.name ?? "", type, date, values });
  }

  async function saveMeal() {
    if (!draft || operation.current) return;
    let payload;
    try {
      payload = fromDraft(draft);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Vérifie les quantités.");
      return;
    }
    operation.current = true;
    setBusy(true);
    setFormError("");
    try {
      const result = draft.id
        ? await supabase.from("nutrition_entries").update(payload).eq("id", draft.id).eq("user_id", owner).select("id").single()
        : await supabase.from("nutrition_entries").insert({ ...payload, user_id: owner }).select("id").single();
      if (result.error) throw result.error;
      setDraft(null);
      refresh();
    } catch {
      setFormError("Impossible de confirmer l’enregistrement du repas.");
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  function confirmDelete() {
    const id = draft?.id;
    if (!id || operation.current) return;
    Alert.alert("Supprimer ce repas ?", "", [
      { text: "Annuler", style: "cancel" },
      { text: "Supprimer", style: "destructive", onPress: async () => {
        if (operation.current) return;
        operation.current = true;
        setBusy(true);
        setFormError("");
        try {
          const { error } = await supabase.from("nutrition_entries").delete().eq("id", id).eq("user_id", owner).select("id").single();
          if (error) throw error;
          setDraft(null);
          refresh();
        } catch {
          setFormError("Le repas n’a pas pu être supprimé.");
        } finally {
          operation.current = false;
          setBusy(false);
        }
      } },
    ]);
  }

  return (
    <>
      <View style={s.hero}>
        <DateCalendarField label="Jour du journal" value={date} today={today} open={calendar} disabled={busy || drinks.busy}
          onToggle={() => showCalendar(!calendar)} onChange={changeDay} />
        <Pressable accessibilityRole="button" disabled={!ready || !!loadError} onPress={() => openMeal("breakfast")}
          style={[s.primary, (!ready || !!loadError) && s.dim]}>
          <Text style={s.primaryText}>＋ Ajouter un repas</Text>
        </Pressable>
      </View>
      {loadError ? (
        <Pressable accessibilityRole="button" style={s.card} onPress={refresh}><Text style={s.error}>{loadError}</Text></Pressable>
      ) : !ready ? (
        <ActivityIndicator color={C.purple} accessibilityLabel="Chargement du journal" />
      ) : (
        <>
          {targets?.waterEnabled && (
            <View>
              <HydrationCard amount={totals.water_ml} target={targets.water_ml} ready={drinksReady}
                busy={!drinksReady || drinks.busy}
                onQuickAdd={(amount) => { if (drinksReady) void drinks.write("water", amount); }} />
              <SeparateDrinks key={`water-${date}`} kind="water" drinks={drinks} />
            </View>
          )}
          {drinks.error && (
            <Pressable accessibilityRole="button" onPress={drinks.retry} style={s.card}>
              <Text style={s.error}>{drinks.error} Réessayer.</Text>
            </Pressable>
          )}
          <View style={s.grid}>
            {FIELDS.filter(([field]) => field !== "water_ml").map(([field, label, unit]) => (
              <NutritionProgress key={field} label={label} amount={totals[field]} unit={unit}
                target={targets?.[field]} past={date < today} ready={field !== "caffeine_mg" || drinksReady}
                kind={field === "protein" ? "protein" : field === "caffeine_mg" ? "limit" : "target"} />
            ))}
          </View>
          <SeparateDrinks key={`caffeine-${date}`} kind="caffeine" drinks={drinks} />
          {profileError && (
            <Pressable accessibilityRole="button" style={s.card} onPress={refresh}>
              <Text style={s.error}>Les objectifs sont indisponibles. Réessayer.</Text>
            </Pressable>
          )}
          {MEALS.map(([type, label]) => {
            const group = meals.filter((item) => item.meal_type === type);
            return (
              <View key={type} style={s.card}>
                <View style={s.groupHeading}>
                  <Text accessibilityRole="header" style={s.heading}>{label}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Ajouter · ${label}`}
                    onPress={() => openMeal(type)} style={s.add}><Text style={s.action}>＋</Text></Pressable>
                </View>
                {group.length === 0 && <Text style={s.muted}>Aucune entrée</Text>}
                {group.map((meal) => (
                  <Pressable key={meal.id} accessibilityRole="button" accessibilityLabel={`Modifier ${meal.name}`}
                    onPress={() => openMeal(type, meal)} style={s.mealRow}>
                    <View style={s.mealInfo}>
                      <Text style={s.mealName}>{meal.name}</Text>
                      <Text style={s.muted}>{FIELDS.filter(([field]) => Number(meal[field]) > 0 || field === "calories")
                        .map(([field, metric, unit]) => `${numbers.format(Number(meal[field] ?? 0))} ${unit}${["protein", "carbohydrates", "fat"].includes(field) ? ` ${metric.toLowerCase()}` : ["water_ml","caffeine_mg"].includes(field) ? ` · ${metric.toLowerCase()}` : ""}`).join("  ·  ")}</Text>
                    </View>
                    <Text accessible={false} style={s.action}>›</Text>
                  </Pressable>
                ))}
              </View>
            );
          })}
        </>
      )}

      <Modal visible={draft !== null} animationType="slide" presentationStyle="pageSheet"
        onRequestClose={() => { if (!busy) setDraft(null); }}>
        {draft && (
          <SafeAreaView style={s.sheet}>
            <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === "ios" ? "padding" : undefined}>
              <View style={s.sheetHeader}>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => setDraft(null)} style={s.tap}>
                  <Text style={s.action}>Annuler</Text>
                </Pressable>
                <Text accessibilityRole="header" style={s.heading}>{draft.id ? "Modifier le repas" : "Nouveau repas"}</Text>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
                <View style={s.choices}>
                  {MEALS.map(([type, label]) => (
                    <Pressable key={type} accessibilityRole="button" accessibilityState={{ selected: draft.type === type }}
                      disabled={busy} onPress={() => setDraft({ ...draft, type })}
                      style={[s.choice, draft.type === type && s.selected]}>
                      <Text style={draft.type === type ? s.action : s.muted}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={s.label}>Nom</Text>
                <TextInput accessibilityLabel="Nom du repas" style={s.input} value={draft.name} editable={!busy}
                  maxLength={160} onChangeText={(name) => setDraft({ ...draft, name })} placeholder="Nom du repas ou de la boisson" placeholderTextColor={C.muted} />
                <View style={s.grid}>
                  {FIELDS.map(([field, label, unit]) => (
                    <View key={field} style={s.field}>
                      <Text style={s.label}>{label} · {unit}</Text>
                      <TextInput accessibilityLabel={label} value={draft.values[field]} editable={!busy}
                        style={s.input} keyboardType="decimal-pad" placeholder={field === "calories" ? "Auto" : "0"}
                        placeholderTextColor={C.muted} onChangeText={(value) => setDraft({ ...draft, values: { ...draft.values, [field]: value } })} />
                    </View>
                  ))}
                </View>
                {!!formError && <Text accessibilityRole="alert" style={s.error}>{formError}</Text>}
                <Pressable accessibilityRole="button" disabled={busy} style={[s.primary, busy && s.dim]} onPress={() => void saveMeal()}>
                  <Text style={s.primaryText}>{busy ? "En cours…" : "Enregistrer"}</Text>
                </Pressable>
                {draft.id && <Pressable accessibilityRole="button" disabled={busy} style={s.tap} onPress={confirmDelete}>
                  <Text style={s.error}>Supprimer le repas</Text>
                </Pressable>}
              </ScrollView>
            </KeyboardAvoidingView>
          </SafeAreaView>
        )}
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  hero: { backgroundColor: "#211933", borderWidth: 1, borderColor: "#3D3056", borderRadius: 22, padding: 16, gap: 12 },
  primary: { borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: C.purple, paddingHorizontal: 12 },
  primaryText: { color: "#190F2C", fontSize: 15, fontWeight: "800" },
  dim: { opacity: 0.55 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  card: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 16, padding: 13, gap: 6 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 18 },
  heading: { color: C.text, fontSize: 17, fontWeight: "800", flexShrink: 1 },
  groupHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  add: { backgroundColor: "#272038", minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 11 },
  action: { color: C.purple, fontSize: 15, fontWeight: "800" },
  mealRow: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border, flexDirection: "row", gap: 10, alignItems: "center", minHeight: 54, paddingVertical: 9 },
  mealInfo: { flex: 1, gap: 3 },
  mealName: { color: C.text, fontSize: 15, fontWeight: "700" },
  sheet: { flex: 1, backgroundColor: C.bg },
  sheetHeader: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 6, borderBottomColor: C.border, borderBottomWidth: 1 },
  form: { padding: 17, gap: 12 },
  tap: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { minHeight: 44, justifyContent: "center", paddingHorizontal: 10, borderRadius: 10, backgroundColor: C.card, borderColor: C.border, borderWidth: 1 },
  selected: { backgroundColor: "#25203A", borderColor: C.purple },
  label: { color: C.text, fontSize: 14, fontWeight: "600" },
  field: { flexBasis: "46%", flexGrow: 1, gap: 6 },
  input: { borderWidth: 1, borderColor: C.border, borderRadius: 11, backgroundColor: C.card, minHeight: 48, paddingHorizontal: 11, color: C.text },
  error: { color: C.error, fontWeight: "700", fontSize: 14 },
});
