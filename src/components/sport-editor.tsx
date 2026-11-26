import { useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { SportProgram, TrainingSession } from "../app/sport";
import { DateCalendarField } from "./date-calendar-field";

const days = [null, "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"] as const;
const types = ["Musculation", "Running", "Yoga", "Pilates", "Repos", "Autre"] as const;
const runTypes = ["Endurance", "Qualité", "Tempo", "Récupération", "Sortie longue", "Course"];
function validDate(value: string) {
  const date = new Date(value + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

export function SportEditor({ initial, programs, busy, blocked, syncError, close, save }: {
  initial: SportProgram;
  programs: SportProgram[];
  busy: boolean;
  blocked: boolean;
  syncError: string;
  close: () => void;
  save: (program: SportProgram) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [dateField, setDateField] = useState<"startDate" | "endDate" | null>(null);
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [error, setError] = useState("");
  const session = draft.sessions.find((item) => item.id === expanded);

  function updateSession(patch: Partial<TrainingSession>) {
    setDraft((current) => ({
      ...current,
      sessions: current.sessions.map((item) => item.id === expanded ? { ...item, ...patch } : item),
    }));
  }

  function submit() {
    if (blocked) return;
    const next = {
      ...draft,
      name: draft.name.trim(),
      sessions: draft.sessions.map((item) => ({
        ...item, name: item.name.trim(),
        exercises: item.exercises.map((exercise) => ({
          ...exercise, name: exercise.name.trim(), sets: exercise.sets.trim(),
          reps: exercise.reps.trim(), load: exercise.load.trim(),
        })),
      })),
    };
    if (!next.name || !validDate(next.startDate) || !validDate(next.endDate) || next.startDate > next.endDate) {
      setError("Indique un nom et choisis une période valide.");
      return;
    }
    if (programs.some((item) => item.id !== next.id && item.startDate <= next.endDate && next.startDate <= item.endDate)) {
      setError("Cette période chevauche un autre programme.");
      return;
    }
    if (next.sessions.some((item) => !item.name || item.exercises.some((exercise) =>
      !exercise.name || !exercise.reps || !/^(?:[1-9]|1\d|20)$/.test(exercise.sets),
    ))) {
      setError("Chaque séance et exercice doit avoir un nom. Pour chaque exercice, indique 1 à 20 séries et une cible de répétitions.");
      return;
    }
    setError("");
    save(next);
  }

  function field(label: string, value: string, change: (text: string) => void) {
    return (
      <View style={styles.field}>
        <Text style={styles.muted}>{label}</Text>
        <TextInput accessibilityLabel={label} value={value} onChangeText={change}
          editable={!busy} style={styles.input} placeholderTextColor="#9896A8" />
      </View>
    );
  }
  function button(label: string, action: () => void, selected = false, disabled = busy) {
    return (
      <Pressable key={label} accessibilityRole="button" disabled={disabled} onPress={action}
        style={[styles.button, selected && styles.selected, disabled && styles.disabled]}>
        <Text style={styles.buttonText}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <Modal visible animationType="slide" onRequestClose={busy ? undefined : close}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          {button("Annuler", close)}
          {button(busy ? "En cours…" : "Enregistrer", submit, true, busy || blocked)}
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text accessibilityRole="header" style={styles.title}>Modifier le programme</Text>
          {!!(error || syncError) && <Text accessibilityRole="alert" style={styles.error}>{error || syncError}</Text>}
          {field("Nom du programme", draft.name, (name) => setDraft({ ...draft, name }))}
          <DateCalendarField label="Date de début" value={draft.startDate} today={today}
            open={dateField === "startDate"} disabled={busy}
            onToggle={() => setDateField((current) => current === "startDate" ? null : "startDate")}
            onChange={(startDate) => {
              setDraft((current) => ({
                ...current, startDate, endDate: current.endDate < startDate ? startDate : current.endDate,
              }));
              setDateField(null);
            }} />
          <DateCalendarField label="Date de fin" value={draft.endDate} today={today} minimum={draft.startDate}
            open={dateField === "endDate"} disabled={busy}
            onToggle={() => setDateField((current) => current === "endDate" ? null : "endDate")}
            onChange={(endDate) => {
              setDraft((current) => ({ ...current, endDate }));
              setDateField(null);
            }} />
          <Text style={styles.title}>Séances</Text>
          {draft.sessions.map((item) => (
            <Pressable key={item.id} accessibilityRole="button" onPress={() => setExpanded(item.id === expanded ? null : item.id)}
              style={[styles.button, item.id === expanded && styles.selected]}>
              <Text style={styles.buttonText}>{item.name || "Nouvelle séance"} · {item.day ?? "À planifier"}</Text>
            </Pressable>
          ))}
          {button("+ Ajouter une séance", () => {
            const id = Date.now();
            setDraft({ ...draft, sessions: [...draft.sessions, { id, name: "", day: "Lundi", type: "Musculation", exercises: [] }] });
            setExpanded(id);
          })}
          {session && (
            <View key={session.id} style={styles.card}>
              {field("Nom de la séance", session.name, (name) => updateSession({ name }))}
              <Text style={styles.muted}>Jour habituel</Text>
              <View style={styles.wrap}>{days.map((day) =>
                button(day ?? "À planifier", () => updateSession({ day }), day === session.day),
              )}</View>
              <Text style={styles.muted}>Type</Text>
              <View style={styles.wrap}>{types.map((type) =>
                button(type, () => updateSession({ type }), type === session.type),
              )}</View>
              {session.type === "Running" && (
                <View style={styles.wrap}>{runTypes.map((runType) =>
                  button(runType, () => updateSession({ runType }), runType === (session.runType ?? "Endurance")),
                )}</View>
              )}
              {session.type !== "Repos" && session.type !== "Running" && (
                <>
                  <Text style={styles.title}>Exercices</Text>
                  {session.exercises.map((exercise, index) => {
                    const change = (patch: Partial<typeof exercise>) => {
                      updateSession({ exercises: session.exercises.map((item) =>
                        item.id === exercise.id ? { ...item, ...patch } : item,
                      ) });
                    };
                    return (
                      <View key={exercise.id} style={styles.card}>
                        {field("Exercice " + (index + 1), exercise.name, (name) => change({ name }))}
                        {field("Séries", exercise.sets, (sets) => change({ sets }))}
                        {field("Répétitions (ex. 8-12)", exercise.reps, (reps) => change({ reps }))}
                        {field("Charge", exercise.load, (load) => change({ load }))}
                        <View style={styles.wrap}>
                          <Text style={styles.muted}>Échec musculaire prévu</Text>
                          <Switch accessibilityLabel="Échec musculaire prévu" value={exercise.failurePlanned === true}
                            disabled={busy} onValueChange={(failurePlanned) => change({ failurePlanned })} />
                        </View>
                        {button("Retirer l’exercice", () => updateSession({
                          exercises: session.exercises.filter((item) => item.id !== exercise.id),
                        }))}
                      </View>
                    );
                  })}
                  {button("+ Ajouter un exercice", () => updateSession({ exercises: [
                    ...session.exercises, { id: Date.now(), name: "", sets: "3", reps: "8-12", load: "" },
                  ] }))}
                </>
              )}
              {button("Retirer cette séance", () => {
                Alert.alert("Retirer cette séance ?", "Les entraînements déjà enregistrés restent dans l’historique.", [
                  { text: "Annuler", style: "cancel" },
                  { text: "Retirer", style: "destructive", onPress: () => {
                    setDraft((current) => ({ ...current, sessions: current.sessions.filter((item) => item.id !== session.id) }));
                    setExpanded(null);
                  } },
                ]);
              })}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#09090F" },
  header: { flexDirection: "row", justifyContent: "space-between", padding: 16 },
  content: { padding: 16, gap: 12, paddingBottom: 36 },
  title: { color: "#F8F7FC", fontSize: 21, fontWeight: "800" },
  muted: { color: "#B6B4C5", fontSize: 14 },
  error: { color: "#FF8E9A", fontSize: 14 },
  field: { gap: 6 },
  card: { gap: 10, padding: 12, borderWidth: 1, borderColor: "#343442", borderRadius: 13 },
  input: { color: "#F8F7FC", backgroundColor: "#14141E", borderRadius: 9, padding: 12 },
  wrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  button: { minHeight: 44, justifyContent: "center", padding: 10, borderRadius: 9, backgroundColor: "#222231" },
  selected: { backgroundColor: "#513780" },
  disabled: { opacity: 0.5 },
  buttonText: { color: "#F8F7FC", fontWeight: "700" },
});
