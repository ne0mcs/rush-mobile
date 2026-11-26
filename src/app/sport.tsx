import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    Pressable,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SportProgress } from "../components/sport-progress";
import { SportEditor } from "../components/sport-editor";
import { RunningLog, durationLabel, type RunningActivity } from "../components/running-log";
import { supabase } from "../lib/supabase";
import { rushModules, useRushNavigation } from "../components/rush-navigation";

type WeekDay = "Lundi" | "Mardi" | "Mercredi" | "Jeudi" | "Vendredi" | "Samedi" | "Dimanche";
type SessionType = "Musculation" | "Running" | "Yoga" | "Pilates" | "Repos" | "Autre";
type Exercise = {
  id: number;
  name: string;
  sets: string;
  reps: string;
  load: string;
  failurePlanned?: boolean;
};
export type TrainingSession = {
  id: number;
  name: string;
  type: SessionType;
  runType?: string;
  day: WeekDay | null;
  exercises: Exercise[];
};
export type SportProgram = {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  sessions: TrainingSession[];
};
type WeekOverride = { programId: number; weekKey: string; sessionId: number; day: WeekDay };
type WorkoutSet = {
  id: number;
  targetReps: string;
  reps: string;
  load: string;
  completed: boolean;
  reachedFailure?: boolean;
};
type WorkoutExercise = { exerciseId: number; name: string; sets: WorkoutSet[] };
export type WorkoutRecord = {
  id: number;
  programId: number;
  sessionId: number;
  sessionName: string;
  startedAt: string;
  completedAt: string | null;
  exercises: WorkoutExercise[];
};
type SportData = {
  version: 2;
  programs: SportProgram[];
  selectedProgramId: number | null;
  weekOverrides: WeekOverride[];
  programName: string;
  sessions: TrainingSession[];
  activeWorkout: WorkoutRecord | null;
  workoutHistory: WorkoutRecord[];
};
type SetDraft = { reps: string; load: string; reachedFailure: boolean };

type SportException = {
  program_id: number | string;
  session_id: number | string;
  status: "missed" | "recovery" | "postponed";
  target_date: string | null;
};

type SportTab = "Programme" | "Running" | "Progression";

const DAYS: WeekDay[] = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const C = {
  bg: "#09090F", card: "#14141E", border: "#292936", white: "#F8F7FC",
  muted: "#9896A8", purple: "#A78BFA", green: "#62E6A7", red: "#FF8E9A", amber: "#FBBF24",
};

function dateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function mondayKey(today: string): string {
  const d = new Date(`${today}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dateKey(d);
}
function addDays(value: string, amount: number): string {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return dateKey(date);
}
function weekdayDate(monday: string, day: WeekDay): string {
  return addDays(monday, DAYS.indexOf(day));
}
function dateLabel(value: string): string {
  const parts = value.split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : value;
}
function isSportData(value: unknown): value is SportData {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<SportData>;
  return item.version === 2 && Array.isArray(item.programs) &&
    Array.isArray(item.workoutHistory) && Array.isArray(item.weekOverrides);
}
function targets(exercise: Exercise): string[] {
  const count = Math.max(1, Math.min(20, Number.parseInt(exercise.sets, 10) || 1));
  const pyramid = exercise.reps.split("-").map((x) => x.trim()).filter(Boolean);
  if (count === 1 && pyramid.length >= 3 && pyramid.every((x) => /^\d+$/.test(x))) return pyramid;
  return Array.from({ length: count }, () => exercise.reps || "Libre");
}
function getException(session: TrainingSession, programId: number, exceptions: SportException[]) {
  return exceptions.find((entry) => Number(entry.program_id) === programId && Number(entry.session_id) === session.id);
}
function effectiveDay(session: TrainingSession, programId: number, overrides: WeekOverride[], week: string, exceptions: SportException[]): WeekDay | null {
  const exception = getException(session, programId, exceptions);
  if (exception?.status === "postponed" && exception.target_date) {
    return DAYS.find((day) => weekdayDate(week, day) === exception.target_date) ?? null;
  }
  return overrides.find((o) => o.programId === programId && o.sessionId === session.id && o.weekKey === week)?.day ?? session.day;
}
function sessionStatus(
  session: TrainingSession,
  program: SportProgram,
  overrides: WeekOverride[],
  history: WorkoutRecord[],
  running: RunningActivity[],
  today: string,
  exceptions: SportException[],
  week = mondayKey(today),
): string {
  const day = effectiveDay(session, program.id, overrides, week, exceptions);
  if (!day) return "Non planifiée";
  const planned = weekdayDate(week, day);
  if (planned < program.startDate || planned > program.endDate) return "Hors période";
  if (session.type === "Repos") return "Repos";
  const done = session.type === "Running"
    ? running.some((a) => a.plannedSessionId === session.id && (a.programId === program.id || a.programId == null) && a.date === planned)
    : history.some((w) => w.sessionId === session.id && w.completedAt !== null && (w.programId === program.id || w.programId === 0) && dateKey(new Date(w.completedAt)) === planned);
  if (done) return "Terminée";
  const exception = getException(session, program.id, exceptions);
  if (exception?.status === "missed") return "Manquée";
  if (exception?.status === "recovery") return "Repos récupération";
  if (planned < today) return "Manquée";
  if (planned > today) return "À venir";
  return "À faire aujourd'hui";
}
function statusColor(status: string) {
  if (status === "Terminée") return C.green;
  if (status === "Manquée") return C.red;
  if (status === "À faire aujourd'hui") return C.purple;
  if (status === "Repos") return C.amber;
  return C.muted;
}
function normalizedLoad(load: string) {
  return load.replace(/\s+/g, "").replace(",", ".").toLowerCase();
}
function repCeiling(target: string) {
  const match = /^(\d+)(?:\s*[-–—]\s*(\d+))?$/.exec(target.trim());
  if (!match) return null;
  const low = Number(match[1]);
  const high = Number(match[2] ?? match[1]);
  return Number.isSafeInteger(high) && low > 0 && high >= low ? high : null;
}
function canIncreaseLoad(exercise: WorkoutExercise, previous: WorkoutExercise | undefined) {
  if (!previous || !exercise.sets.length || exercise.sets.length !== previous.sets.length) return false;
  return exercise.sets.every((set, index) => {
    const last = previous.sets[index];
    const ceiling = repCeiling(set.targetReps);
    const load = normalizedLoad(last.load);
    return last.completed && ceiling !== null && ceiling === repCeiling(last.targetReps) &&
      !!load && normalizedLoad(set.load) === load &&
      /^\d+$/.test(last.reps.trim()) && Number(last.reps) >= ceiling;
  });
}
function rememberedLoad(exercise: Exercise, index: number, history: WorkoutRecord[]) {
  const normalize = (name: string) => name.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  const previous = history.map((workout) => workout.exercises.find((item) =>
    item.exerciseId === exercise.id || normalize(item.name) === normalize(exercise.name),
  )).find((item) => item !== undefined);
  const matched = previous?.sets[index];
  if (matched?.completed && matched.load.trim()) return matched.load;
  const logged = previous?.sets.filter((set) => set.completed && set.load.trim()) ?? [];
  return logged[Math.min(index, logged.length - 1)]?.load ?? exercise.load;
}
function draftsFrom(workout: WorkoutRecord | null): Record<string, SetDraft> {
  const result: Record<string, SetDraft> = {};
  for (const exercise of workout?.exercises ?? []) {
    for (const set of exercise.sets) {
      result[String(set.id)] = { reps: set.reps, load: set.load, reachedFailure: set.reachedFailure === true };
    }
  }
  return result;
}

export default function SportScreen() {
  const router = useRouter();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const { owner: navOwner, enabled } = useRushNavigation();
  const sportSections = rushModules.find((item) => item.key === "sport")?.sections ?? [];
  const visibleTabs = sportSections.filter((entry) => enabled(entry.flag));
  const selectedTab = visibleTabs.find((entry) => entry.key === section) ?? visibleTabs[0];
  const tab = selectedTab?.label as SportTab | undefined;
  const [sport, setSport] = useState<SportData | null>(null);
  const operation = useRef(false);
  const [revision, setRevision] = useState<string | null>(null);
  const [exceptions, setExceptions] = useState<SportException[]>([]);
  const [exceptionsReady, setExceptionsReady] = useState(false);
  const [running, setRunning] = useState<RunningActivity[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<number | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [editProgram, setEditProgram] = useState<SportProgram | null>(null);
  const [movingSession, setMovingSession] = useState(false);
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedExercise, setSelectedExercise] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [otherReports, setOtherReports] = useState<{
    week: string; entries: SportException[]; error: boolean; refresh: number;
  } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, SetDraft>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [today, setToday] = useState(() => dateKey(new Date()));
  const currentWeek = mondayKey(today);
  const viewedWeek = addDays(currentWeek, weekOffset * 7);
  const browsingOtherWeek = weekOffset !== 0;
  const loadedReports = otherReports?.week === viewedWeek && otherReports.refresh === historyRefresh ? otherReports : null;
  const viewedExceptions = browsingOtherWeek ? loadedReports?.entries ?? [] : exceptions;

  const load = useCallback(async () => {
    if (operation.current) return;
    operation.current = true;
    setError("");
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Session expirée. Reconnecte-toi depuis l'accueil.");
      const { data: row, error: fetchError } = await supabase.from("user_sport_data")
        .select("sport_data, running_data, sport_revision").eq("user_id", user.id).maybeSingle();
      if (fetchError) throw fetchError;
      if (!row || !isSportData(row.sport_data)) throw new Error("Données Sport introuvables ou format non reconnu. Rien n'a été modifié.");
      if (typeof row.sport_revision !== "string") throw new Error("Version Sport indisponible.");
      const currentDate = dateKey(new Date());
      const { data: reports, error: reportsError } = await supabase.from("jarvis_session_exceptions")
        .select("program_id,session_id,status,target_date").eq("user_id", user.id).eq("week_start", mondayKey(currentDate));
      const next = row.sport_data;
      setRevision(row.sport_revision);
      setOwner(user.id);
      setHistoryRefresh((value) => value + 1);
      setExceptions((reports ?? []) as SportException[]);
      setExceptionsReady(!reportsError);
      setSport(next);
      setDrafts(draftsFrom(next.activeWorkout));
      const runningData = row.running_data as { activities?: RunningActivity[] } | null;
      setRunning(Array.isArray(runningData?.activities) ? runningData.activities : []);
      setSelectedProgramId((current) => next.programs.some((p) => p.id === current)
        ? current : (next.programs.find((program) => program.startDate <= currentDate && program.endDate >= currentDate)?.id
          ?? next.selectedProgramId ?? next.programs[0]?.id ?? null));
      setToday(currentDate);
      setConflict(false);
    } catch (cause) {
      setRevision(null);
      setConflict(true);
      setError(cause instanceof Error ? cause.message : "Chargement impossible.");
    } finally {
      operation.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!owner || !browsingOtherWeek) return;
    const userId = owner;

    let active = true;
    async function loadWeek() {
      try {
        const { data, error: reportsError } = await supabase.from("jarvis_session_exceptions")
          .select("program_id,session_id,status,target_date").eq("user_id", userId).eq("week_start", viewedWeek);
        if (active) setOtherReports({ week: viewedWeek, entries: (data ?? []) as SportException[], error: !!reportsError, refresh: historyRefresh });
      } catch {
        if (active) setOtherReports({ week: viewedWeek, entries: [], error: true, refresh: historyRefresh });
      }
    }
    void loadWeek();
    return () => { active = false; };
  }, [owner, browsingOtherWeek, viewedWeek, historyRefresh]);

  async function save(next: SportData, after?: () => void): Promise<void> {
    if (!sport || !revision || operation.current || conflict) return;
    operation.current = true;
    setSaving(true);
    setError("");
    try {
      const { data: nextRevision, error: saveError } = await supabase.rpc("rush_mobile_save_sport_v1", {
        p_expected_revision: revision,
        p_next: next,
      });
      if (saveError || typeof nextRevision !== "string") {
        setConflict(true);
        setError(saveError
          ? "Sauvegarde non confirmée. Note ta saisie, puis recharge pour vérifier."
          : "Sport a changé ailleurs. Note ta saisie, puis recharge la dernière version.");
        return;
      }
      setRevision(nextRevision);
      setSport(next);
      after?.();
    } catch {
      setConflict(true);
      setError("Sauvegarde non confirmée. Note ta saisie, puis recharge pour vérifier.");
    } finally {
      operation.current = false;
      setSaving(false);
    }
  }

  function startWorkout(session: TrainingSession, program: SportProgram) {
    if (!sport || sport.activeWorkout || saving || conflict || !exceptionsReady || browsingOtherWeek) return;
    if (dateKey(new Date()) !== today) {
      void load();
      return;
    }
    if (sessionStatus(session, program, sport.weekOverrides, sport.workoutHistory, running, today, exceptions) !== "À faire aujourd'hui") return;
    if (["Repos", "Running"].includes(session.type) || session.exercises.length === 0) return;
    const workoutId = Date.now();
    const history = sport.workoutHistory.filter((item) => item.completedAt !== null)
      .sort((a, b) => Date.parse(b.completedAt ?? "") - Date.parse(a.completedAt ?? ""));
    const workout: WorkoutRecord = {
      id: workoutId, programId: program.id, sessionId: session.id,
      sessionName: session.name, startedAt: new Date().toISOString(), completedAt: null,
      exercises: session.exercises.map((exercise, index) => ({
        exerciseId: exercise.id, name: exercise.name,
        sets: targets(exercise).map((targetReps, setIndex) => ({
          id: workoutId + index * 100 + setIndex + 1,
          targetReps, reps: "", load: rememberedLoad(exercise, setIndex, history), completed: false, reachedFailure: false,
        })),
      })),
    };
    void save({ ...sport, activeWorkout: workout }, () => setDrafts(draftsFrom(workout)));
  }

  function validateSet(exerciseId: number, setId: number) {
    if (!sport?.activeWorkout || saving || conflict) return;
    const draft = drafts[String(setId)];
    const current = sport.activeWorkout.exercises.find((item) => item.exerciseId === exerciseId)
      ?.sets.find((item) => item.id === setId);
    if (!current) return;
    const changed = draft && (draft.reps !== current.reps || draft.load !== current.load ||
      draft.reachedFailure !== (current.reachedFailure === true));
    const completed = !current.completed || changed === true;
    if (completed && !/^\d+$/.test((draft?.reps ?? current.reps).trim())) {
      Alert.alert("Répétitions manquantes", "Saisis un nombre entier avant de valider la série.");
      return;
    }

    const updated: WorkoutRecord = {
      ...sport.activeWorkout,
      exercises: sport.activeWorkout.exercises.map((exercise) => ({
        ...exercise,
        sets: exercise.sets.map((set) => {
          if (exercise.exerciseId !== exerciseId || set.id !== setId) return set;
          return {
            ...set,
            reps: draft?.reps ?? set.reps,
            load: draft?.load ?? set.load,
            reachedFailure: draft?.reachedFailure ?? set.reachedFailure,
            completed,
          };
        }),
      })),
    };
    void save({ ...sport, activeWorkout: updated });
  }

  function finishWorkout() {
    if (!sport?.activeWorkout || saving || conflict) return;
    const count = sport.activeWorkout.exercises.reduce((sum, ex) => sum + ex.sets.filter((set) => set.completed).length, 0);
    if (count === 0) return;
    Alert.alert("Terminer la séance ?", "Seules les séries validées et leurs dernières valeurs enregistrées seront conservées.", [
      { text: "Continuer", style: "cancel" },
      { text: "Terminer", onPress: () => {
        if (!sport.activeWorkout) return;
        const completed: WorkoutRecord = { ...sport.activeWorkout, completedAt: new Date().toISOString() };
        void save({ ...sport, activeWorkout: null, workoutHistory: [completed, ...sport.workoutHistory] }, () => {
          setDrafts({});
          setSelectedSessionId(null);
        });
      } },
    ]);
  }

  function cancelWorkout() {
    if (!sport?.activeWorkout || saving || conflict) return;
    Alert.alert("Abandonner la séance ?", "Les séries de cette séance seront perdues.", [
      { text: "Retour", style: "cancel" },
      { text: "Abandonner", style: "destructive", onPress: () => {
        void save({ ...sport, activeWorkout: null }, () => setDrafts({}));
      } },
    ]);
  }

  function editDraft(set: WorkoutSet, field: keyof SetDraft, value: string | boolean) {
    setDrafts((current) => ({
      ...current,
      [String(set.id)]: {
        ...(current[String(set.id)] ?? { reps: set.reps, load: set.load, reachedFailure: set.reachedFailure === true }),
        [field]: value,
      },
    }));
  }

  const program = sport?.programs.find((p) => p.id === selectedProgramId) ?? null;
  const session = program?.sessions.find((s) => s.id === selectedSessionId) ?? null;
  const active = sport?.activeWorkout ?? null;
  const activePlan = active
    ? sport?.programs.find((item) => item.id === active.programId)?.sessions.find((item) => item.id === active.sessionId)
    : null;
  const previousWorkout = active ? sport?.workoutHistory
    .filter((item) => item.id !== active.id && item.programId === active.programId &&
      item.sessionId === active.sessionId && item.completedAt &&
      Date.parse(item.completedAt) <= Date.parse(active.startedAt))
    .sort((a, b) => Date.parse(b.completedAt ?? "") - Date.parse(a.completedAt ?? ""))[0] : null;
  const completedSets = active?.exercises.reduce((sum, ex) => sum + ex.sets.filter((s) => s.completed).length, 0) ?? 0;
  const totalSets = active?.exercises.reduce((sum, ex) => sum + ex.sets.length, 0) ?? 0;
  const sortedSessions = [...(program?.sessions ?? [])].sort((a, b) => {
    if (!program || !sport) return 0;
    return DAYS.indexOf(effectiveDay(a, program.id, sport.weekOverrides, viewedWeek, viewedExceptions) ?? "Dimanche") -
      DAYS.indexOf(effectiveDay(b, program.id, sport.weekOverrides, viewedWeek, viewedExceptions) ?? "Dimanche");
  });
  const history = (sport?.workoutHistory ?? []).filter((workout) => workout.completedAt !== null)
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  const detailDay = session && program && sport
    ? effectiveDay(session, program.id, sport.weekOverrides, viewedWeek, viewedExceptions) : null;
  const detailDate = detailDay ? weekdayDate(viewedWeek, detailDay) : null;
  const completedWorkout = session && program && detailDate
    ? history.find((item) => item.sessionId === session.id &&
      (item.programId === program.id || item.programId === 0) &&
      item.completedAt && dateKey(new Date(item.completedAt)) === detailDate)
    : null;
  const completedRun = session?.type === "Running" && program && detailDate
    ? running.find((item) => item.plannedSessionId === session.id &&
      (item.programId === program.id || item.programId == null) && item.date === detailDate)
    : null;
  const selectedStatus = session && program && sport
    ? sessionStatus(session, program, sport.weekOverrides, sport.workoutHistory, running, today, viewedExceptions, viewedWeek) : null;

  function newProgram() {
    if (!sport || saving || conflict) return;
    const last = sport.programs.reduce((end, item) => item.endDate > end ? item.endDate : end, "");
    const startDate = last >= today ? addDays(last, 1) : today;
    setEditProgram({ id: Date.now(), name: "", startDate, endDate: addDays(startDate, 55), sessions: [] });
  }

  function storePrograms(programs: SportProgram[], changedId: number, nextSelection: number | null) {
    if (!sport || saving || conflict || sport.activeWorkout) return;
    const changed = programs.find((item) => item.id === changedId);
    const selected = programs.find((item) => item.id === nextSelection);
    const mirror = sport.selectedProgramId === changedId
      ? selected
      : programs.find((item) => item.id === sport.selectedProgramId) ?? selected;
    const weekOverrides = sport.weekOverrides.filter((override) =>
      override.programId !== changedId || changed?.sessions.some((item) => item.id === override.sessionId),
    );
    void save({
      ...sport,
      programs,
      weekOverrides,
      selectedProgramId: mirror?.id ?? null,
      programName: mirror?.name ?? "",
      sessions: mirror?.sessions ?? [],
    }, () => {
      setEditProgram(null);
      setSelectedProgramId(nextSelection);
      setSelectedSessionId(null);
      if (selected && (viewedWeek > selected.endDate || addDays(viewedWeek, 6) < selected.startDate)) {
        const start = new Date(mondayKey(selected.startDate) + "T00:00:00Z");
        const current = new Date(currentWeek + "T00:00:00Z");
        setWeekOffset(Math.round((start.getTime() - current.getTime()) / 604800000));
      }
    });
  }

  function commitProgram(next: SportProgram) {
    if (!sport) return;
    const programs = sport.programs.some((item) => item.id === next.id)
      ? sport.programs.map((item) => item.id === next.id ? next : item)
      : [...sport.programs, next];
    storePrograms(programs, next.id, next.id);
  }

  function removeProgram() {
    if (!sport || !program || saving || conflict) return;
    Alert.alert("Retirer ce programme ?", "Les séances réalisées restent dans l’historique.", [
      { text: "Annuler", style: "cancel" },
      { text: "Retirer", style: "destructive", onPress: () => {
        const others = sport.programs.filter((item) => item.id !== program.id);
        storePrograms(others, program.id, others[0]?.id ?? null);
      } },
    ]);
  }

  function canSwap(item: TrainingSession) {
    if (!sport || !program || browsingOtherWeek || !exceptionsReady || saving || conflict ||
        getException(item, program.id, exceptions)) return false;
    const day = effectiveDay(item, program.id, sport.weekOverrides, currentWeek, exceptions);
    if (!day) return false;
    const date = weekdayDate(currentWeek, day);
    const status = sessionStatus(item, program, sport.weekOverrides, sport.workoutHistory, running, today, exceptions);
    return date >= today && ["Repos", "À faire aujourd'hui", "À venir"].includes(status);
  }

  function swapWith(other: TrainingSession) {
    if (!sport || !program || !session || !canSwap(session) || !canSwap(other) ||
        dateKey(new Date()) !== today) return;
    const from = effectiveDay(session, program.id, sport.weekOverrides, currentWeek, exceptions);
    const to = effectiveDay(other, program.id, sport.weekOverrides, currentWeek, exceptions);
    if (!from || !to || from === to) return;
    const changes = sport.weekOverrides.filter((item) =>
      item.weekKey !== currentWeek || item.programId !== program.id ||
      (item.sessionId !== session.id && item.sessionId !== other.id),
    );
    changes.push(
      { programId: program.id, weekKey: currentWeek, sessionId: session.id, day: to },
      { programId: program.id, weekKey: currentWeek, sessionId: other.id, day: from },
    );
    void save({ ...sport, weekOverrides: changes }, () => setMovingSession(false));
  }

  function openTab(next: SportTab) {
    router.setParams({ section: next.toLowerCase() });
    setMovingSession(false);
    setSelectedSessionId(null);
    setSelectedExercise(null);
  }

  return (
    <SafeAreaView edges={navOwner ? ["top", "left", "right"] : ["top", "bottom", "left", "right"]} style={styles.container}>
      {editProgram && sport && (
        <SportEditor key={editProgram.id} initial={editProgram} programs={sport.programs}
          busy={saving} blocked={conflict} syncError={error} close={() => setEditProgram(null)} save={commitProgram} />
      )}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.purple} onRefresh={() => {
          if (operation.current) return;
          setRefreshing(true);
          void load();
        }} />}
      >
        <View style={[styles.header, tab === "Programme" && styles.programmeHeader]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Retour" style={styles.back} onPress={() => {
            if (saving) return;
            if (movingSession) setMovingSession(false);
            else if (selectedSessionId !== null) setSelectedSessionId(null);
            else if (selectedExercise !== null) setSelectedExercise(null);
            else router.navigate("/");
          }}><Text style={styles.backText}>‹</Text></Pressable>
          <Text style={styles.headerTitle}>{tab === "Programme" ? "Sport" : "RUSH SPORT"}</Text>
          {tab === "Programme" ? <View style={styles.headerSpacer} /> : <Text style={{ fontSize: 23 }}>🏋️</Text>}
        </View>

        {sport && !active && !exceptionsReady && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>Planning Jarvis indisponible. Actualise avant de démarrer.</Text>
          </View>
        )}
        {saving && <View style={styles.saving}><ActivityIndicator color={C.green} /><Text style={styles.savingText}>Sauvegarde Supabase…</Text></View>}
        {!!error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable style={styles.secondaryButton} disabled={saving} onPress={() => void load()}>
              <Text style={styles.secondaryText}>Recharger depuis Supabase</Text>
            </Pressable>
          </View>
        )}

        {loading ? (
          <View style={styles.center}><ActivityIndicator color={C.purple} size="large" /><Text style={styles.muted}>Chargement…</Text></View>
        ) : !sport ? (
          <View style={styles.card}><Text style={styles.muted}>Impossible d'ouvrir le module Sport.</Text></View>
        ) : !enabled("sport_enabled") || !tab ? (
          <Text style={styles.muted}>Sport est masqué dans tes paramètres.</Text>
        ) : active && tab === "Programme" ? (
          <>
            <View style={styles.workoutHero}>
              <Text style={styles.heroLabel}>Séance en cours</Text>
              <Text accessibilityRole="header" style={styles.programmeTitle}>{active.sessionName}</Text>
              <View style={styles.workoutProgress}>
                <Text style={styles.workoutCount}>{completedSets} / {totalSets}</Text>
                <Text style={styles.programmeMeta}>séries enregistrées</Text>
              </View>
              <View style={styles.workoutTrack}>
                <View style={[styles.progressFill, { width: `${totalSets ? (completedSets / totalSets) * 100 : 0}%` as `${number}%` }]} />
              </View>
            </View>
            {active.exercises.map((exercise, index) => (
              <View style={styles.exerciseCard} key={`${exercise.exerciseId}-${index}`}>
                <Text style={styles.exerciseKicker}>EXERCICE {index + 1}</Text>
                <Text style={styles.exerciseTitle}>{exercise.name}</Text>
                {activePlan?.exercises.some((item) => item.id === exercise.exerciseId && item.failurePlanned === true) && (
                  <Text style={{ color: C.amber }}>Échec musculaire prévu</Text>
                )}
                {canIncreaseLoad(exercise, previousWorkout?.exercises.find((item) => item.exerciseId === exercise.exerciseId)) && (
                  <Text style={{ color: C.amber }}>🔥 Tu peux monter la charge</Text>
                )}
                {exercise.sets.map((set, setIndex) => {
                  const draft = drafts[String(set.id)] ?? { reps: set.reps, load: set.load, reachedFailure: set.reachedFailure === true };
                  const edited = draft.reps !== set.reps || draft.load !== set.load ||
                    draft.reachedFailure !== (set.reachedFailure === true);
                  return (
                    <View key={set.id} style={[styles.setCard, set.completed && styles.setCardDone]}>
                      <View style={styles.setTop}>
                        <Text style={styles.setLabel}>Série {setIndex + 1}</Text>
                        <Text style={styles.targetText}>Cible : {set.targetReps}</Text>
                      </View>
                      <View style={styles.inputRow}>
                        <View style={styles.field}>
                          <Text style={styles.fieldLabel}>RÉPÉTITIONS</Text>
                          <TextInput
                            style={styles.input}
                            keyboardType="number-pad"
                            placeholder="0"
                            placeholderTextColor={C.muted}
                            editable={!saving && !conflict}
                            value={draft.reps}
                            onChangeText={(text) => editDraft(set, "reps", text)}
                          />
                        </View>
                        <View style={styles.field}>
                          <Text style={styles.fieldLabel}>CHARGE</Text>
                          <TextInput
                            style={styles.input}
                            keyboardType="default"
                            placeholder="35 kg"
                            placeholderTextColor={C.muted}
                            editable={!saving && !conflict}
                            value={draft.load}
                            onChangeText={(text) => editDraft(set, "load", text)}
                          />
                        </View>
                      </View>
                      <Pressable
                        disabled={saving || conflict}
                        style={styles.failureRow}
                        onPress={() => editDraft(set, "reachedFailure", !draft.reachedFailure)}
                      >
                        <Text style={{ color: draft.reachedFailure ? C.amber : C.muted, fontSize: 13 }}>
                          {draft.reachedFailure ? "☑" : "☐"} Échec musculaire atteint
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={saving || conflict}
                        style={[styles.setButton, set.completed && styles.setButtonDone]}
                        onPress={() => validateSet(exercise.exerciseId, set.id)}
                      >
                        <Text style={[styles.setButtonText, set.completed && { color: C.bg }]}>
                          {set.completed ? (edited ? "✓ Enregistrer la correction" : "✓ Série enregistrée · Dévalider") : "✓ Valider et sauvegarder la série"}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ))}
            <Pressable
              disabled={saving || conflict || completedSets === 0}
              style={[styles.primaryButton, (saving || conflict || completedSets === 0) && styles.disabled]}
              onPress={finishWorkout}
            ><Text style={styles.primaryText}>Terminer la séance</Text></Pressable>
            <Pressable disabled={saving || conflict} style={styles.dangerButton} onPress={cancelWorkout}>
              <Text style={styles.dangerText}>Abandonner la séance</Text>
            </Pressable>
          </>
        ) : tab === "Running" ? (
          <RunningLog running={running} today={today} owner={navOwner} onChange={setRunning} />
        ) : tab === "Progression" ? (
          <SportProgress history={history} selectedExercise={selectedExercise} onSelect={setSelectedExercise} />
        ) : session && program ? (
          <>
            <View style={styles.sessionHero}>
              <Text style={styles.heroLabel}>{session.type}</Text>
              <Text accessibilityRole="header" style={styles.programmeTitle}>{session.name}</Text>
              <View style={styles.sessionHeroMeta}>
                <Text style={styles.programmeMeta}>
                  {effectiveDay(session, program.id, sport.weekOverrides, viewedWeek, viewedExceptions) ?? "À planifier"}
                  {detailDate ? " · " + dateLabel(detailDate) : ""}
                </Text>
                {selectedStatus && <ProgrammeStatus label={selectedStatus} />}
              </View>
            </View>
            {!browsingOtherWeek && selectedStatus === "À faire aujourd'hui" &&
              !["Running", "Repos"].includes(session.type) && session.exercises.length > 0 && (
                <Pressable disabled={saving || conflict || !exceptionsReady} style={[styles.startSessionButton, (saving || conflict || !exceptionsReady) && styles.disabled]} onPress={() => startWorkout(session, program)}>
                  <Text style={styles.primaryText}>▶ Démarrer la séance</Text>
                </Pressable>
              )}
            {selectedStatus === "Terminée" ? (
              <>
                <Text style={styles.sectionTitle}>Séance réalisée</Text>
                {completedWorkout && <RecordedSets workout={completedWorkout} />}
                {completedRun && (
                  <View style={styles.card}>
                    <Text style={styles.sessionTitle}>{completedRun.title ?? session.name}</Text>
                    <Text style={styles.muted}>
                      {[typeof completedRun.distance === "number" ? `${completedRun.distance} km` : "", durationLabel(completedRun.durationSeconds)].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                )}
                {!completedWorkout && !completedRun && <Text style={styles.muted}>Aucun détail enregistré pour cette séance.</Text>}
              </>
            ) : session.exercises.map((exercise, index) => (
              <View key={`${exercise.id}-${index}`} style={styles.plannedExercise}>
                <View style={styles.exerciseIdentity}>
                  <View style={styles.exerciseNumber}><Text style={styles.exerciseNumberText}>{index + 1}</Text></View>
                  <Text numberOfLines={2} style={styles.plannedExerciseName}>{exercise.name}</Text>
                </View>
                <View style={styles.exerciseMeasures}>
                  <Text style={styles.measure}>{exercise.sets} séries</Text>
                  <Text style={styles.measure}>{exercise.reps} reps</Text>
                  {!!exercise.load && <Text style={styles.measure}>Charge · {exercise.load}</Text>}
                </View>
                {exercise.failurePlanned && <Text style={{ color: C.amber }}>Échec musculaire prévu</Text>}
              </View>
            ))}
            {session.type === "Repos" && <Text style={styles.muted}>Jour de repos.</Text>}
            {session.type === "Running" && (
              <Pressable style={styles.secondaryButton} onPress={() => openTab("Running")}>
                <Text style={styles.secondaryText}>Ouvrir Running</Text>
              </Pressable>
            )}
            {browsingOtherWeek && <Text style={styles.muted}>Consulte cette semaine ou reviens à aujourd’hui pour démarrer une séance.</Text>}
            {canSwap(session) && (
              <>
                <Pressable style={styles.secondaryButton} onPress={() => setMovingSession((value) => !value)}>
                  <Text style={styles.secondaryText}>{movingSession ? "Annuler l’échange" : "Échanger le jour de cette séance"}</Text>
                </Pressable>
                {movingSession && (
                  <View style={styles.swapOptions}>
                    <Text style={styles.muted}>Choisis une autre séance de cette semaine, ou un jour de repos.</Text>
                    {sortedSessions.filter((item) => canSwap(item) &&
                      effectiveDay(item, program.id, sport.weekOverrides, currentWeek, exceptions) !==
                      effectiveDay(session, program.id, sport.weekOverrides, currentWeek, exceptions),
                    ).map((item) => (
                      <Pressable key={item.id} style={styles.card} onPress={() => swapWith(item)}>
                        <Text style={styles.sessionTitle}>{item.name}</Text>
                        <Text style={styles.muted}>{effectiveDay(item, program.id, sport.weekOverrides, currentWeek, exceptions)}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </>
            )}
            <Pressable style={styles.secondaryButton} onPress={() => {
              setMovingSession(false);
              setSelectedSessionId(null);
            }}>
              <Text style={styles.secondaryText}>Retour au planning</Text>
            </Pressable>
          </>
        ) : (
          <>
            <View style={styles.programmeHeading}>
              <Text accessibilityRole="header" style={styles.programmeTitle}>Programme</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Nouveau programme" disabled={saving || conflict}
                style={[styles.newProgrammeButton, (saving || conflict) && styles.disabled]} onPress={newProgram}>
                <Text style={styles.newProgrammeText}>+ Nouveau</Text>
              </Pressable>
            </View>
            {program && (
              <View style={styles.programmeHero}>
                <Text style={styles.heroLabel}>{program.startDate > today ? "Programme à venir" : program.endDate < today ? "Programme terminé" : "Programme actif"}</Text>
                <Text style={styles.heroName}>{program.name}</Text>
                <Text style={styles.programmeMeta}>{dateLabel(program.startDate)} – {dateLabel(program.endDate)}</Text>
                <View style={styles.programmeActions}>
                  <Pressable accessibilityRole="button" disabled={saving || conflict}
                    style={[styles.heroAction, (saving || conflict) && styles.disabled]} onPress={() => setEditProgram(program)}>
                    <Text style={styles.heroActionText}>Modifier</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" disabled={saving || conflict}
                    style={[styles.heroAction, (saving || conflict) && styles.disabled]} onPress={removeProgram}>
                    <Text style={styles.heroRemoveText}>Retirer</Text>
                  </Pressable>
                </View>
              </View>
            )}
            {sport.programs.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.programmeOptions}>
                {[...sport.programs].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((p) => (
                  <Pressable key={p.id} accessibilityRole="button" accessibilityState={{ selected: selectedProgramId === p.id }}
                    style={[styles.programmeOption, selectedProgramId === p.id && styles.programmeOptionSelected]} onPress={() => {
                      setSelectedProgramId(p.id);
                      setSelectedSessionId(null);
                    }}>
                    <Text numberOfLines={1} style={styles.programmeOptionText}>{p.name}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            {program ? (
              <>
                <Text accessibilityRole="header" style={styles.scheduleTitle}>Planning</Text>
                <View style={styles.scheduleWeek}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Semaine précédente" style={styles.back} onPress={() => setWeekOffset((offset) => offset - 1)}>
                    <Text style={styles.backText}>‹</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="Revenir à aujourd’hui" style={styles.weekCenter} onPress={() => setWeekOffset(0)}>
                    <Text style={styles.weekDates}>{dateLabel(viewedWeek)} – {dateLabel(addDays(viewedWeek, 6))}</Text>
                    <Text style={styles.weekAction}>{browsingOtherWeek ? "Revenir à aujourd’hui" : "Cette semaine"}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="Semaine suivante" style={styles.back} onPress={() => setWeekOffset((offset) => offset + 1)}>
                    <Text style={styles.backText}>›</Text>
                  </Pressable>
                </View>
                {browsingOtherWeek && !loadedReports && <Text style={styles.muted}>Chargement des reports…</Text>}
                {browsingOtherWeek && loadedReports?.error && <Text style={styles.muted}>Reports indisponibles pour cette semaine.</Text>}
                {!sortedSessions.length && <View style={styles.card}><Text style={styles.muted}>Aucune séance dans ce programme.</Text></View>}
                {sortedSessions.map((s, index) => {
                  const day = effectiveDay(s, program.id, sport.weekOverrides, viewedWeek, viewedExceptions);
                  const status = sessionStatus(s, program, sport.weekOverrides, sport.workoutHistory, running, today, viewedExceptions, viewedWeek);
                  const date = day ? weekdayDate(viewedWeek, day) : null;
                  const isToday = date === today;
                  return (
                    <Pressable key={`${s.id}-${index}`} accessibilityRole="button"
                      style={({ pressed }) => [styles.scheduleCard, isToday && styles.todayCard, pressed && styles.cardPressed]}
                      onPress={() => setSelectedSessionId(s.id)}>
                      <View style={[styles.scheduleDate, isToday && styles.todayDate]}>
                        <Text style={styles.scheduleDay}>{day?.slice(0, 3) ?? "—"}</Text>
                        {date && <Text style={styles.scheduleDayNumber}>{Number(date.slice(-2))}</Text>}
                      </View>
                      <View style={styles.scheduleInfo}>
                        <Text numberOfLines={2} style={styles.scheduleName}>{s.name}</Text>
                        <Text style={styles.scheduleMeta}>
                          {s.type}{s.type !== "Repos" && s.type !== "Running" ? " · " + s.exercises.length + (s.exercises.length === 1 ? " exercice" : " exercices") : ""}
                        </Text>
                        <ProgrammeStatus label={status} />
                      </View>
                      <Text accessibilityElementsHidden style={styles.scheduleChevron}>›</Text>
                    </Pressable>
                  );
                })}
              </>
            ) : (
              <View style={styles.programmeHero}>
                <Text style={styles.heroName}>Aucun programme</Text>
                <Text style={styles.programmeMeta}>Crée un programme pour planifier tes séances.</Text>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ProgrammeStatus({ label }: { label: string }) {
  const color = statusColor(label);
  return (
    <View style={[styles.programmeStatus, { backgroundColor: color + "19" }]}>
      <View style={[styles.statusDot, { backgroundColor: color }]} />
      <Text style={[styles.programmeStatusText, { color }]}>{label}</Text>
    </View>
  );
}

function RecordedSets({ workout }: { workout: WorkoutRecord }) {
  const exercises = workout.exercises.filter((exercise) => exercise.sets.some((set) => set.completed));
  if (!exercises.length) return <Text style={styles.muted}>Aucune série validée.</Text>;
  return exercises.map((exercise, index) => (
    <View key={`${exercise.exerciseId}-${index}`} style={styles.card}>
      <Text style={styles.sessionTitle}>{exercise.name}</Text>
      {exercise.sets.map((set, position) => set.completed ? (
        <Text key={set.id} style={styles.muted}>
          {position + 1}. {set.reps} reps{set.load ? ` · ${set.load}` : ""}{set.reachedFailure ? " · Échec" : ""}
        </Text>
      ) : null)}
    </View>
  ));
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  programmeHeader: { marginBottom: 20 },
  headerSpacer: { width: 42 },
  programmeHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16 },
  programmeTitle: { color: C.white, fontSize: 34, fontWeight: "800", letterSpacing: -1 },
  newProgrammeButton: { minHeight: 44, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "#BFA5FF" },
  newProgrammeText: { color: "#170E28", fontSize: 13, fontWeight: "800" },
  programmeHero: { backgroundColor: "#171325", borderColor: "#3B3056", borderWidth: 1, borderRadius: 21, padding: 17, gap: 8 },
  heroLabel: { color: "#C6ABFF", fontSize: 12, fontWeight: "700" },
  heroName: { color: C.white, fontSize: 25, flexShrink: 1, lineHeight: 29, fontWeight: "800", letterSpacing: -0.5 },
  programmeMeta: { color: "#B6B4C5", fontSize: 13, lineHeight: 19, fontVariant: ["tabular-nums"] },
  programmeActions: { flexDirection: "row", gap: 8, marginTop: 6 },
  heroAction: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 11, borderWidth: 1, borderColor: "#453860", backgroundColor: "#221A32" },
  heroActionText: { color: "#DDCCFF", fontWeight: "700", fontSize: 13 },
  heroRemoveText: { color: "#FF9FAD", fontWeight: "700", fontSize: 13 },
  programmeOptions: { gap: 8, paddingVertical: 10 },
  programmeOption: { maxWidth: 220, minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 11, backgroundColor: C.card, borderColor: C.border, borderWidth: 1 },
  programmeOptionSelected: { backgroundColor: "#302342", borderColor: C.purple },
  programmeOptionText: { color: C.white, fontWeight: "700", fontSize: 12 },
  scheduleTitle: { color: C.white, fontSize: 20, fontWeight: "800", marginTop: 22, marginBottom: 10 },
  scheduleWeek: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderColor: C.border, borderRadius: 15, backgroundColor: "#101019", padding: 6, marginBottom: 12 },
  weekDates: { color: C.white, fontWeight: "700", textAlign: "center", fontSize: 12, fontVariant: ["tabular-nums"] },
  weekAction: { color: "#BCACEC", fontSize: 11, textAlign: "center", marginTop: 3 },
  scheduleCard: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 16, padding: 12, flexDirection: "row", alignItems: "center", gap: 11, marginBottom: 8 },
  todayCard: { backgroundColor: "#191527", borderColor: "#7055A4" },
  cardPressed: { opacity: 0.75 },
  scheduleDate: { width: 48, minHeight: 53, borderRadius: 11, backgroundColor: "#222131", alignItems: "center", justifyContent: "center", gap: 2 },
  todayDate: { backgroundColor: "#392750" },
  scheduleDay: { color: "#BBA7FF", fontWeight: "700", fontSize: 11 },
  scheduleDayNumber: { color: C.white, fontWeight: "800", fontSize: 17, fontVariant: ["tabular-nums"] },
  scheduleInfo: { flex: 1, minWidth: 0, alignItems: "flex-start", gap: 5 },
  scheduleName: { color: C.white, fontWeight: "800", fontSize: 15 },
  scheduleMeta: { color: "#B6B4C5", fontSize: 12 },
  scheduleChevron: { color: "#BBA7FF", fontSize: 24 },
  programmeStatus: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", flexShrink: 1, gap: 5, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  programmeStatusText: { fontSize: 11, fontWeight: "700", flexShrink: 1 },
  statusDot: { width: 5, height: 5, borderRadius: 3 },
  sessionHero: { backgroundColor: "#171325", borderColor: "#3B3056", borderWidth: 1, borderRadius: 21, padding: 17, gap: 9, marginBottom: 14 },
  sessionHeroMeta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 9 },
  startSessionButton: { minHeight: 50, paddingHorizontal: 10, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: C.green, marginBottom: 16 },
  plannedExercise: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 15, padding: 13, gap: 10, marginBottom: 8 },
  exerciseIdentity: { flexDirection: "row", alignItems: "center", gap: 10 },
  exerciseNumber: { minWidth: 30, height: 30, paddingHorizontal: 5, borderRadius: 8, backgroundColor: "#282039", alignItems: "center", justifyContent: "center" },
  exerciseNumberText: { color: "#C6ABFF", fontSize: 12, fontWeight: "800" },
  plannedExerciseName: { flex: 1, color: C.white, fontSize: 16, fontWeight: "800" },
  exerciseMeasures: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  measure: { color: "#D4CEE4", fontSize: 12, backgroundColor: "#231F30", paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7 },
  workoutHero: { backgroundColor: "#171325", borderColor: "#3B3056", borderWidth: 1, borderRadius: 21, padding: 17, gap: 8, marginBottom: 14 },
  workoutProgress: { flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: 7 },
  workoutCount: { color: C.green, fontSize: 19, fontWeight: "800", fontVariant: ["tabular-nums"] },
  workoutTrack: { height: 8, backgroundColor: "#3B3056", borderRadius: 8, overflow: "hidden" },
  content: { paddingHorizontal: 22, paddingTop: 16, paddingBottom: 32 },
  swapOptions: { marginTop: 16, gap: 8 },
  weekCenter: { flex: 1, alignItems: "center", paddingVertical: 5 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 34 },
  back: { width: 42, height: 42, backgroundColor: C.card, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  backText: { color: C.white, fontSize: 29 },
  headerTitle: { color: C.white, fontSize: 16, fontWeight: "900", letterSpacing: 2 },
  center: { alignItems: "center", paddingTop: 60, gap: 18 },
  title: { color: C.white, fontSize: 31, fontWeight: "800" },
  subtitle: { color: C.muted, fontSize: 14, lineHeight: 22, marginTop: 10, marginBottom: 26 },
  muted: { color: C.muted, fontSize: 12, lineHeight: 20 },
  card: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 19, padding: 19, marginBottom: 12, gap: 8 },
  saving: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, backgroundColor: "#18251F", borderRadius: 13, marginBottom: 15 },
  savingText: { color: C.green, fontSize: 12, fontWeight: "700" },
  errorBox: { backgroundColor: "#271822", borderRadius: 16, padding: 16, marginBottom: 20, gap: 12 },
  errorText: { color: C.red, fontSize: 13, lineHeight: 20 },
  sectionTitle: { color: C.white, fontSize: 21, fontWeight: "800", marginTop: 26, marginBottom: 15 },
  sessionTitle: { color: C.white, fontWeight: "800", fontSize: 15, marginBottom: 4 },
  exerciseCard: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 20, marginBottom: 16, overflow: "hidden", padding: 16 },
  exerciseKicker: { color: C.purple, fontSize: 10, fontWeight: "800", letterSpacing: 1.4, marginBottom: 8 },
  exerciseTitle: { color: C.white, fontSize: 18, fontWeight: "800", marginBottom: 10 },
  setCard: { borderTopColor: C.border, borderTopWidth: 1, paddingTop: 16, paddingBottom: 15 },
  setCardDone: { backgroundColor: "#13241C" },
  setTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  setLabel: { color: C.white, fontSize: 14, fontWeight: "800" },
  targetText: { color: C.muted, fontSize: 12 },
  inputRow: { flexDirection: "row", gap: 10 },
  field: { flex: 1 },
  fieldLabel: { color: C.muted, fontSize: 10, fontWeight: "800", letterSpacing: 1, marginBottom: 7 },
  input: { backgroundColor: C.bg, borderColor: C.border, borderWidth: 1, borderRadius: 11, color: C.white, paddingHorizontal: 12, paddingVertical: 12, fontSize: 15 },
  failureRow: { paddingVertical: 13 },
  setButton: { borderColor: C.purple, borderWidth: 1, borderRadius: 12, alignItems: "center", padding: 13, backgroundColor: "#211B34" },
  setButtonDone: { borderColor: C.green, backgroundColor: C.green },
  setButtonText: { color: C.white, fontWeight: "800", fontSize: 12 },
  progressFill: { height: 8, backgroundColor: C.green },
  primaryButton: { backgroundColor: C.green, borderRadius: 14, alignItems: "center", paddingVertical: 18, marginTop: 18 },
  primaryText: { color: C.bg, fontSize: 15, fontWeight: "900" },
  secondaryButton: { borderColor: C.border, borderWidth: 1, paddingVertical: 15, borderRadius: 14, alignItems: "center", marginTop: 14 },
  secondaryText: { color: C.purple, fontSize: 13, fontWeight: "800" },
  dangerButton: { borderColor: "#61303D", borderWidth: 1, borderRadius: 14, alignItems: "center", paddingVertical: 16, marginTop: 13 },
  dangerText: { color: C.red, fontWeight: "800" },
  disabled: { opacity: 0.4 },
});
