import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../lib/supabase";
import { remindersChanged } from "./reminder-events";
import { canEdit, clockMinutes, defaultZone, localDate, publishCheckinChange } from "./checkin-window";
import { CheckinTrends } from "./checkin-trends";
import { publishSleepSaved } from "./use-sleep-reminder";
import { DurationWheelField, ScoreWheel } from "./checkin-wheels";

const MARKS = [["mood", "Humeur"], ["energy", "Énergie"], ["stress", "Calme"], ["focus", "Concentration"]] as const;
const DURATIONS = [["screen_time_minutes", "Temps d’écran"], ["outdoor_minutes", "Temps dehors"]] as const;
const FIELDS = "id,checkin_date,mood,energy,stress,focus,steps,screen_time_minutes,outdoor_minutes,note,completed_at,updated_at";
type Mark = typeof MARKS[number][0];
type Count = "steps" | typeof DURATIONS[number][0];
type Status = "taken" | "skipped";
type Checkin = { id: string; checkin_date: string; note: string | null; completed_at: string | null; updated_at: string }
  & Record<Mark | Count, number | null>;
type Intake = { supplement_id: string; status: Status };
type Supplement = { id: string; name: string; days_of_week: number[] };
type Sleep = { duration_minutes: number; quality: number };
type Data = { date: string; cutoff: string; zone: string; hasSettings: boolean; checkin: Checkin | null; history: Checkin[]; sleep: Sleep | null; supplements: Supplement[]; intakes: Intake[] };
type Draft = Record<Mark, number | null> & Record<Count, string> & { note: string };
type SleepDraft = { bedtime: string; wake_time: string; quality: number | null; awakenings: string };
const C = { card: "#14141E", border: "#2C2939", title: "#F8F7FC", muted: "#ABA8BD", accent: "#C6ABFF", tint: "#241C39", green: "#91EAB2", error: "#FFA4AE" };
const number = new Intl.NumberFormat("fr-CH");
const dateLabel = new Intl.DateTimeFormat("fr-CH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function draftOf(row: Checkin | null): Draft {
  const count = (key: Count) => row?.[key] == null ? "" : String(row[key]);
  return {
    mood: row?.mood ?? null, energy: row?.energy ?? null, stress: row?.stress ?? null, focus: row?.focus ?? null,
    steps: count("steps"), screen_time_minutes: count("screen_time_minutes"), outdoor_minutes: count("outdoor_minutes"),
    note: row?.note ?? "",
  };
}
function dateText(value: string) {
  return dateLabel.format(new Date(value + "T00:00:00Z"));
}
function duration(minutes: number) {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}
function count(value: string, max: number) {
  const clean = value.trim();
  const parsed = Number(clean);
  return /^\d+$/.test(clean) && Number.isSafeInteger(parsed) && parsed <= max ? parsed : null;
}

export function DailyCheckin({ owner }: { owner: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [attempt, refresh] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sleep, setSleep] = useState<SleepDraft>({ bedtime: "", wake_time: "", quality: null, awakenings: "" });
  const draftSource = useRef<{ date: string; version: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const [timeDraft, setTimeDraft] = useState<string | null>(null);
  const [timeError, setTimeError] = useState("");
  const operation = useRef(false);
  const revision = useRef(0);
  const day = localDate(now, data?.zone ?? defaultZone);
  const cutoff = data?.cutoff ?? "21:00";

  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 30_000);
    const listener = AppState.addEventListener("change", status => { if (status === "active") setNow(new Date()); });
    return () => { clearInterval(tick); listener.remove(); };
  }, []);

  useEffect(() => {
    let active = true;
    const request = revision.current;
    async function load() {
      try {
        const settings = await supabase.from("daily_checkin_settings").select("available_from,timezone").eq("user_id", owner).maybeSingle();
        if (settings.error) throw settings.error;
        const zone = settings.data?.timezone || defaultZone;
        const current = localDate(new Date(), zone);
        const [bilan, history, night, supplements, intakes] = await Promise.all([
          supabase.from("daily_checkins").select(FIELDS).eq("user_id", owner).eq("checkin_date", current.date).maybeSingle(),
          supabase.from("daily_checkins").select(FIELDS).eq("user_id", owner).lt("checkin_date", current.date)
            .not("completed_at", "is", null).order("checkin_date", { ascending: false }).limit(7),
          supabase.from("sleep_entries").select("duration_minutes,quality").eq("user_id", owner).eq("sleep_date", current.date).maybeSingle(),
          supabase.from("supplements").select("id,name,days_of_week").eq("user_id", owner).eq("is_active", true).order("created_at"),
          supabase.from("supplement_intakes").select("supplement_id,status").eq("user_id", owner).eq("intake_date", current.date),
        ]);
        const problem = bilan.error ?? history.error ?? night.error ?? supplements.error ?? intakes.error;
        if (problem) throw problem;
        if (!active || request !== revision.current) return;
        setData({
          date: current.date, zone, hasSettings: settings.data !== null, cutoff: (settings.data?.available_from ?? "21:00").slice(0, 5), checkin: bilan.data as Checkin | null,
          history: (history.data ?? []) as Checkin[], sleep: night.data as Sleep | null, intakes: (intakes.data ?? []) as Intake[],
          supplements: ((supplements.data ?? []) as Supplement[]).filter(item => item.days_of_week.includes(current.weekday)),
        });
        setError("");
      } catch {
        if (active && request === revision.current) setError("Impossible de charger le bilan. Actualise pour réessayer.");
      }
    }
    void load();
    return () => { active = false; };
  }, [owner, attempt, day.date]);

  const available = canEdit(day.minutes, cutoff);
  const ready = data?.date === day.date;
  const editing = !!draft && draftSource.current?.date === day.date;

  function begin() {
    if (!data) return;
    setFeedback("");
    setSleep({ bedtime: "", wake_time: "", quality: null, awakenings: "" });
    draftSource.current = { date: data.date, version: data.checkin?.updated_at ?? null };
    setDraft(draftOf(data.checkin));
  }
  function startWrite() {
    operation.current = true;
    revision.current += 1;
    setBusy(true);
    setFeedback("");
  }
  function endWrite() {
    operation.current = false;
    setBusy(false);
  }

  async function saveTime() {
    if (!data || timeDraft === null || operation.current) return;
    if (clockMinutes(timeDraft) === null) {
      setTimeError("Entre une heure au format HH:MM.");
      return;
    }
    const availableFrom = timeDraft.trim().padStart(5, "0");
    setTimeError("");
    startWrite();
    try {
      const table = supabase.from("daily_checkin_settings");
      const request = data.hasSettings
        ? table.update({ available_from: availableFrom }).eq("user_id", owner)
        : table.insert({ user_id: owner, available_from: availableFrom, timezone: data.zone, reminder_enabled: true });
      const { data: saved, error: writeError } = await request.select("available_from").single();
      if (writeError || !saved) throw writeError ?? new Error("Heure non confirmée");
      setData(current => current ? { ...current, cutoff: saved.available_from.slice(0, 5), hasSettings: true } : current);
      setTimeDraft(null);
      publishCheckinChange({ owner, cutoff: saved.available_from.slice(0, 5) });
    } catch {
      setTimeError("Impossible d’enregistrer cette heure. Réessaie.");
    } finally {
      endWrite();
    }
  }

  async function markSupplement(id: string, status: Status) {
    if (!data || !ready || error || operation.current) return;
    const actual = localDate(new Date(), data.zone);
    if (actual.date !== data.date || !canEdit(actual.minutes, data.cutoff)) {
      setFeedback("La période du bilan a changé. Actualise avant de continuer.");
      return;
    }
    startWrite();
    try {
      const { error: writeError } = await supabase.from("supplement_intakes")
        .upsert({ user_id: owner, supplement_id: id, intake_date: data.date, status }, { onConflict: "supplement_id,intake_date" });
      if (writeError) throw writeError;
      remindersChanged(owner);
      setData(current => current?.date === data.date
        ? { ...current, intakes: [...current.intakes.filter(row => row.supplement_id !== id), { supplement_id: id, status }] }
        : current);
    } catch {
      setFeedback("Impossible de confirmer cette prise. Actualise et réessaie.");
    } finally {
      endWrite();
    }
  }

  async function save() {
    if (!data || !draft || !ready || error || operation.current) return;
    const actual = localDate(new Date(), data.zone);
    if (actual.date !== data.date || !canEdit(actual.minutes, data.cutoff)) {
      setFeedback("La période du bilan a changé. Actualise avant de continuer.");
      return;
    }
    if (draftSource.current?.date !== data.date || draftSource.current.version !== (data.checkin?.updated_at ?? null)) {
      setFeedback("Ce bilan a changé. Ferme puis rouvre le formulaire pour charger sa dernière version.");
      return;
    }
    if (MARKS.some(([key]) => draft[key] == null)) {
      setFeedback("Choisis un score pour chacune des quatre questions.");
      return;
    }
    const steps = count(draft.steps, 200000);
    const screen = count(draft.screen_time_minutes, 1440);
    const outdoor = count(draft.outdoor_minutes, 1440);
    if (steps === null || screen === null || outdoor === null) {
      setFeedback("Renseigne tes pas (0 à 200 000) et les deux durées (0 à 24 h).");
      return;
    }
    if (data.supplements.some(item => !data.intakes.some(row => row.supplement_id === item.id))) {
      setFeedback("Indique « Pris » ou « Pas pris » pour chaque complément prévu.");
      return;
    }

    const bed = clockMinutes(sleep.bedtime);
    const wake = clockMinutes(sleep.wake_time);
    const elapsed = bed === null || wake === null ? 0 : (wake - bed + 1440) % 1440;
    const awakenings = count(sleep.awakenings, 50);
    if (!data.sleep && (!elapsed || sleep.quality === null || awakenings === null)) {
      setFeedback("Complète les horaires, la qualité et le nombre de réveils de ta nuit.");
      return;
    }
    startWrite();
    try {
      if (!data.sleep) {
        const { data: saved, error: sleepError } = await supabase.from("sleep_entries")
          .insert({
            user_id: owner, sleep_date: data.date, bedtime: sleep.bedtime.trim().padStart(5, "0"),
            wake_time: sleep.wake_time.trim().padStart(5, "0"), duration_minutes: elapsed, quality: sleep.quality, awakenings,
          }).select("duration_minutes,quality").single();
        if (sleepError || !saved) throw sleepError ?? new Error("Nuit non confirmée");
        publishSleepSaved(owner, data.date);
        setData(current => current?.date === data.date ? { ...current, sleep: saved as Sleep } : current);
      }

      const payload = {
        mood: draft.mood, energy: draft.energy, stress: draft.stress, focus: draft.focus, steps,
        screen_time_minutes: screen, outdoor_minutes: outdoor, note: draft.note.trim() || null, completed_at: new Date().toISOString(),
      };
      const table = supabase.from("daily_checkins");
      const query = data.checkin
        ? table.update(payload).eq("id", data.checkin.id).eq("user_id", owner).eq("updated_at", data.checkin.updated_at)
        : table.insert({ ...payload, user_id: owner, checkin_date: data.date });
      const { data: saved, error: saveError } = await query.select(FIELDS).single();
      if (saveError || !saved) throw saveError ?? new Error("Bilan non confirmé");
      setData(current => current?.date === data.date ? { ...current, checkin: saved as Checkin } : current);
      setDraft(null);
      publishCheckinChange({ owner, date: data.date });
    } catch {
      setFeedback("Enregistrement non confirmé. Actualise pour vérifier les données de Rush avant de réessayer.");
    } finally {
      endWrite();
    }
  }

  if (!data || !ready) return error ? (
    <Pressable accessibilityRole="button" onPress={() => refresh(value => value + 1)} style={s.card}><Text style={s.error}>{error}</Text></Pressable>
  ) : <ActivityIndicator color={C.accent} accessibilityLabel="Chargement du bilan" />;

  return (
    <>
      <View style={s.hero}>
        <View style={s.heroHead}>
          <View style={s.grow}>
            <Text style={s.kicker}>BILAN DU SOIR</Text>
            <Text accessibilityRole="header" style={s.heroTitle}>Ta journée</Text>
            <Text style={s.muted}>{dateText(data.date)}</Text>
          </View>
          <Text accessibilityElementsHidden style={s.heroIcon}>{data.checkin?.completed_at ? "✓" : "☾"}</Text>
        </View>
        <View style={s.status}>
          <View style={[s.dot, { backgroundColor: data.checkin?.completed_at ? C.green : C.accent }]} />
          <Text style={s.statusText}>{data.checkin?.completed_at ? "Bilan terminé" : available ? "Bilan à compléter" : `Disponible à ${cutoff}`}</Text>
        </View>
        {!editing && available && (
          <Pressable accessibilityRole="button" disabled={busy || !!error} onPress={begin} style={s.primary}>
            <Text style={s.primaryText}>{data.checkin?.completed_at ? "Modifier mon bilan" : "Remplir mon bilan"}</Text>
          </Pressable>
        )}
        <View style={s.heroActions}>
          <Pressable accessibilityRole="button" disabled={busy} style={s.tap}
            onPress={() => { setTimeError(""); setTimeDraft(timeDraft === null ? cutoff : null); }}>
            <Text style={s.action}>{timeDraft === null ? "Changer l’heure" : "Fermer les réglages"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} style={s.tap} onPress={() => refresh(value => value + 1)}>
            <Text style={s.action}>Actualiser</Text>
          </Pressable>
        </View>
        {timeDraft !== null && (
          <View style={s.field}>
            <Text style={s.label}>Heure d’ouverture</Text>
            <View style={s.row}>
              <TextInput accessibilityLabel="Heure d’ouverture" style={[s.input, s.grow]} value={timeDraft}
                editable={!busy} maxLength={5} placeholder="HH:MM" placeholderTextColor={C.muted} onChangeText={setTimeDraft} />
              <Pressable accessibilityRole="button" disabled={busy} style={s.primary} onPress={() => void saveTime()}>
                <Text style={s.primaryText}>Valider</Text>
              </Pressable>
            </View>
            {!!timeError && <Text accessibilityRole="alert" style={s.error}>{timeError}</Text>}
          </View>
        )}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      </View>

      {draft && editing && available ? (
        <>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.head}>Comment était ta journée ?</Text>
            {MARKS.map(([key, label]) => (
              <View key={key} style={s.field}>
                <Text style={s.label}>{label}</Text>
                <ScoreWheel label={label} value={draft[key]} disabled={busy} onPick={value => setDraft(current => current ? { ...current, [key]: value } : current)} />
              </View>
            ))}
            <Text style={s.muted}>1 · Très bas   5 · Très haut</Text>
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.head}>Activité du jour</Text>
            <View style={s.field}>
              <Text style={s.label}>Pas</Text>
              <TextInput accessibilityLabel="Pas" keyboardType="number-pad" value={draft.steps} maxLength={6}
                editable={!busy} style={s.input} onChangeText={steps => setDraft({ ...draft, steps })} />
            </View>
            {DURATIONS.map(([key, label]) => (
              <DurationWheelField key={key} label={label} value={draft[key]} disabled={busy}
                onChange={value => setDraft(current => current ? { ...current, [key]: value } : current)} />
            ))}
            <Text style={s.label}>Note</Text>
            <TextInput accessibilityLabel="Note du bilan" multiline value={draft.note} maxLength={4000} editable={!busy}
              style={[s.input, s.notes]} onChangeText={note => setDraft({ ...draft, note })} />
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.head}>Sommeil</Text>
            {data.sleep ? <Text style={s.muted}>{duration(data.sleep.duration_minutes)} · Qualité {data.sleep.quality}/5</Text> : (
              <>
                <View style={s.row}>
                  {([["bedtime", "Coucher"], ["wake_time", "Réveil"]] as const).map(([key, label]) => (
                    <View key={key} style={s.grow}>
                      <Text style={s.label}>{label}</Text>
                      <TextInput accessibilityLabel={label} value={sleep[key]} maxLength={5} editable={!busy} placeholder="HH:MM"
                        placeholderTextColor={C.muted} style={s.input} onChangeText={value => setSleep({ ...sleep, [key]: value })} />
                    </View>
                  ))}
                </View>
                <Text style={s.label}>Qualité</Text>
                <ScoreWheel label="Qualité du sommeil" value={sleep.quality} disabled={busy} onPick={quality => setSleep(current => ({ ...current, quality }))} />
                <Text style={s.label}>Réveils nocturnes</Text>
                <TextInput accessibilityLabel="Réveils nocturnes" keyboardType="number-pad" maxLength={2}
                  value={sleep.awakenings} editable={!busy} style={s.input} onChangeText={awakenings => setSleep({ ...sleep, awakenings })} />
              </>
            )}
          </View>
          {data.supplements.length > 0 && (
            <View style={s.card}>
              <Text accessibilityRole="header" style={s.head}>Compléments prévus</Text>
              {data.supplements.map(item => (
                <View key={item.id} style={s.field}>
                  <Text style={s.label}>{item.name}</Text>
                  <View style={s.row}>{([["taken", "Pris"], ["skipped", "Pas pris"]] as const).map(([status, label]) => {
                    const selected = data.intakes.some(row => row.supplement_id === item.id && row.status === status);
                    return (
                      <Pressable key={status} accessibilityRole="button" accessibilityLabel={`${item.name} · ${label}`}
                        accessibilityState={{ selected }} disabled={busy || !!error}
                        onPress={() => void markSupplement(item.id, status)} style={[s.choice, selected && s.selected]}>
                        <Text style={selected ? s.action : s.muted}>{label}</Text>
                      </Pressable>
                    );
                  })}</View>
                </View>
              ))}
            </View>
          )}
          {!!feedback && <Text accessibilityRole="alert" style={s.error}>{feedback}</Text>}
          <Pressable accessibilityRole="button" disabled={busy || !!error} onPress={() => void save()} style={[s.primary, (busy || !!error) && s.dim]}>
            <Text style={s.primaryText}>{busy ? "Enregistrement…" : "Enregistrer mon bilan"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => setDraft(null)} style={s.tap}><Text style={s.action}>Fermer</Text></Pressable>
        </>
      ) : data.checkin?.completed_at && <Summary row={data.checkin} />}

      <CheckinTrends owner={owner} today={data.date} refreshKey={`${attempt}/${data.checkin?.updated_at ?? ""}`} />

      {data.history.length > 0 && (
        <View style={s.card}>
          <Text accessibilityRole="header" style={s.head}>Derniers bilans</Text>
          {data.history.map(row => (
            <View key={row.id}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: openHistory === row.id }} style={s.tap}
                onPress={() => setOpenHistory(openHistory === row.id ? null : row.id)}>
                <Text style={s.action}>{dateText(row.checkin_date)} {openHistory === row.id ? "▾" : "›"}</Text>
              </Pressable>
              {openHistory === row.id && <Summary row={row} />}
            </View>
          ))}
        </View>
      )}
    </>
  );
}

function Summary({ row }: { row: Checkin }) {
  return (
    <View style={s.card}>
      <View style={s.stats}>{MARKS.map(([key, label]) => (
        <View key={key} style={s.stat}><Text style={s.muted}>{label}</Text><Text style={s.label}>{row[key] == null ? "—" : `${row[key]}/5`}</Text></View>
      ))}</View>
      <Text style={s.muted}>{row.steps === null ? "—" : number.format(row.steps)} pas · Écran {row.screen_time_minutes === null ? "—" : duration(row.screen_time_minutes)}</Text>
      <Text style={s.muted}>Dehors {row.outdoor_minutes === null ? "—" : duration(row.outdoor_minutes)}</Text>
      {!!row.note && <Text style={s.label}>{row.note}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  hero: { backgroundColor: C.tint, borderWidth: 1, borderColor: "#443563", borderRadius: 22, padding: 17, gap: 8 },
  heroHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  heroTitle: { color: C.title, fontWeight: "800", fontSize: 29, letterSpacing: -0.6 },
  heroIcon: { color: C.accent, backgroundColor: "#382A54", borderRadius: 14, overflow: "hidden", width: 46, height: 46, textAlign: "center", lineHeight: 46, fontSize: 25 },
  kicker: { color: C.accent, fontWeight: "800", letterSpacing: 1.2, fontSize: 10 },
  status: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", flexShrink: 1, gap: 7, backgroundColor: "#140F22", borderRadius: 12, paddingVertical: 7, paddingHorizontal: 10 },
  dot: { width: 7, height: 7, borderRadius: 5 },
  statusText: { color: C.title, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  heroActions: { flexDirection: "row", flexWrap: "wrap", columnGap: 12 },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 17, padding: 14, gap: 10 },
  head: { fontSize: 19, color: C.title, fontWeight: "800" },
  label: { fontSize: 15, color: C.title, fontWeight: "700" },
  muted: { color: C.muted, fontSize: 14, lineHeight: 20 },
  action: { color: C.accent, fontSize: 14, fontWeight: "800" },
  primary: { backgroundColor: C.accent, minHeight: 48, justifyContent: "center", alignItems: "center", borderRadius: 11, paddingHorizontal: 12 },
  primaryText: { color: "#190F2C", fontSize: 15, fontWeight: "800" },
  tap: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: 4 },
  choice: { flex: 1, paddingHorizontal: 4, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 9, borderWidth: 1, borderColor: C.border },
  selected: { borderColor: C.accent, backgroundColor: C.tint },
  field: { gap: 5 },
  row: { flexDirection: "row", gap: 6, alignItems: "center" },
  grow: { flex: 1, gap: 5 },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stat: { flexBasis: "45%", flexGrow: 1, gap: 2 },
  input: { color: C.title, backgroundColor: "#100E19", minHeight: 46, paddingHorizontal: 10, borderWidth: 1, borderColor: C.border, borderRadius: 9 },
  notes: { minHeight: 76, paddingTop: 8, textAlignVertical: "top" },
  error: { color: C.error, fontSize: 14, lineHeight: 20 },
  dim: { opacity: 0.5 },
});
