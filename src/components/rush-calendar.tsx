import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { remindersChanged } from "./reminder-events";
import { DateCalendarField } from "./date-calendar-field";

type EventType = { id: string; name: string; color: string };
type CalendarEvent = {
  id: string; event_date: string; title: string; kind: "appointment" | "reminder" | "event";
  start_time: string | null; end_time: string | null; custom_type_id: string | null;
  location: string | null; notes: string | null; reminder_minutes: number | null;
};
type EventDraft = { original?: CalendarEvent; date: string; title: string; start: string; end: string; type: string | null; place: string; notes: string; reminder: string };
type TypeDraft = { original?: EventType; name: string; color: string };
const FIELDS = "id,event_date,title,kind,start_time,end_time,custom_type_id,location,notes,reminder_minutes";
const TYPE_FIELDS = "id,name,color";
const zone = "Europe/Zurich";
const day = new Intl.DateTimeFormat("fr-CH", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("fr-CH", { month: "long", year: "numeric", timeZone: "UTC" });
const zurich = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const C = { bg: "#09090F", card: "#14141E", border: "#2C2939", tint: "#251D3A", white: "#F8F7FC", muted: "#ABA8BD", accent: "#C6ABFF", neutral: "#94A3B8", amber: "#FFCA86", error: "#FFA4AE" };
const COLORS = ["#38BDF8", "#A78BFA", "#34D399", "#F59E0B", "#F472B6", "#F87171", "#94A3B8"];
const hex = /^#[0-9a-f]{6}$/i;
const weekdays = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

function wallClock(now: Date) {
  const parts = zurich.formatToParts(now);
  const at = (key: string) => parts.find(part => part.type === key)?.value ?? "";
  return { today: `${at("year")}-${at("month")}-${at("day")}`, minutes: Number(at("hour")) * 60 + Number(at("minute")) };
}
function iso(date: Date) {
  return date.toISOString().slice(0, 10);
}
function monthStart(month: string, offset = 0) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date;
}
function time(value: string) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  return match && Number(match[1]) < 24 ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
}
function color(value: string | undefined) {
  return value && hex.test(value) ? value : C.neutral;
}
function toDraft(date: string, event?: CalendarEvent): EventDraft {
  return { original: event, date, title: event?.title ?? "", start: event?.start_time?.slice(0, 5) ?? "",
    end: event?.end_time?.slice(0, 5) ?? "", type: event?.custom_type_id ?? null, place: event?.location ?? "",
    notes: event?.notes ?? "", reminder: event?.reminder_minutes == null ? "" : String(event.reminder_minutes) };
}
function validate(draft: EventDraft) {
  const title = draft.title.trim();
  const start = time(draft.start);
  const end = time(draft.end);
  const reminder = draft.reminder.trim();
  const delay = reminder ? Number(reminder) : null;
  if (!title) throw new Error("Donne un titre à ton événement.");
  if ((draft.start.trim() && !start) || (draft.end.trim() && !end)) throw new Error("Renseigne les heures au format HH:MM.");
  if (end && (!start || end <= start)) throw new Error("L’heure de fin doit suivre l’heure de début, le même jour.");
  if (delay !== null && (!/^\d+$/.test(reminder) || delay > 1440 || !start)) throw new Error("Le rappel exige une heure de début et un délai de 0 à 1 440 minutes.");
  return { title, event_date: draft.date, start_time: start, end_time: end, custom_type_id: draft.type,
    location: draft.place.trim(), notes: draft.notes.trim(), reminder_minutes: delay };
}

export function RushCalendar({ owner }: { owner: string }) {
  const [now, setNow] = useState(() => new Date());
  const { today, minutes } = wallClock(now);
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [events, setEvents] = useState<{ key: string; rows: CalendarEvent[] } | null>(null);
  const [types, setTypes] = useState<EventType[] | null>(null);
  const [refresh, changeRefresh] = useState(0);
  const [error, setError] = useState("");
  const [typeLoadError, setTypeLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [typeDraft, setTypeDraft] = useState<TypeDraft | null>(null);
  const [typesOpen, setTypesOpen] = useState(false);
  const [picker, showPicker] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const op = useRef(false);
  const revision = useRef(0);
  const first = iso(monthStart(month));
  const next = iso(monthStart(month, 1));
  const key = first + "/" + today;

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") return;
      setNow(new Date());
      if (!op.current) changeRefresh(count => count + 1);
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);

  useEffect(() => {
    let active = true;
    const request = revision.current;
    async function load() {
      try {
        const setup = await supabase.rpc("rush_initialize_calendar_types");
        if (setup.error) throw setup.error;
        const result = await supabase.from("calendar_event_types").select(TYPE_FIELDS).eq("user_id", owner).order("name");
        if (result.error) throw result.error;
        if (active && request === revision.current) { setTypes(result.data ?? []); setTypeLoadError(""); }
      } catch {
        if (active && request === revision.current) setTypeLoadError("Impossible de charger les types.");
      }
    }
    void load();
    return () => { active = false; };
  }, [owner, refresh]);

  useEffect(() => {
    let active = true;
    const request = revision.current;
    async function load() {
      try {
        const rows: CalendarEvent[] = [];
        const batch = 250;
        for (let from = 0; active; from += batch) {
          const result = await supabase.from("calendar_events").select(FIELDS).eq("user_id", owner)
            .or(`and(event_date.gte.${first},event_date.lt.${next}),event_date.eq.${today}`)
            .order("event_date").order("start_time", { nullsFirst: true }).order("id").range(from, from + batch - 1);
          if (result.error) throw result.error;
          rows.push(...((result.data ?? []) as CalendarEvent[]));
          if ((result.data?.length ?? 0) < batch) break;
        }
        if (active && request === revision.current) { setEvents({ key, rows }); setError(""); }
      } catch {
        if (active && request === revision.current) setError("Impossible de charger les événements.");
      }
    }
    void load();
    return () => { active = false; };
  }, [owner, first, next, today, key, refresh]);

  const ready = events?.key === key;
  const rows = ready ? events.rows : [];
  const byDate = new Map<string, CalendarEvent[]>();
  for (const row of rows) {
    const items = byDate.get(row.event_date) ?? [];
    items.push(row);
    byDate.set(row.event_date, items);
  }
  const todaysReminders = (byDate.get(today) ?? []).filter(row => {
    if (!row.start_time || row.reminder_minutes == null || dismissed.includes(`${today}/${row.id}`)) return false;
    const [hour, minute] = row.start_time.split(":").map(Number);
    return minutes >= hour * 60 + minute - row.reminder_minutes;
  });
  const typeOf = (event: CalendarEvent) => types?.find(item => item.id === event.custom_type_id);
  const selectedEvents = byDate.get(selected) ?? [];
  const padding = (monthStart(month).getUTCDay() + 6) % 7;
  const monthDays = new Date(monthStart(month, 1).getTime() - 86_400_000).getUTCDate();
  const cells = Array.from({ length: Math.ceil((padding + monthDays) / 7) * 7 }, (_, index) => index - padding + 1);
  const refreshData = () => changeRefresh(count => count + 1);

  function move(offset: number) {
    const date = iso(monthStart(month, offset));
    setMonth(date.slice(0, 7));
    setSelected(date);
    setError("");
  }
  function open(event?: CalendarEvent) {
    setFormError("");
    showPicker(false);
    setDraft(toDraft(event?.event_date ?? selected, event));
  }
  function close() {
    if (op.current) return;
    setTypesOpen(false);
    setTypeDraft(null);
    setDraft(null);
  }

  async function write(action: () => Promise<void>) {
    if (op.current) return;
    op.current = true;
    revision.current += 1;
    setFormError("");
    setBusy(true);
    try {
      await action();
      remindersChanged(owner);
      refreshData();
    } catch {
      setFormError("Modification non confirmée. Actualise avant de réessayer.");
      refreshData();
    } finally {
      setBusy(false);
      op.current = false;
    }
  }

  function saveEvent() {
    if (!draft) return;
    let values;
    try { values = validate(draft); }
    catch (failure) { setFormError(failure instanceof Error ? failure.message : "Données invalides."); return; }
    const original = draft.original;
    void write(async () => {
      const table = supabase.from("calendar_events");
      let query = original
        ? table.update(values).eq("id", original.id).eq("user_id", owner)
        : table.insert({ ...values, kind: "appointment", user_id: owner });
      if (original) {
        for (const column of ["title", "event_date", "start_time", "end_time", "location", "notes", "reminder_minutes", "custom_type_id"] as const) {
          const old = original[column];
          query = old == null ? query.is(column, null) : query.eq(column, old);
        }
      }
      const result = await query.select(FIELDS).single();
      if (result.error || !result.data) throw result.error ?? new Error("Événement non confirmé");
      const saved = result.data as CalendarEvent;
      setEvents(current => current ? { ...current, rows: [...current.rows.filter(row => row.id !== saved.id), saved]
        .sort((a, b) => a.event_date.localeCompare(b.event_date) || (a.start_time ?? "").localeCompare(b.start_time ?? "") || a.id.localeCompare(b.id)) } : current);
      setSelected(saved.event_date);
      setMonth(saved.event_date.slice(0, 7));
      setDraft(null);
    });
  }
  function deleteEvent(event: CalendarEvent) {
    Alert.alert("Supprimer cet événement ?", event.title, [
      { text: "Annuler", style: "cancel" },
      { text: "Supprimer", style: "destructive", onPress: () => void write(async () => {
        let query = supabase.from("calendar_events").delete().eq("user_id", owner).eq("id", event.id);
        for (const column of ["title", "event_date", "start_time", "end_time", "location", "notes", "reminder_minutes", "custom_type_id"] as const) {
          const old = event[column];
          query = old == null ? query.is(column, null) : query.eq(column, old);
        }
        const result = await query.select("id").single();
        if (result.error || !result.data) throw result.error ?? new Error("Suppression non confirmée");
        setEvents(current => current ? { ...current, rows: current.rows.filter(row => row.id !== event.id) } : current);
        setDraft(null);
      }) },
    ]);
  }
  function saveType() {
    if (!typeDraft) return;
    const name = typeDraft.name.trim();
    const selectedColor = typeDraft.color.trim();
    if (!name || !hex.test(selectedColor)) { setFormError("Saisis un nom et une couleur au format #RRGGBB."); return; }
    const original = typeDraft.original;
    void write(async () => {
      const table = supabase.from("calendar_event_types");
      const query = original
        ? table.update({ name, color: selectedColor }).eq("user_id", owner).eq("id", original.id).eq("name", original.name).eq("color", original.color)
        : table.insert({ name, color: selectedColor, user_id: owner });
      const result = await query.select(TYPE_FIELDS).single();
      if (result.error || !result.data) throw result.error ?? new Error("Type non confirmé");
      const saved = result.data;
      setTypes(current => [...(current ?? []).filter(item => item.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name, "fr-CH")));
      setTypeDraft(null);
    });
  }
  function deleteType(item: EventType) {
    Alert.alert("Supprimer ce type ?", "Les événements associés passeront à « Sans type ».", [
      { text: "Annuler", style: "cancel" },
      { text: "Supprimer", style: "destructive", onPress: () => void write(async () => {
        const result = await supabase.from("calendar_event_types").delete().eq("user_id", owner).eq("id", item.id)
          .eq("name", item.name).eq("color", item.color).select("id").single();
        if (result.error || !result.data) throw result.error ?? new Error("Suppression non confirmée");
        setTypes(current => (current ?? []).filter(type => type.id !== item.id));
        setTypeDraft(null);
      }) },
    ]);
  }

  return (
    <>
      {todaysReminders.map(event => (
        <View key={event.id} style={s.reminder}>
          <View style={s.grow}>
            <Text style={s.amber}>Rappel · {event.start_time?.slice(0, 5)}</Text>
            <Text style={s.title}>{event.title}</Text>
          </View>
          <Button label="Masquer" onPress={() => setDismissed(list => [...list, `${today}/${event.id}`])} />
        </View>
      ))}
      <View style={s.panel}>
        <View style={s.row}>
          <Button label="‹" spoken="Mois précédent" onPress={() => move(-1)} />
          <Text accessibilityRole="header" style={[s.month, s.grow]}>{monthName.format(monthStart(month))}</Text>
          <Button label="›" spoken="Mois suivant" onPress={() => move(1)} />
        </View>
        <View style={s.week}>{weekdays.map(label => <Text key={label} style={s.weekday}>{label}</Text>)}</View>
        {Array.from({ length: cells.length / 7 }, (_, row) => (
          <View key={row} style={s.week}>
            {cells.slice(row * 7, row * 7 + 7).map(index => {
              if (index < 1 || index > monthDays) return <View key={index} style={s.day} />;
              const date = month + "-" + String(index).padStart(2, "0");
              const dayEvents = byDate.get(date) ?? [];
              return (
                <Pressable key={index} accessibilityRole="button" accessibilityState={{ selected: selected === date }}
                  accessibilityLabel={`${day.format(new Date(date + "T00:00:00Z"))}, ${dayEvents.length} événement(s)`}
                  onPress={() => setSelected(date)} style={[s.day, date === today && s.today, date === selected && s.selected]}>
                  <Text style={[s.digit, date === selected && s.accent]}>{index}</Text>
                  <View style={s.dots}>{dayEvents.slice(0, 3).map(event => <View key={event.id} style={[s.dot, { backgroundColor: color(typeOf(event)?.color) }]} />)}</View>
                </Pressable>
              );
            })}
          </View>
        ))}
        <View style={s.toolbar}>
          <Button label="Aujourd’hui" onPress={() => { setSelected(today); setMonth(today.slice(0, 7)); refreshData(); }} />
          <Button label="Actualiser" onPress={refreshData} />
          <Button label="Types" onPress={() => { setFormError(""); setTypesOpen(true); }} />
        </View>
      </View>
      <View style={s.panel}>
        <View style={s.row}>
          <View style={s.grow}><Text style={s.muted}>AGENDA DU JOUR</Text>
            <Text accessibilityRole="header" style={s.dayHeading}>{day.format(new Date(selected + "T00:00:00Z"))}</Text></View>
          <Button label="＋ Ajouter" primary disabled={!types || !ready || !!error} onPress={() => open()} />
        </View>
        {!!error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text>
          : !ready ? <ActivityIndicator color={C.accent} accessibilityLabel="Chargement de l’agenda" />
          : !selectedEvents.length && <Text style={s.muted}>Rien de prévu ce jour-là.</Text>}
        {!!typeLoadError && <Text accessibilityRole="alert" style={s.error}>{typeLoadError}</Text>}
        {selectedEvents.map(item => {
          const type = typeOf(item);
          const timeLabel = item.start_time ? item.start_time.slice(0, 5) + (item.end_time ? ` – ${item.end_time.slice(0, 5)}` : "") : "Toute la journée";
          return (
            <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Modifier ${item.title}, ${timeLabel}`}
              disabled={!!error} onPress={() => open(item)} style={[s.event, { borderLeftColor: color(type?.color) }]}>
              <View style={s.grow}>
                <Text style={s.muted}>{timeLabel}{type ? ` · ${type.name}` : ""}</Text>
                <Text style={s.title}>{item.title}</Text>
                {!!item.location && <Text style={s.muted}>{item.location}</Text>}
                {!!item.notes && <Text style={s.muted} numberOfLines={3}>{item.notes}</Text>}
                {item.reminder_minutes != null && <Text style={s.amber}>{item.reminder_minutes ? `Rappel ${item.reminder_minutes} min avant` : "Rappel à l’heure prévue"}</Text>}
              </View>
              <Text style={s.accent}>›</Text>
            </Pressable>
          );
        })}
      </View>

      <Modal visible={!!draft || typesOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
        <SafeAreaView style={s.sheet}>
          <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <View style={s.sheetHeader}>
              <Button label="Fermer" disabled={busy} onPress={close} />
              <Text accessibilityRole="header" style={s.title}>{draft ? (draft.original ? "Modifier l’événement" : "Nouvel événement") : "Types d’événements"}</Text>
            </View>
            <ScrollView contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
              {draft ? (
                <>
                  <Field label="Titre" value={draft.title} max={120} disabled={busy} onChange={title => setDraft({ ...draft, title })} />
                  <DateCalendarField label="Date" value={draft.date} today={today} open={picker} disabled={busy}
                    onToggle={() => showPicker(!picker)} onChange={date => { setDraft({ ...draft, date }); showPicker(false); }} />
                  <Text style={s.title}>Type</Text>
                  <View style={s.toolbar}>
                    <Button label="Sans type" selected={draft.type === null} disabled={busy} onPress={() => setDraft({ ...draft, type: null })} />
                    {(types ?? []).map(item => (
                      <Button key={item.id} label={item.name} colorDot={color(item.color)} selected={draft.type === item.id}
                        disabled={busy} onPress={() => setDraft({ ...draft, type: item.id })} />
                    ))}
                  </View>
                  <View style={s.row}>
                    <Field column label="Début" value={draft.start} max={5} placeholder="HH:MM" disabled={busy} onChange={start => setDraft({ ...draft, start })} />
                    <Field column label="Fin" value={draft.end} max={5} placeholder="HH:MM" disabled={busy} onChange={end => setDraft({ ...draft, end })} />
                  </View>
                  <Field label="Rappel · minutes avant le début" value={draft.reminder} max={4} numeric placeholder="Facultatif" disabled={busy}
                    onChange={reminder => setDraft({ ...draft, reminder })} />
                  <Field label="Lieu" value={draft.place} max={200} disabled={busy} onChange={place => setDraft({ ...draft, place })} />
                  <Field label="Notes" value={draft.notes} max={2000} multiline disabled={busy} onChange={notes => setDraft({ ...draft, notes })} />
                  {!!formError && <Text accessibilityRole="alert" style={s.error}>{formError}</Text>}
                  <Button label="Enregistrer" primary disabled={busy} onPress={saveEvent} />
                  {draft.original && <Button label="Supprimer l’événement" danger disabled={busy} onPress={() => { if (draft.original) deleteEvent(draft.original); }} />}
                </>
              ) : (
                <>
                  {!!typeLoadError && <Text accessibilityRole="alert" style={s.error}>{typeLoadError}</Text>}
                  {types?.map(item => (
                    <View key={item.id} style={s.row}>
                      <View style={s.grow}><Text style={s.title}>{item.name}</Text></View>
                      <View style={[s.dot, { backgroundColor: color(item.color) }]} />
                      <Button label="Modifier" spoken={`Modifier le type ${item.name}`} disabled={busy}
                        onPress={() => { setFormError(""); setTypeDraft({ original: item, name: item.name, color: item.color }); }} />
                    </View>
                  ))}
                  {typeDraft ? (
                    <View style={s.panel}>
                      <Field label="Nom du type" value={typeDraft.name} max={40} disabled={busy} onChange={name => setTypeDraft({ ...typeDraft, name })} />
                      <Field label="Couleur" value={typeDraft.color} max={7} disabled={busy} onChange={color => setTypeDraft({ ...typeDraft, color })} />
                      <View style={s.toolbar}>{COLORS.map(value => (
                        <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Couleur ${value}`}
                          accessibilityState={{ selected: value.toUpperCase() === typeDraft.color.toUpperCase() }} disabled={busy}
                          onPress={() => setTypeDraft({ ...typeDraft, color: value })} style={[s.swatch, value.toUpperCase() === typeDraft.color.toUpperCase() && s.selected]}>
                          <View style={[s.swatchColor, { backgroundColor: value }]} />
                        </Pressable>
                      ))}</View>
                      <Button label="Enregistrer le type" primary disabled={busy} onPress={saveType} />
                      {typeDraft.original && <Button label="Supprimer le type" danger disabled={busy}
                        onPress={() => { if (typeDraft.original) deleteType(typeDraft.original); }} />}
                      <Button label="Annuler" disabled={busy} onPress={() => { setTypeDraft(null); setFormError(""); }} />
                    </View>
                  ) : <Button label="＋ Ajouter un type" primary disabled={busy || !types} onPress={() => setTypeDraft({ name: "", color: COLORS[0] })} />}
                  {!!formError && <Text accessibilityRole="alert" style={s.error}>{formError}</Text>}
                </>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

function Button({ label, spoken = label, primary, danger, disabled, selected, colorDot, onPress }: {
  label: string; spoken?: string; primary?: boolean; danger?: boolean; disabled?: boolean; selected?: boolean; colorDot?: string; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityState={{ disabled, selected }} disabled={disabled}
      onPress={onPress} style={[s.button, selected && s.selected, primary && s.primary, disabled && s.dim]}>
      {colorDot && <View style={[s.dot, { backgroundColor: colorDot }]} />}
      <Text style={primary ? s.primaryText : danger ? s.error : s.accent}>{label}</Text>
    </Pressable>
  );
}
function Field({ label, value, disabled, placeholder, max, numeric, multiline, column, onChange }: {
  label: string; value: string; disabled: boolean; placeholder?: string; max: number; numeric?: boolean; multiline?: boolean; column?: boolean; onChange: (value: string) => void;
}) {
  return (
    <View style={[s.field, column && s.grow]}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} style={[s.input, multiline && s.notes]} value={value}
        placeholder={placeholder} placeholderTextColor={C.muted} maxLength={max} editable={!disabled} multiline={multiline}
        keyboardType={numeric ? "number-pad" : "default"} onChangeText={onChange} />
    </View>
  );
}

const s = StyleSheet.create({
  panel: { backgroundColor: C.card, borderRadius: 19, padding: 12, borderWidth: 1, borderColor: C.border, gap: 9 },
  month: { color: C.white, textTransform: "capitalize", fontWeight: "800", fontSize: 20, textAlign: "center" },
  dayHeading: { color: C.white, textTransform: "capitalize", fontWeight: "800", fontSize: 18 },
  row: { flexDirection: "row", alignItems: "center", gap: 7 },
  grow: { flex: 1, gap: 3, minWidth: 0 },
  week: { flexDirection: "row", gap: 2 },
  weekday: { flex: 1, textAlign: "center", color: C.muted, fontSize: 11, fontWeight: "700" },
  day: { flex: 1, minHeight: 44, borderRadius: 9, borderWidth: 1, borderColor: "transparent", justifyContent: "center", alignItems: "center", gap: 4 },
  today: { borderColor: "#5F4C83" },
  selected: { backgroundColor: C.tint, borderColor: "#9676D1" },
  digit: { color: C.white, fontSize: 14, fontWeight: "700" },
  dots: { flexDirection: "row", gap: 2, height: 5 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  toolbar: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  event: { flexDirection: "row", alignItems: "center", gap: 8, borderLeftWidth: 3, borderRadius: 11, backgroundColor: "#1B1928", padding: 12 },
  reminder: { flexDirection: "row", alignItems: "center", gap: 6, padding: 10, backgroundColor: "#33261D", borderColor: "#6C5136", borderWidth: 1, borderRadius: 12 },
  button: { minHeight: 44, minWidth: 44, paddingHorizontal: 9, justifyContent: "center", alignItems: "center", flexDirection: "row", gap: 5, borderWidth: 1, borderColor: C.border, borderRadius: 10 },
  primary: { backgroundColor: C.accent, borderColor: C.accent },
  primaryText: { color: "#190F2C", fontSize: 13, fontWeight: "800" },
  title: { color: C.white, fontSize: 16, fontWeight: "800" },
  muted: { color: C.muted, fontSize: 13, lineHeight: 18 },
  accent: { color: C.accent, fontSize: 13, fontWeight: "800" },
  amber: { color: C.amber, fontSize: 12, fontWeight: "700" },
  error: { color: C.error, fontSize: 14, fontWeight: "700" },
  dim: { opacity: 0.45 },
  sheet: { flex: 1, backgroundColor: C.bg },
  sheetHeader: { flexDirection: "row", alignItems: "center", gap: 9, padding: 11, borderBottomWidth: 1, borderColor: C.border },
  form: { padding: 16, gap: 12 },
  field: { minWidth: 0, gap: 5 },
  label: { color: C.white, fontSize: 14, fontWeight: "700" },
  input: { borderWidth: 1, borderColor: C.border, backgroundColor: C.card, color: C.white, borderRadius: 10, minHeight: 46, paddingHorizontal: 10 },
  notes: { minHeight: 75, paddingTop: 10, textAlignVertical: "top" },
  swatch: { width: 44, height: 44, borderRadius: 8, borderWidth: 1, borderColor: C.border, justifyContent: "center", alignItems: "center" },
  swatchColor: { width: 22, height: 22, borderRadius: 11 },
});
