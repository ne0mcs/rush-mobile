import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { DateCalendarField } from "./date-calendar-field";

const categories = {
  sport: { label: "Sport", color: "#80E6B3" },
  finances: { label: "Finances", color: "#FFD089" },
  projet: { label: "Projet", color: "#9CBCFF" },
  sante: { label: "Santé", color: "#FFA3B4" },
  personnel: { label: "Personnel", color: "#CBB4FF" },
};
type Category = keyof typeof categories;
type Status = "active" | "completed" | "abandoned";
type Filter = Status | "all";
const filters: { key: Filter; label: string }[] = [
  { key: "active", label: "Actifs" }, { key: "completed", label: "Terminés" }, { key: "abandoned", label: "Abandonnés" }, { key: "all", label: "Tous" },
];
const statusLabels: Record<Status, string> = { active: "Actif", completed: "Terminé", abandoned: "Abandonné" };
const fields = "id,title,description,category,status,progress,start_value,current_value,target_value,unit,target_date,next_action,updated_at";
type Goal = {
  id: string; title: string; description: string; category: Category; status: Status; progress: number;
  start_value: number | null; current_value: number | null; target_value: number | null; unit: string;
  target_date: string | null; next_action: string; updated_at: string;
};
type Draft = {
  title: string; description: string; category: Category; date: string; action: string;
  tracking: boolean; start: string; current: string; target: string; unit: string;
};
type Editor = { kind: "edit"; original?: Goal; draft: Draft } | { kind: "progress"; original: Goal; current: string };
const colors = { bg: "#09090F", card: "#14141E", input: "#101019", edge: "#2D293B", text: "#F8F7FC",
  muted: "#ADA9BF", accent: "#CBB4FF", tint: "#28203D", green: "#80E6B3", error: "#FF9EAF" };
const day = new Intl.DateTimeFormat("fr-CH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const swissDay = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Zurich" });
const number = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 2 });
const valueFields = [ ["start", "Départ"], ["current", "Actuel"], ["target", "Cible"] ] as const;

function todayKey() {
  const parts = swissDay.formatToParts(new Date());
  return ["year", "month", "day"].map(key => parts.find(p => p.type === key)?.value).join("-");
}
function numeric(raw: string) {
  const text = raw.trim().replace(/[’'\u00a0\u202f ]/g, "").replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}
function donePercent(start: number, current: number, target: number) {
  const increasing = target > start;
  if (increasing ? current >= target : current <= target) return 100;
  if (increasing ? current <= start : current >= start) return 0;
  const distance = target - start;
  const fraction = Number.isFinite(distance)
    ? (current - start) / distance
    : (current / 2 - start / 2) / (target / 2 - start / 2);
  return Math.min(99, Math.round(fraction * 100));
}
function measure(goal: Goal) {
  const { start_value: start, current_value: current, target_value: target } = goal;
  return start !== null && current !== null && target !== null && start !== target ? { start, current, target } : null;
}
function draftOf(original?: Goal): Draft {
  return {
    title: original?.title ?? "", description: original?.description ?? "", category: original?.category ?? "personnel",
    date: original?.target_date ?? "", action: original?.next_action ?? "", tracking: original ? measure(original) !== null : false,
    start: String(original?.start_value ?? ""), current: String(original?.current_value ?? ""),
    target: String(original?.target_value ?? ""), unit: original?.unit ?? "",
  };
}
function formatNumber(value: number, unit: string) {
  return unit ? `${number.format(value)} ${unit}` : number.format(value);
}
async function loadGoals(owner: string) {
  const rows: Goal[] = [];
  const size = 200;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await supabase.from("goals").select(fields).eq("user_id", owner)
      .order("created_at", { ascending: false }).order("id").range(offset, offset + size - 1);
    if (error) throw error;
    const page = (data ?? []) as Goal[];
    rows.push(...page);
    if (page.length < size) return rows;
  }
}

export function RushGoals({ owner }: { owner: string }) {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [filter, setFilter] = useState<Filter>("active");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const locked = useRef(false);

  useEffect(() => {
    let mounted = true;
    void loadGoals(owner).then(rows => { if (mounted) setGoals(rows); })
      .catch(() => { if (mounted) setError("Impossible de charger tes objectifs."); });
    return () => { mounted = false; };
  }, [owner]);

  async function run(action: () => Promise<void>, failure: string, insideEditor = false) {
    if (locked.current) return;
    locked.current = true;
    setWorking(true);
    setError("");
    setFormError("");
    setNotice("");
    try { await action(); }
    catch { (insideEditor ? setFormError : setError)(failure); }
    finally { locked.current = false; setWorking(false); }
  }

  function open(original?: Goal, quick = false) {
    if (locked.current) return;
    setDateOpen(false);
    setFormError("");
    setEditor(quick && original ? { kind: "progress", original, current: String(original.current_value ?? "") }
      : { kind: "edit", original, draft: draftOf(original) });
  }

  function changeDraft(patch: Partial<Draft>) {
    setEditor(current => current?.kind === "edit" ? { ...current, draft: { ...current.draft, ...patch } } : current);
  }

  async function write(values: Partial<Goal>, original?: Goal) {
    const table = supabase.from("goals");
    const query = original
      ? table.update(values).eq("id", original.id).eq("user_id", owner).eq("updated_at", original.updated_at)
      : table.insert({ ...values, user_id: owner });
    const { data, error: problem } = await query.select(fields).single();
    if (problem || !data) throw problem ?? new Error("Écriture non confirmée");
    const saved = data as Goal;
    setGoals(list => original ? (list ?? []).map(item => item.id === saved.id ? saved : item) : [saved, ...(list ?? [])]);
    if (filter !== "all") setFilter(saved.status);
    setEditor(null);
    setNotice(saved.status === "completed" && original?.status !== "completed" ? "Objectif terminé." : "Objectif enregistré.");
  }

  function save() {
    if (!editor || locked.current) return;
    const { original } = editor;
    if (editor.kind === "progress") {
      const metric = measure(editor.original);
      const value = numeric(editor.current);
      if (!metric || value === null) {
        setFormError("Renseigne une valeur actuelle valide.");
        return;
      }
      const progress = donePercent(metric.start, value, metric.target);
      void run(() => write({ current_value: value, progress, status: progress === 100 ? "completed" : "active" }, original),
        "Impossible d’enregistrer cette valeur. Ferme le formulaire puis actualise si l’objectif a changé sur un autre appareil.", true);
      return;
    }

    const draft = editor.draft;
    const title = draft.title.trim();
    if (!title) {
      setFormError("Donne un nom à ton objectif.");
      return;
    }
    const start = draft.tracking ? numeric(draft.start) : null;
    const current = draft.tracking ? numeric(draft.current) : null;
    const target = draft.tracking ? numeric(draft.target) : null;
    if (draft.tracking && (start === null || current === null || target === null || start === target)) {
      setFormError("Renseigne les trois valeurs avec un départ et une cible différents.");
      return;
    }
    const sameValues = original && start === original.start_value && current === original.current_value && target === original.target_value;
    const progress = sameValues ? original.progress : start !== null && current !== null && target !== null
      ? donePercent(start, current, target) : original?.progress ?? 0;
    const status: Status = progress === 100 ? "completed" : original?.status === "abandoned" ? "abandoned" : "active";
    void run(() => write({
      title, category: draft.category, description: draft.description.trim(), next_action: draft.action.trim(),
      target_date: draft.date || null, start_value: start, current_value: current, target_value: target,
      unit: draft.tracking ? draft.unit.trim() : "", status, progress,
    }, original), "Impossible d’enregistrer cet objectif. Si tu l’as modifié ailleurs, ferme le formulaire puis actualise.", true);
  }

  function changeStatus(goal: Goal, status: Status) {
    // Même transition que sur le web quand un objectif à 100 % est réactivé.
    const progress = status === "completed" ? 100 : goal.progress === 100 ? 90 : goal.progress;
    void run(() => write({ status, progress }, goal), "Impossible de modifier le statut. Actualise tes objectifs.");
  }

  function remove(goal: Goal) {
    Alert.alert("Supprimer cet objectif ?", `« ${goal.title} » sera supprimé définitivement.`, [
      { text: "Annuler", style: "cancel" },
      { text: "Supprimer", style: "destructive", onPress: () => void run(async () => {
        const { error: problem } = await supabase.from("goals").delete().eq("id", goal.id)
          .eq("user_id", owner).eq("updated_at", goal.updated_at).select("id").single();
        if (problem) throw problem;
        setGoals(list => list?.filter(item => item.id !== goal.id) ?? []);
        setEditor(null);
        setNotice("Objectif supprimé.");
      }, "Impossible de supprimer cet objectif. Si tu l’as modifié ailleurs, ferme le formulaire puis actualise.", true) },
    ]);
  }

  const active = goals?.filter(goal => goal.status === "active") ?? [];
  const completed = goals?.filter(goal => goal.status === "completed").length ?? 0;
  const average = active.length ? Math.round(active.reduce((sum, goal) => sum + goal.progress, 0) / active.length) : 0;
  const items = goals?.filter(goal => filter === "all" || goal.status === filter) ?? [];
  const today = todayKey();
  const draft = editor?.kind === "edit" ? editor.draft : null;
  const metric = editor?.kind === "progress" ? measure(editor.original) : null;
  const preview = editor?.kind === "progress" ? numeric(editor.current) : null;

  return (
    <View style={s.stack}>
      <View style={s.header}>
        <Text accessibilityRole="header" style={s.heading}>Mes objectifs</Text>
        <Button label="+ Nouveau" primary disabled={working || !goals} onPress={() => open()} />
      </View>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      {!!notice && <Text accessibilityLiveRegion="polite" style={s.success}>{notice}</Text>}
      {!goals && !error && <ActivityIndicator color={colors.accent} />}
      {goals && <>
        <View style={s.stats}>
          <Stat label="Actifs" value={String(active.length)} />
          <Stat label="Progrès moyen" value={`${average} %`} />
          <Stat label="Terminés" value={String(completed)} green />
        </View>
        <View style={s.wrap}>
          {filters.map(item => <Button key={item.key} label={item.label} selected={filter === item.key} disabled={working} onPress={() => setFilter(item.key)} />)}
        </View>
        {!items.length && <View style={s.card}>
          <Text style={s.title}>{goals.length ? "Aucun objectif ici" : "Ton premier objectif"}</Text>
          <Text style={s.muted}>{goals.length ? "Choisis un autre filtre pour voir tes objectifs." : "Donne-lui un nom et indique ta prochaine action."}</Text>
        </View>}
        {items.map(goal => {
          const cat = categories[goal.category];
          const tracking = measure(goal);
          const overdue = goal.status === "active" && !!goal.target_date && goal.target_date < today;
          return (
            <View key={goal.id} style={s.card}>
              <View style={s.header}>
                <View style={s.wrap}>
                  <Text style={[s.tag, { color: cat.color, backgroundColor: cat.color + "18" }]}>{cat.label}</Text>
                  <Text style={[s.tag, goal.status === "completed" && s.success]}>{statusLabels[goal.status]}</Text>
                </View>
                <Button label="Modifier" disabled={working} onPress={() => open(goal)} />
              </View>
              <Text accessibilityRole="header" style={s.title}>{goal.title}</Text>
              {!!goal.description && <Text style={s.muted}>{goal.description}</Text>}
              <Progress value={goal.progress} color={cat.color} />
              {tracking && <View style={s.stats}>
                {valueFields.map(([key, label]) => <Stat key={key} value={formatNumber(tracking[key], goal.unit)} label={label} />)}
              </View>}
              {goal.target_date && <Text style={overdue ? s.error : s.muted}>
                {overdue ? "Échéance dépassée · " : "Échéance · "}{day.format(new Date(goal.target_date + "T12:00:00Z"))}
              </Text>}
              {!!goal.next_action && goal.status === "active" && <View style={s.next}>
                <Text style={s.success}>Prochaine action</Text>
                <Text style={s.label}>{goal.next_action}</Text>
              </View>}
              <View style={s.wrap}>
                {goal.status === "active" ? <>
                  {tracking && <Button label="Mettre à jour" primary disabled={working} onPress={() => open(goal, true)} />}
                  <Button label="Terminer" disabled={working} onPress={() => changeStatus(goal, "completed")} />
                  <Button label="Abandonner" disabled={working} onPress={() => changeStatus(goal, "abandoned")} />
                </> : <Button label="Réactiver" disabled={working} onPress={() => changeStatus(goal, "active")} />}
              </View>
            </View>
          );
        })}
      </>}
      {(goals || error) && <Button label={goals ? "Actualiser" : "Réessayer"} disabled={working}
        onPress={() => void run(async () => setGoals(await loadGoals(owner)), "Impossible de charger tes objectifs.")} />}
      {editor && <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!working) setEditor(null); }}>
        <SafeAreaView style={s.sheet}>
          <View style={s.sheetHead}>
            <Text accessibilityRole="header" style={[s.title, s.flex]}>{editor.kind === "progress" ? "Mettre à jour" : editor.original ? "Modifier l’objectif" : "Nouvel objectif"}</Text>
            <Button label="Fermer" disabled={working} onPress={() => setEditor(null)} />
          </View>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.flex}>
            <ScrollView contentContainerStyle={s.sheetContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
              {draft && <>
                <Input label="Nom de l’objectif" value={draft.title} maxLength={120} placeholder="Ex. Rembourser 5 000 CHF" disabled={working}
                  onChange={title => changeDraft({ title })} />
                <Text style={s.label}>Catégorie</Text>
                <View style={s.wrap}>
                  {(Object.keys(categories) as Category[]).map(key => <Button key={key} label={categories[key].label}
                    selected={draft.category === key} disabled={working} onPress={() => changeDraft({ category: key })} />)}
                </View>
                <Input label="Description" value={draft.description} multiline placeholder="Facultatif" disabled={working} onChange={description => changeDraft({ description })} />
                <DateCalendarField label="Échéance" value={draft.date} today={today} open={dateOpen} disabled={working}
                  onToggle={() => setDateOpen(!dateOpen)} onChange={date => { changeDraft({ date }); setDateOpen(false); }} />
                {!!draft.date && <Button label="Retirer l’échéance" disabled={working} onPress={() => { changeDraft({ date: "" }); setDateOpen(false); }} />}
                <View style={s.trackOptions}>
                  <View style={s.header}>
                    <Text style={[s.label, s.flex]}>Suivi chiffré</Text>
                    <Button label={draft.tracking ? "Activé" : "Activer"} selected={draft.tracking} disabled={working} onPress={() => changeDraft({ tracking: !draft.tracking })} />
                  </View>
                  {draft.tracking && <>
                    <View style={s.valueInputs}>{valueFields.map(([key, label]) => <Input key={key} label={label} value={draft[key]}
                      placeholder="0" decimal disabled={working} onChange={value => changeDraft({ [key]: value })} />)}</View>
                    <Input label="Unité" value={draft.unit} maxLength={20} placeholder="kg, CHF, km…" disabled={working} onChange={unit => changeDraft({ unit })} />
                  </>}
                </View>
                <Input label="Prochaine action" value={draft.action} placeholder="Une action concrète" disabled={working} onChange={action => changeDraft({ action })} />
              </>}
              {editor.kind === "progress" && <>
                <Text style={s.title}>{editor.original.title}</Text>
                <Input label="Valeur actuelle" value={editor.current} disabled={working} decimal placeholder="0" autoFocus
                  onChange={current => setEditor(form => form?.kind === "progress" ? { ...form, current } : form)} />
                {metric && <View style={s.card}>
                  <Text style={s.muted}>Cible · {formatNumber(metric.target, editor.original.unit)}</Text>
                  <Progress value={preview === null ? editor.original.progress : donePercent(metric.start, preview, metric.target)}
                    color={categories[editor.original.category].color} />
                </View>}
              </>}
              {!!formError && <Text accessibilityRole="alert" style={s.error}>{formError}</Text>}
              <Button label={working ? "En cours…" : "Enregistrer"} primary disabled={working} onPress={save} />
              {editor.kind === "edit" && editor.original && <Button label="Supprimer l’objectif" danger disabled={working}
                onPress={() => { if (editor.original) remove(editor.original); }} />}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>}
    </View>
  );
}

function Button({ label, primary, selected, danger, disabled, onPress }: {
  label: string; primary?: boolean; selected?: boolean; danger?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, selected && s.selected, primary && s.primary, danger && s.destructive, (pressed || disabled) && s.dim]}>
    <Text style={[s.buttonText, primary && s.primaryText, danger && s.error]}>{label}</Text>
  </Pressable>;
}

function Progress({ value, color }: { value: number; color: string }) {
  return <View accessible accessibilityRole="progressbar" accessibilityLabel="Progression" accessibilityValue={{ min: 0, now: value, max: 100 }} style={s.progress}>
    <Text style={[s.percent, { color }]}>{value} %</Text>
    <View style={s.track}><View style={[s.fill, { backgroundColor: color, width: `${value}%` }]} /></View>
  </View>;
}

function Stat({ label, value, green }: { label: string; value: string; green?: boolean }) {
  return <View style={s.stat}>
    <Text style={s.muted}>{label}</Text>
    <Text style={[s.statValue, green && s.success]} numberOfLines={2}>{value}</Text>
  </View>;
}

function Input({ label, value, placeholder, disabled, onChange, decimal, multiline, maxLength, autoFocus }: {
  label: string; value: string; placeholder: string; disabled: boolean; onChange: (value: string) => void;
  decimal?: boolean; multiline?: boolean; maxLength?: number; autoFocus?: boolean;
}) {
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} editable={!disabled} value={value} placeholder={placeholder} placeholderTextColor={colors.muted}
      onChangeText={onChange} autoFocus={autoFocus} maxLength={maxLength} keyboardType={decimal ? "numbers-and-punctuation" : "default"} multiline={multiline}
      style={[s.input, multiline && s.multiline]} />
  </View>;
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  header: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 7 },
  heading: { color: colors.text, fontSize: 28, fontWeight: "800", letterSpacing: -0.6 },
  title: { color: colors.text, fontSize: 20, fontWeight: "800" },
  label: { color: colors.text, fontSize: 15, fontWeight: "700" },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  flex: { flex: 1 },
  stats: { flexDirection: "row", gap: 6 },
  stat: { flex: 1, minWidth: 0, borderRadius: 13, backgroundColor: colors.input, padding: 8, gap: 4 },
  statValue: { color: colors.text, fontWeight: "800", fontSize: 16, fontVariant: ["tabular-nums"] },
  wrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flexShrink: 1 },
  card: { borderWidth: 1, borderColor: colors.edge, backgroundColor: colors.card, borderRadius: 18, padding: 14, gap: 10 },
  tag: { color: colors.muted, fontSize: 12, fontWeight: "700", paddingHorizontal: 9, paddingVertical: 5, backgroundColor: colors.input, borderRadius: 10, overflow: "hidden" },
  progress: { gap: 6 },
  percent: { fontVariant: ["tabular-nums"], fontWeight: "800", fontSize: 22 },
  track: { backgroundColor: colors.edge, borderRadius: 9, height: 7, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 9 },
  next: { backgroundColor: "#162822", padding: 11, borderRadius: 12, gap: 3 },
  error: { color: colors.error, fontSize: 14, lineHeight: 19 },
  success: { color: colors.green, fontWeight: "700" },
  button: { borderWidth: 1, borderColor: colors.edge, minHeight: 44, paddingHorizontal: 10, paddingVertical: 8, justifyContent: "center", alignItems: "center", borderRadius: 11 },
  buttonText: { color: colors.accent, fontWeight: "700", fontSize: 14, textAlign: "center" },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  primaryText: { color: "#190F2C" },
  selected: { backgroundColor: colors.tint, borderColor: colors.accent },
  destructive: { borderColor: "#603844" },
  dim: { opacity: 0.55 },
  sheet: { backgroundColor: colors.bg, flex: 1 },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 8, padding: 16, borderBottomWidth: 1, borderBottomColor: colors.edge },
  sheetContent: { padding: 18, paddingBottom: 28, gap: 13 },
  field: { gap: 5, minWidth: 0 },
  input: { backgroundColor: colors.input, borderWidth: 1, borderColor: colors.edge, color: colors.text, fontSize: 16, borderRadius: 10, minHeight: 46, padding: 10 },
  multiline: { minHeight: 78, textAlignVertical: "top" },
  trackOptions: { padding: 12, borderRadius: 12, borderColor: colors.edge, borderWidth: 1, gap: 9 },
  valueInputs: { gap: 9 },
});
