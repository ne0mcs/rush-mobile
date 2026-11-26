import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

const monthLabel = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const weekdays = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

function toDate(value: string) {
  const date = new Date(value + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function shiftMonth(date: Date, amount: number) {
  const next = new Date(date.getTime());
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + amount);
  return next;
}

type FieldProps = {
  label: string;
  value: string;
  today: string;
  minimum?: string;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onChange: (date: string) => void;
};

export function DateCalendarField({ label, value, today, minimum, open, disabled, onToggle, onChange }: FieldProps) {
  const selected = toDate(value);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + " : " + (selected ? dateLabel.format(selected) : "choisir une date")}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={onToggle}
        style={[styles.trigger, open && styles.triggerOpen]}
      >
        <Text style={styles.triggerText}>{selected ? shortDate.format(selected) : "Choisir une date"}</Text>
        <Text style={styles.accent}>{open ? "▴" : "▾"}</Text>
      </Pressable>
      {open && <Calendar value={value} today={today} minimum={minimum} disabled={disabled} onChange={onChange} />}
    </View>
  );
}

function Calendar({ value, today, minimum, disabled, onChange }: Pick<FieldProps, "value" | "today" | "minimum" | "disabled" | "onChange">) {
  const [month, setMonth] = useState(() => {
    const anchor = minimum && value < minimum ? minimum : value;
    return shiftMonth(toDate(anchor) ?? toDate(today) ?? new Date(), 0);
  });
  const nextMonth = shiftMonth(month, 1);
  const first = (month.getUTCDay() + 6) % 7;
  const last = new Date(nextMonth.getTime() - 86_400_000).getUTCDate();
  const count = Math.ceil((first + last) / 7) * 7;
  const previous = shiftMonth(month, -1);
  const previousDisabled = disabled || !!minimum && previous.toISOString().slice(0, 7) < minimum.slice(0, 7);
  const todayDisabled = disabled || !!minimum && today < minimum;

  return (
    <View style={styles.calendar}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Mois précédent" disabled={previousDisabled}
          onPress={() => setMonth(previous)} style={[styles.arrow, previousDisabled && styles.disabled]}>
          <Text style={styles.arrowText}>‹</Text>
        </Pressable>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.month}>{monthLabel.format(month)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Mois suivant" disabled={disabled}
          onPress={() => setMonth(nextMonth)} style={[styles.arrow, disabled && styles.disabled]}>
          <Text style={styles.arrowText}>›</Text>
        </Pressable>
      </View>
      <View style={styles.row}>
        {weekdays.map((day) => <Text key={day} style={styles.weekday}>{day}</Text>)}
      </View>
      {Array.from({ length: count / 7 }, (_, row) => (
        <View key={row} style={styles.row}>
          {Array.from({ length: 7 }, (_, col) => {
            const day = row * 7 + col - first + 1;
            if (day < 1 || day > last) return <View key={col} style={styles.cell} />;
            const date = new Date(month.getTime());
            date.setUTCDate(day);
            const iso = date.toISOString().slice(0, 10);
            const isSelected = iso === value;
            const unavailable = disabled || !!minimum && iso < minimum;
            return (
              <Pressable key={col} accessibilityRole="button" accessibilityLabel={dateLabel.format(date)}
                accessibilityState={{ selected: isSelected, disabled: unavailable }}
                disabled={unavailable} onPress={() => onChange(iso)}
                style={[styles.cell, iso === today && styles.today, isSelected && styles.selected, unavailable && styles.disabled]}>
                <Text style={[styles.day, isSelected && styles.selectedText]}>{day}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      <Pressable accessibilityRole="button" disabled={todayDisabled} onPress={() => onChange(today)}
        style={[styles.todayButton, todayDisabled && styles.disabled]}>
        <Text style={styles.accent}>Aujourd’hui</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 7 },
  label: { color: "#E3DEEF", fontSize: 14, fontWeight: "700" },
  trigger: { minHeight: 47, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 12, borderRadius: 11, borderColor: "#343442", borderWidth: 1, backgroundColor: "#14141E" },
  triggerOpen: { borderColor: "#8F73CD" },
  triggerText: { color: "#F8F7FC", fontWeight: "600", fontSize: 15 },
  accent: { color: "#C6ABFF", fontSize: 14, fontWeight: "700" },
  calendar: { backgroundColor: "#171325", borderColor: "#3B3056", borderWidth: 1, borderRadius: 15, padding: 8, gap: 2 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 5 },
  arrow: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 9, backgroundColor: "#2C2240" },
  arrowText: { color: "#DDCCFF", fontSize: 25 },
  month: { flexShrink: 1, textAlign: "center", color: "#F8F7FC", fontSize: 15, fontWeight: "800", textTransform: "capitalize" },
  row: { flexDirection: "row", gap: 2 },
  weekday: { flex: 1, minWidth: 0, textAlign: "center", paddingVertical: 6, color: "#B6B4C5", fontSize: 11 },
  cell: { flex: 1, minWidth: 0, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  day: { color: "#F8F7FC", fontSize: 14, fontVariant: ["tabular-nums"] },
  today: { borderColor: "#8F73CD", borderWidth: 1 },
  selected: { backgroundColor: "#BFA5FF" },
  selectedText: { color: "#170E28", fontWeight: "800" },
  disabled: { opacity: 0.38 },
  todayButton: { alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 14 },
});
