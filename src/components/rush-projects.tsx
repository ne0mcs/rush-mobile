import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { DateCalendarField } from "./date-calendar-field";

const statusLabels = { active: "Actif", idea: "Idée", paused: "En pause", completed: "Terminé", archived: "Archivé" };
const priorityLabels = { low: "Basse", medium: "Normale", high: "Haute" };
type Status = keyof typeof statusLabels;
type Priority = keyof typeof priorityLabels;
type Project = {
  id: string; name: string; description: string; status: Status; priority: Priority;
  color: string; start_date: string | null; due_date: string | null; updated_at: string;
};
type Task = {
  id: string; project_id: string; title: string; description: string; due_date: string | null;
  completed: boolean; is_next_action: boolean; position: number; created_at: string;
};
type Editor =
  | { kind: "project"; row?: Project; name: string; description: string; status: Status; priority: Priority; color: string; start: string; due: string }
  | { kind: "task"; row?: Task; projectId: string; name: string; description: string; due: string; pin: boolean };

const c = { bg: "#09090F", surface: "#14141E", input: "#101019", edge: "#2D293B", white: "#F8F7FC",
  muted: "#ADA9BF", accent: "#CBB4FF", purple: "#2C2242", green: "#80E6B3", greenTint: "#152A24",
  greenEdge: "#285442", red: "#FF9BAC", amber: "#FFD089" };
const colors = [
  { value: "#62e6a7", name: "Vert" }, { value: "#60a5fa", name: "Bleu" }, { value: "#a78bfa", name: "Violet" },
  { value: "#f59e0b", name: "Orange" }, { value: "#fb7185", name: "Rose" }, { value: "#22d3ee", name: "Turquoise" },
];
const statuses = Object.keys(statusLabels) as Status[];
const priorities = Object.keys(priorityLabels) as Priority[];
const swissDate = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Zurich" });
const shortDate = new Intl.DateTimeFormat("fr-CH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function todayKey() {
  const parts = swissDate.formatToParts(new Date());
  return ["year", "month", "day"].map(key => parts.find(p => p.type === key)?.value).join("-");
}
function formatDate(date: string) {
  return shortDate.format(new Date(date + "T12:00:00Z"));
}
function projectColor(project: Project) {
  return /^#[0-9a-f]{6}$/i.test(project.color) ? project.color : c.accent;
}
function progress(tasks: Task[]) {
  const done = tasks.filter(task => task.completed).length;
  return { done, percent: tasks.length ? Math.round(done / tasks.length * 100) : 0 };
}
type Page<T> = { data: T[] | null; error: unknown };
async function allRows<T>(fetch: (from: number, to: number) => PromiseLike<Page<T>>) {
  const rows: T[] = [];
  const size = 200;
  for (let from = 0; ; from += size) {
    const { data, error } = await fetch(from, from + size - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < size) return rows;
  }
}

export function RushProjects({ owner, scrollToTop }: { owner: string; scrollToTop: () => void }) {
  const [data, setData] = useState<{ projects: Project[]; tasks: Task[] } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [openDate, setOpenDate] = useState<"start" | "due" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const locked = useRef(false);
  const today = todayKey();

  const read = useCallback(async () => {
    const [projects, tasks] = await Promise.all([
      allRows<Project>((from, to) => supabase.from("projects").select("id,name,description,status,priority,color,start_date,due_date,updated_at")
        .eq("user_id", owner).order("updated_at", { ascending: false }).order("id").range(from, to)),
      allRows<Task>((from, to) => supabase.from("project_tasks").select("id,project_id,title,description,due_date,completed,is_next_action,position,created_at")
        .eq("user_id", owner).order("position").order("created_at").order("id").range(from, to)),
    ]);
    return { projects, tasks };
  }, [owner]);

  useEffect(() => {
    let active = true;
    void read().then(result => { if (active) setData(result); })
      .catch(() => { if (active) setError("Impossible de charger tes projets."); });
    return () => { active = false; };
  }, [read]);

  async function refresh() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try { setData(await read()); }
    catch { setError("Impossible de charger tes projets."); }
    finally { locked.current = false; setBusy(false); }
  }

  async function mutate(action: () => Promise<void>, message: string, fromEditor = false) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setFormError("");
    try {
      try { await action(); }
      catch {
        if (fromEditor) setFormError(message);
        else setError(message);
      }
      try { setData(await read()); }
      catch { setError("La liste n’a pas pu être actualisée. Réessaie de la charger."); }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const tasks = data?.tasks ?? [];
  const projects = [...(data?.projects ?? [])].sort((a, b) => statuses.indexOf(a.status) - statuses.indexOf(b.status));
  const project = projects.find(row => row.id === selectedId);
  const projectTasks = tasks.filter(row => row.project_id === project?.id);
  const nextTask = projectTasks.find(task => task.is_next_action && !task.completed);
  const remaining = projectTasks.filter(task => !task.completed);
  const completed = projectTasks.filter(task => task.completed);
  const stats = progress(projectTasks);

  function openProject(row?: Project) {
    setOpenDate(null);
    setFormError("");
    setEditor({ kind: "project", row, name: row?.name ?? "", description: row?.description ?? "",
      status: row?.status ?? "active", priority: row?.priority ?? "medium", color: row?.color ?? colors[0].value,
      start: row?.start_date ?? "", due: row?.due_date ?? "" });
  }

  function openTask(projectId: string, row?: Task) {
    setOpenDate(null);
    setFormError("");
    setEditor({ kind: "task", row, projectId, name: row?.title ?? "", description: row?.description ?? "",
      due: row?.due_date ?? "", pin: !row?.completed && !!row?.is_next_action });
  }

  function openDetails(id: string | null) {
    setSelectedId(id);
    scrollToTop();
  }

  function taskQuery(projectId: string) {
    return supabase.from("project_tasks").update({ is_next_action: false })
      .eq("user_id", owner).eq("project_id", projectId);
  }

  async function setNext(projectId: string, id: string, pin: boolean) {
    if (!pin) {
      const result = await taskQuery(projectId).eq("id", id).select("id").single();
      if (result.error) throw result.error;
      return;
    }
    const clear = await taskQuery(projectId).neq("id", id).eq("is_next_action", true).eq("completed", false).select("id,updated_at");
    if (clear.error) throw clear.error;
    try {
      const result = await supabase.from("project_tasks").update({ is_next_action: true })
        .eq("id", id).eq("project_id", projectId).eq("user_id", owner).eq("completed", false).select("id").single();
      if (result.error) throw result.error;
    } catch (error) {
      const previous = clear.data?.[0];
      if (previous) {
        await supabase.from("project_tasks").update({ is_next_action: true })
          .eq("id", previous.id).eq("project_id", projectId).eq("user_id", owner)
          .eq("completed", false).eq("updated_at", previous.updated_at);
      }
      throw error;
    }
  }

  function save() {
    if (!editor || locked.current) return;
    const draft = editor;
    const name = draft.name.trim();
    if (!name) {
      setFormError(draft.kind === "project" ? "Indique le nom du projet." : "Indique le titre de la tâche.");
      return;
    }
    if (draft.kind === "project" && draft.start && draft.due && draft.due < draft.start) {
      setFormError("La date cible doit être égale ou postérieure à la date de début.");
      return;
    }
    void mutate(async () => {
      if (draft.kind === "project") {
        const values = { name, description: draft.description.trim(), priority: draft.priority, color: draft.color,
          status: draft.status, start_date: draft.start || null, due_date: draft.due || null };
        const result = await (draft.row
          ? supabase.from("projects").update(values).eq("user_id", owner).eq("id", draft.row.id)
          : supabase.from("projects").insert({ ...values, user_id: owner })).select("id").single();
        if (result.error) throw result.error;
        openDetails(result.data.id);
      } else {
        const values = { title: name, description: draft.description.trim(), due_date: draft.due || null,
          ...(!draft.row || (draft.row.is_next_action && !draft.pin) ? { is_next_action: false } : {}) };
        const position = tasks.reduce((highest, row) => row.project_id === draft.projectId ? Math.max(highest, row.position) : highest, -1) + 1;
        const result = await (draft.row
          ? supabase.from("project_tasks").update(values).eq("user_id", owner).eq("project_id", draft.projectId).eq("id", draft.row.id)
          : supabase.from("project_tasks").insert({ ...values, user_id: owner, project_id: draft.projectId, position })).select("id").single();
        if (result.error) throw result.error;
        if (draft.pin && !draft.row?.completed && !draft.row?.is_next_action) {
          try { await setNext(draft.projectId, result.data.id, true); }
          catch { setError("Tâche enregistrée. Réessaie de la définir comme prochaine action."); }
        }
      }
      setEditor(null);
    }, draft.kind === "project" ? "Impossible d’enregistrer le projet." : "Impossible d’enregistrer la tâche.", true);
  }

  function toggleTask(task: Task) {
    void mutate(async () => {
      const result = await supabase.from("project_tasks").update({ completed: !task.completed, is_next_action: false })
        .eq("user_id", owner).eq("project_id", task.project_id).eq("id", task.id).eq("completed", task.completed).select("id").single();
      if (result.error) throw result.error;
    }, "Impossible de modifier la tâche.");
  }

  function remove(draft: Editor) {
    if (locked.current || !draft.row) return;
    const name = draft.kind === "project" ? draft.row.name : draft.row.title;
    Alert.alert(draft.kind === "project" ? "Supprimer ce projet ?" : "Supprimer cette tâche ?",
      draft.kind === "project" ? `« ${name} » et ses tâches seront supprimés.` : `« ${name} » sera supprimée.`, [
        { text: "Annuler", style: "cancel" },
        { text: "Supprimer", style: "destructive", onPress: () => void mutate(async () => {
          if (!draft.row) return;
          const result = await (draft.kind === "project"
            ? supabase.from("projects").delete().eq("user_id", owner).eq("id", draft.row.id)
            : supabase.from("project_tasks").delete().eq("user_id", owner).eq("project_id", draft.projectId).eq("id", draft.row.id))
            .select("id").single();
          if (result.error) throw result.error;
          setEditor(null);
          if (draft.kind === "project") openDetails(null);
        }, "Impossible de supprimer cet élément.", true) },
      ]);
  }

  function taskRow(task: Task) {
    const pinned = task.is_next_action && !task.completed;
    return (
      <View key={task.id} style={s.task}>
        <Pressable accessibilityRole="checkbox" accessibilityLabel={task.title} accessibilityState={{ checked: task.completed, disabled: busy }}
          onPress={() => toggleTask(task)} disabled={busy} style={s.iconButton}>
          <View style={[s.checkbox, task.completed && s.checked]}>{task.completed && <Text style={s.checkedText}>✓</Text>}</View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Modifier ${task.title}`} disabled={busy}
          onPress={() => openTask(task.project_id, task)} style={s.taskBody}>
          <Text style={[s.rowTitle, task.completed && s.completedTitle]}>{task.title}</Text>
          {!!task.description && <Text numberOfLines={2} style={s.muted}>{task.description}</Text>}
          {task.due_date && <Text style={[s.muted, !task.completed && task.due_date < today && s.danger]}>{formatDate(task.due_date)}</Text>}
        </Pressable>
        {!task.completed && <Pressable accessibilityRole="button" accessibilityLabel={pinned ? "Retirer la prochaine action" : "Définir comme prochaine action"}
          accessibilityState={{ selected: pinned, disabled: busy }} disabled={busy} style={s.iconButton}
          onPress={() => void mutate(() => setNext(task.project_id, task.id, !pinned), "Impossible de modifier la prochaine action.")}>
          <Text style={[s.pin, pinned && s.green]}>{pinned ? "★" : "☆"}</Text>
        </Pressable>}
      </View>
    );
  }

  return (
    <View style={s.stack}>
      {!!error && <View style={s.notice}><Text style={s.danger}>{error}</Text><Action label="Actualiser" disabled={busy} onPress={() => void refresh()} /></View>}
      {!data && !error && <ActivityIndicator color={c.accent} />}
      {!!data && !project && (
        <>
          <View style={s.heading}>
            <View style={s.grow}>
              <Text accessibilityRole="header" style={s.title}>Mes projets</Text>
              <Text style={s.muted}>{projects.filter(row => row.status === "active").length} en cours · {projects.length} au total</Text>
            </View>
            <Action label="+ Nouveau" primary disabled={busy} onPress={() => openProject()} />
          </View>
          {projects.length === 0 && (
            <View style={s.card}>
              <Text style={s.subtitle}>Aucun projet</Text>
              <Text style={s.muted}>Crée ton premier projet, puis ajoute une tâche pour commencer.</Text>
            </View>
          )}
          {projects.map(row => {
            const related = tasks.filter(task => task.project_id === row.id);
            const { done, percent } = progress(related);
            const next = related.find(task => task.is_next_action && !task.completed);
            return (
              <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={`${row.name}, ${statusLabels[row.status]}, ${percent} %`}
                onPress={() => openDetails(row.id)} style={({ pressed }) => [s.card, pressed && s.pressed]}>
                <View style={s.heading}>
                  <View style={[s.mark, { backgroundColor: projectColor(row) + "22" }]}>
                    <View style={[s.dot, { backgroundColor: projectColor(row) }]} />
                  </View>
                  <View style={s.grow}>
                    <Text style={s.rowTitle}>{row.name}</Text>
                    <Text style={s.muted}>{statusLabels[row.status]} · {done}/{related.length} tâches</Text>
                  </View>
                  <Text style={[s.number, { color: projectColor(row) }]}>{percent} %</Text>
                  <Text style={s.chevron}>›</Text>
                </View>
                <Progress percent={percent} color={projectColor(row)} />
                {next && <Text numberOfLines={2} style={s.muted}>À suivre · <Text style={s.green}>{next.title}</Text></Text>}
              </Pressable>
            );
          })}
          {projects.length > 0 && !error && <Action label={busy ? "Actualisation…" : "Actualiser"} disabled={busy} onPress={() => void refresh()} />}
        </>
      )}
      {project && (
        <>
          <View style={s.heading}>
            <View style={s.grow}><Action label="‹ Mes projets" onPress={() => openDetails(null)} /></View>
            <Action label="Modifier" disabled={busy} onPress={() => openProject(project)} />
          </View>
          <View style={[s.card, s.hero]}>
            <View style={s.tags}>
              <Text style={[s.tag, { color: projectColor(project) }]}>{statusLabels[project.status]}</Text>
              <Text style={[s.tag, project.priority === "high" && s.amber]}>Priorité {priorityLabels[project.priority].toLowerCase()}</Text>
            </View>
            <Text accessibilityRole="header" style={s.title}>{project.name}</Text>
            {!!project.description && <Text style={s.description}>{project.description}</Text>}
            <View style={s.heading}>
              <Text style={[s.bigNumber, { color: projectColor(project) }]}>{stats.percent} %</Text>
              <Text style={[s.muted, s.right]}>{stats.done}/{projectTasks.length} tâches terminées</Text>
            </View>
            <Progress percent={stats.percent} color={projectColor(project)} />
            {(project.start_date || project.due_date) && <View style={s.dates}>
              {project.start_date && <Text style={s.muted}>Début · {formatDate(project.start_date)}</Text>}
              {project.due_date && <Text style={[s.muted, project.due_date < today &&
                project.status !== "completed" && project.status !== "archived" && s.danger]}>Échéance · {formatDate(project.due_date)}</Text>}
            </View>}
          </View>
          <View style={[s.card, nextTask && s.nextCard]}>
            <Text style={s.eyebrow}>Prochaine action</Text>
            {nextTask ? (
              <>
                <Text style={s.subtitle}>{nextTask.title}</Text>
                {nextTask.due_date && <Text style={s.muted}>Pour le {formatDate(nextTask.due_date)}</Text>}
                <Action label="✓ Terminer" primary disabled={busy} onPress={() => toggleTask(nextTask)} />
              </>
            ) : <Text style={s.muted}>Appuie sur l’étoile d’une tâche pour la retrouver ici.</Text>}
          </View>
          <View style={s.heading}>
            <View style={s.grow}><Text accessibilityRole="header" style={s.subtitle}>Tâches</Text></View>
            <Action label="+ Ajouter" primary disabled={busy} onPress={() => openTask(project.id)} />
          </View>
          {projectTasks.length === 0 && <View style={s.card}><Text style={s.muted}>Ajoute la première tâche de ce projet.</Text></View>}
          {remaining.length > 0 && <View style={s.taskList}>{[...(nextTask ? [nextTask] : []), ...remaining.filter(task => task.id !== nextTask?.id)].map(taskRow)}</View>}
          {completed.length > 0 && <><Text accessibilityRole="header" style={s.label}>Terminées · {completed.length}</Text><View style={s.taskList}>{completed.map(taskRow)}</View></>}
        </>
      )}
      {editor && (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!busy) setEditor(null); }}>
          <SafeAreaView style={s.sheet}>
            <View style={s.sheetHeader}>
              <View style={s.grow}><Text accessibilityRole="header" style={s.subtitle}>
                {editor.kind === "project" ? editor.row ? "Modifier le projet" : "Nouveau projet" : editor.row ? "Modifier la tâche" : "Nouvelle tâche"}
              </Text></View>
              <Action label="Fermer" disabled={busy} onPress={() => setEditor(null)} />
            </View>
            <KeyboardAvoidingView style={s.grow} behavior={Platform.OS === "ios" ? "padding" : undefined}>
              <ScrollView contentContainerStyle={s.sheetContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
                <Field label={editor.kind === "project" ? "Nom" : "Titre"} value={editor.name} disabled={busy} maxLength={editor.kind === "project" ? 100 : 200}
                  placeholder={editor.kind === "project" ? "Nom du projet" : "Action à réaliser"} onChange={name => setEditor({ ...editor, name })} />
                <Field label="Description" value={editor.description} disabled={busy} multiline placeholder="Facultatif"
                  onChange={description => setEditor({ ...editor, description })} />
                {editor.kind === "project" && (
                  <>
                    <Choice label="Statut" options={statuses} labels={statusLabels} selected={editor.status} disabled={busy}
                      onSelect={status => setEditor({ ...editor, status })} />
                    <Choice label="Priorité" options={priorities} labels={priorityLabels} selected={editor.priority} disabled={busy}
                      onSelect={priority => setEditor({ ...editor, priority })} />
                    <View style={s.field}>
                      <Text style={s.label}>Couleur</Text>
                      <View style={s.tags}>
                        {colors.map(({ name, value }) => {
                          const chosen = editor.color.toLowerCase() === value;
                          return <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: chosen, disabled: busy }}
                            disabled={busy} key={value} style={[s.swatch, chosen && s.swatchSelected]} onPress={() => setEditor({ ...editor, color: value })}>
                            <View style={[s.swatchFill, { backgroundColor: value }]}>{chosen && <Text style={s.checkedText}>✓</Text>}</View>
                          </Pressable>;
                        })}
                      </View>
                    </View>
                    <DateCalendarField label="Date de début" value={editor.start} today={today} open={openDate === "start"} disabled={busy}
                      onToggle={() => setOpenDate(openDate === "start" ? null : "start")}
                      onChange={start => { setEditor({ ...editor, start }); setOpenDate(null); }} />
                    {!!editor.start && <Action label="Effacer la date de début" disabled={busy} onPress={() => {
                      setEditor({ ...editor, start: "" });
                      setOpenDate(null);
                    }} />}
                  </>
                )}
                <DateCalendarField label="Date cible" value={editor.due} today={today}
                  minimum={editor.kind === "project" ? editor.start || undefined : undefined} open={openDate === "due"} disabled={busy}
                  onToggle={() => setOpenDate(openDate === "due" ? null : "due")}
                  onChange={due => { setEditor({ ...editor, due }); setOpenDate(null); }} />
                {!!editor.due && <Action label="Effacer la date cible" disabled={busy} onPress={() => {
                  setEditor({ ...editor, due: "" });
                  setOpenDate(null);
                }} />}
                {editor.kind === "task" && !editor.row?.completed && <View style={s.switchRow}>
                  <View style={s.grow}>
                    <Text style={s.rowTitle}>Prochaine action</Text>
                    <Text style={s.muted}>Met cette tâche en avant dans le projet.</Text>
                  </View>
                  <Switch accessibilityLabel="Prochaine action" value={editor.pin} disabled={busy} trackColor={{ true: "#6B51AB", false: c.edge }}
                    onValueChange={pin => setEditor({ ...editor, pin })} />
                </View>}
                {!!formError && <Text accessibilityRole="alert" style={s.danger}>{formError}</Text>}
                <Action label={busy ? "Enregistrement…" : "Enregistrer"} primary disabled={busy} onPress={save} />
                {!!editor.row && <Action label={editor.kind === "project" ? "Supprimer le projet" : "Supprimer la tâche"}
                  destructive disabled={busy} onPress={() => remove(editor)} />}
              </ScrollView>
            </KeyboardAvoidingView>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}

function Progress({ percent, color }: { percent: number; color: string }) {
  return <View accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, now: percent, max: 100 }} style={s.track}>
    <View style={[s.fill, { width: `${percent}%`, backgroundColor: color }]} />
  </View>;
}

function Action({ label, primary, destructive, disabled, onPress }: {
  label: string; primary?: boolean; destructive?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, primary && s.primary, destructive && s.deleteButton, (pressed || disabled) && s.pressed]}>
    <Text style={[s.buttonText, primary && s.primaryText, destructive && s.danger]}>{label}</Text>
  </Pressable>;
}

function Field({ label, value, disabled, maxLength, multiline, placeholder, onChange }: {
  label: string; value: string; disabled: boolean; maxLength?: number; multiline?: boolean; placeholder: string; onChange: (value: string) => void;
}) {
  return <View style={s.field}><Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} style={[s.input, multiline && s.multiline]} placeholder={placeholder} placeholderTextColor={c.muted}
      value={value} editable={!disabled} maxLength={maxLength} multiline={multiline} onChangeText={onChange} />
  </View>;
}

function Choice<Key extends string>({ label, options, labels, selected, disabled, onSelect }: {
  label: string; options: readonly Key[]; labels: Record<Key, string>; selected: Key; disabled: boolean; onSelect: (value: Key) => void;
}) {
  return <View style={s.field}><Text style={s.label}>{label}</Text><View style={s.tags}>
    {options.map(key => <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: key === selected, disabled }}
      disabled={disabled} onPress={() => onSelect(key)} style={[s.choice, key === selected && s.choiceSelected]}>
      <Text style={key === selected ? s.buttonText : s.muted}>{labels[key]}</Text>
    </Pressable>)}
  </View></View>;
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  heading: { flexDirection: "row", alignItems: "center", gap: 10 },
  grow: { flex: 1, minWidth: 0 },
  title: { color: c.white, fontSize: 25, fontWeight: "800", letterSpacing: -0.5 },
  subtitle: { color: c.white, fontSize: 19, fontWeight: "700" },
  muted: { color: c.muted, fontSize: 13, lineHeight: 19 },
  description: { color: c.muted, fontSize: 15, lineHeight: 22 },
  number: { fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] },
  bigNumber: { fontSize: 28, fontWeight: "800", fontVariant: ["tabular-nums"] },
  right: { flex: 1, textAlign: "right" },
  rowTitle: { color: c.white, fontSize: 16, fontWeight: "700" },
  label: { color: c.muted, fontSize: 14, fontWeight: "700" },
  eyebrow: { color: c.green, fontSize: 13, fontWeight: "700" },
  mark: { width: 40, height: 40, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  dot: { width: 12, height: 12, borderRadius: 6 },
  chevron: { color: c.muted, fontSize: 21 },
  card: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.edge, borderRadius: 20, padding: 16, gap: 10 },
  hero: { padding: 18, gap: 12 },
  notice: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.edge, borderRadius: 14, padding: 12, gap: 6 },
  nextCard: { backgroundColor: c.greenTint, borderColor: c.greenEdge },
  green: { color: c.green },
  amber: { color: c.amber },
  danger: { color: c.red },
  dates: { gap: 4, paddingTop: 2 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  tag: { backgroundColor: c.input, borderRadius: 12, color: c.muted, fontSize: 12, fontWeight: "700", paddingHorizontal: 10, paddingVertical: 5, overflow: "hidden" },
  track: { height: 6, backgroundColor: c.edge, borderRadius: 4, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4 },
  taskList: { overflow: "hidden", borderRadius: 17, borderWidth: 1, borderColor: c.edge, backgroundColor: c.surface, gap: StyleSheet.hairlineWidth },
  task: { flexDirection: "row", alignItems: "center", paddingHorizontal: 5, minHeight: 58, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.edge },
  taskBody: { flex: 1, minHeight: 48, paddingVertical: 9, justifyContent: "center", gap: 2 },
  completedTitle: { color: c.muted, textDecorationLine: "line-through" },
  iconButton: { minHeight: 44, width: 44, justifyContent: "center", alignItems: "center" },
  checkbox: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: c.muted, alignItems: "center", justifyContent: "center" },
  checked: { backgroundColor: c.green, borderColor: c.green },
  checkedText: { color: c.bg, fontWeight: "900" },
  pin: { fontSize: 24, color: c.muted },
  button: { borderColor: c.edge, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, alignItems: "center", justifyContent: "center" },
  primary: { backgroundColor: c.accent, borderColor: c.accent },
  buttonText: { color: c.accent, fontSize: 14, fontWeight: "700", textAlign: "center" },
  primaryText: { color: c.bg },
  deleteButton: { borderColor: "#603844" },
  pressed: { opacity: 0.65 },
  sheet: { flex: 1, backgroundColor: c.bg },
  sheetHeader: { flexDirection: "row", alignItems: "center", gap: 10, padding: 16, borderBottomWidth: 1, borderBottomColor: c.edge },
  sheetContent: { padding: 18, paddingBottom: 28, gap: 17 },
  field: { gap: 8 },
  input: { minHeight: 46, backgroundColor: c.input, color: c.white, borderColor: c.edge, borderWidth: 1, borderRadius: 12, padding: 11, fontSize: 16 },
  multiline: { minHeight: 80, textAlignVertical: "top" },
  choice: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderColor: c.edge, borderWidth: 1, justifyContent: "center" },
  choiceSelected: { borderColor: c.accent, backgroundColor: c.purple },
  swatch: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.edge, borderRadius: 22 },
  swatchSelected: { borderColor: c.white },
  swatchFill: { width: 29, height: 29, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, backgroundColor: c.surface },
});
