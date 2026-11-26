import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../lib/supabase";

type Kind = "water" | "caffeine";
type Entry = { id: string; kind: Kind; amount: number };
type DrinkDay = { date: string; entries: Entry[] };
const fields = "id,kind,amount";

export function useNutritionDrinks(date: string, refresh: number) {
  const [day, setDay] = useState<DrinkDay | null>(null);
  const [failure, setFailure] = useState<{ date: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const revision = useRef(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const requestRevision = revision.current;
    async function load() {
      try {
        const { data, error } = await supabase.from("nutrition_drink_entries").select(fields)
          .eq("entry_date", date).order("created_at", { ascending: false }).order("id");
        if (error) throw error;
        if (active && requestRevision === revision.current) {
          setDay({ date, entries: (data ?? []) as Entry[] });
          setFailure(null);
        }
      } catch {
        if (active && requestRevision === revision.current) setFailure({ date, message: "Impossible de charger les prises séparées." });
      }
    }
    void load();
    return () => { active = false; };
  }, [date, refresh, attempt]);

  const error = failure?.date === date ? failure.message : "";
  const ready = day?.date === date && !error;

  async function write(kind: Kind, amount: number | null, entry?: Entry) {
    if (!ready || operation.current) return false;
    const table = supabase.from("nutrition_drink_entries");
    const query = amount === null && entry
      ? table.delete().eq("id", entry.id).eq("entry_date", date)
      : entry
        ? table.update({ amount }).eq("id", entry.id).eq("entry_date", date)
        : table.insert({ entry_date: date, kind, amount });
    operation.current = true;
    revision.current += 1;
    setBusy(true);
    try {
      const result = await query.select(fields).single();
      if (result.error || !result.data) throw result.error ?? new Error("Prise non confirmée");
      const saved = result.data as Entry;
      setDay(current => {
        if (current?.date !== date) return current;
        const entries = amount === null
          ? current.entries.filter(item => item.id !== entry?.id)
          : entry
            ? current.entries.map(item => item.id === entry.id ? saved : item)
            : [saved, ...current.entries];
        return { date, entries };
      });
      return true;
    } catch {
      setFailure({ date, message: "Modification non confirmée. Actualise les prises avant de réessayer." });
      return false;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return {
    entries: day?.date === date ? day.entries : [],
    ready, busy, error, write,
    retry() {
      setDay(null);
      setFailure(null);
      setAttempt(value => value + 1);
    },
  };
}

export function SeparateDrinks({ kind, drinks }: { kind: Kind; drinks: ReturnType<typeof useNutritionDrinks> }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const entries = drinks.entries.filter(entry => entry.kind === kind);
  if (!entries.length) return null;
  const unit = kind === "water" ? "mL" : "mg";
  const value = Number(amount);
  const valid = /^\d+$/.test(amount.trim()) && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;
  const locked = drinks.busy || !drinks.ready;

  return (
    <View style={s.list}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={s.tap} onPress={() => setOpen(!open)}>
        <Text style={s.label}>{open ? "▾" : "▸"} Prises séparées ({entries.length})</Text>
      </Pressable>
      {open && entries.map((entry) => (
        <View key={entry.id} style={s.row}>
          {editing === entry.id ? (
            <>
              <TextInput accessibilityLabel={`Quantité en ${unit}`} style={s.input} keyboardType="number-pad"
                value={amount} onChangeText={setAmount} editable={!locked} />
              <Pressable accessibilityRole="button" disabled={locked || !valid} style={[s.tap, (locked || !valid) && s.dim]}
                onPress={async () => { if (await drinks.write(kind, value, entry)) setEditing(null); }}>
                <Text style={s.action}>Valider</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={drinks.busy} style={s.tap} onPress={() => setEditing(null)}>
                <Text style={s.label}>Annuler</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[s.label, s.quantity]}>{entry.amount} {unit}</Text>
              <Pressable accessibilityRole="button" disabled={locked} style={[s.tap, locked && s.dim]}
                onPress={() => { setEditing(entry.id); setAmount(String(entry.amount)); }}>
                <Text style={s.action}>Modifier</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={locked} style={[s.tap, locked && s.dim]}
                onPress={() => Alert.alert("Supprimer cette prise ?", "", [
                  { text: "Annuler", style: "cancel" },
                  { text: "Supprimer", style: "destructive", onPress: () => void drinks.write(kind, null, entry) },
                ])}>
                <Text style={s.remove}>Supprimer</Text>
              </Pressable>
            </>
          )}
        </View>
      ))}
    </View>
  );
}
const s = StyleSheet.create({
  list: { marginHorizontal: 12, paddingHorizontal: 2 },
  tap: { minHeight: 44, justifyContent: "center", paddingHorizontal: 7 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "#383348" },
  label: { color: "#B7B4C5", fontSize: 13 },
  quantity: { flexGrow: 1, marginLeft: 7 },
  action: { color: "#C6ABFF", fontWeight: "700", fontSize: 13 },
  remove: { color: "#FFA4AE", fontWeight: "700", fontSize: 13 },
  input: { borderWidth: 1, borderColor: "#383348", borderRadius: 7, color: "#F8F7FC", paddingHorizontal: 8, minWidth: 70, minHeight: 44 },
  dim: { opacity: 0.5 },
});
