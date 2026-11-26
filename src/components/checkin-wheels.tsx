import { useRef, useState, type ComponentRef } from "react";
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const C = { text: "#F8F7FC", muted: "#ABA8BD", accent: "#C6ABFF", border: "#2C2939", inset: "#100E19", focus: "#281F3E", card: "#14141E" };
const scores = ["–", "1", "2", "3", "4", "5"];
const hours = Array.from({ length: 25 }, (_, index) => String(index));
const minutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0"));
const lastMinute = minutes.slice(0, 1);
const ROW = 44;
const SCORE_WIDTH = 48;

type WheelProps = {
  label: string;
  values: string[];
  selected: number;
  onPick: (index: number) => void;
  horizontal?: boolean;
  unit?: string;
  disabled?: boolean;
};

function Wheel({ label, values, selected, onPick, horizontal = false, unit, disabled = false }: WheelProps) {
  const step = horizontal ? SCORE_WIDTH : ROW;
  const [width, setWidth] = useState(0);
  const [initialOffset] = useState(() => horizontal ? { x: selected * step, y: 0 } : { x: 0, y: selected * step });
  const [position] = useState(() => new Animated.Value(selected * step));
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const current = useRef(selected);
  const target = useRef<number | null>(null);
  const dimension = horizontal ? width : ROW * 3;
  const inset = Math.max(0, (dimension - step) / 2);

  function pick(index: number) {
    if (current.current === index) return;
    current.current = index;
    onPick(index);
  }

  function move(index: number) {
    if (disabled) return;
    const next = Math.max(0, Math.min(values.length - 1, index));
    target.current = next;
    pick(next);
    scroll.current?.scrollTo(horizontal ? { x: next * step, animated: true } : { y: next * step, animated: true });
  }

  return (
    <View style={[s.wheel, horizontal ? s.horizontal : s.vertical]}
      onLayout={horizontal ? event => setWidth(event.nativeEvent.layout.width) : undefined}
      accessible accessibilityRole="adjustable" accessibilityLabel={label}
      accessibilityValue={{ text: horizontal ? selected ? `${values[selected]} sur 5` : "Non renseigné" : `${values[selected]} ${unit}` }}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={event => {
        if (event.nativeEvent.actionName === "increment") move(current.current + 1);
        if (event.nativeEvent.actionName === "decrement") move(current.current - 1);
      }}>
      <View pointerEvents="none" style={[s.highlight, horizontal
        ? { width: step, alignSelf: "center", top: 4, bottom: 4 }
        : { height: step, top: ROW, left: 2, right: 2 }]} />
      {dimension > 0 && (
        <Animated.ScrollView ref={scroll} horizontal={horizontal} contentOffset={initialOffset}
          contentContainerStyle={horizontal ? { paddingHorizontal: inset } : { paddingVertical: inset }}
          scrollEnabled={!disabled && values.length > 1} bounces={false}
          showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}
          snapToInterval={step} decelerationRate="fast"
          contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false}
          scrollEventThrottle={16} onScrollBeginDrag={() => { target.current = null; }}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: horizontal ? { x: position } : { y: position } } }],
            { useNativeDriver: true, listener: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
              if (disabled) return;
              const offset = horizontal ? event.nativeEvent.contentOffset.x : event.nativeEvent.contentOffset.y;
              const next = Math.max(0, Math.min(values.length - 1, Math.round(offset / step)));
              if (target.current !== null) {
                if (Math.abs(offset - target.current * step) < 1) target.current = null;
                return;
              }
              pick(next);
            } })}
          importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {values.map((value, index) => {
            const inputRange = [(index - 2) * step, (index - 1) * step, index * step, (index + 1) * step, (index + 2) * step];
            const opacity = position.interpolate({ inputRange, outputRange: [0.2, 0.5, 1, 0.5, 0.2], extrapolate: "clamp" });
            const scale = position.interpolate({ inputRange, outputRange: [0.7, 0.84, 1, 0.84, 0.7], extrapolate: "clamp" });
            return (
              <Pressable key={value} accessible={false} disabled={disabled} onPress={() => move(index)}
                style={[s.item, horizontal ? { width: step, height: 54 } : { height: step }]}>
                <Animated.Text style={[s.number, selected === index && s.selected, { opacity, transform: [{ scale }] }]}>
                  {value}
                </Animated.Text>
              </Pressable>
            );
          })}
        </Animated.ScrollView>
      )}
    </View>
  );
}

export function ScoreWheel({ label, value, disabled, onPick }: {
  label: string; value: number | null; disabled: boolean; onPick: (value: number | null) => void;
}) {
  return <Wheel horizontal label={label} values={scores} selected={value ?? 0} disabled={disabled} onPick={index => onPick(index || null)} />;
}

export function DurationWheelField({ label, value, disabled, onChange }: {
  label: string; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const parsed = value !== "" && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 1440 ? Number(value) : null;
  const formatted = parsed === null ? "Choisir la durée" : `${Math.floor(parsed / 60)} h ${minutes[parsed % 60]} min`;
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${formatted}`} accessibilityState={{ disabled, expanded: open }}
        disabled={disabled} onPress={() => setOpen(true)} style={({ pressed }) => [s.trigger, (disabled || pressed) && s.dim]}>
        <Text style={parsed === null ? s.muted : s.label}>{formatted}</Text>
        <Text style={s.chevron}>›</Text>
      </Pressable>
      {open && <DurationSheet label={label} initial={parsed ?? 0} onClose={() => setOpen(false)} onPick={total => {
        onChange(String(total));
        setOpen(false);
      }} />}
    </View>
  );
}

function DurationSheet({ label, initial, onClose, onPick }: {
  label: string; initial: number; onClose: () => void; onPick: (total: number) => void;
}) {
  const [hour, setHour] = useState(() => Math.floor(initial / 60));
  const [minute, setMinute] = useState(() => initial % 60);
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.overlay}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={onClose} />
        <SafeAreaView edges={["bottom", "left", "right"]} style={s.sheet} accessibilityViewIsModal>
          <View style={s.grabber} />
          <View style={s.header}>
            <Pressable accessibilityRole="button" onPress={onClose} style={s.cancel}><Text style={s.action}>Annuler</Text></Pressable>
            <Text accessibilityRole="header" style={s.title}>{label}</Text>
          </View>
          <View style={s.columns}>
            <View style={s.column}>
              <Text style={s.unit}>Heures</Text>
              <Wheel label={`${label}, heures`} unit="heures" values={hours} selected={hour}
                onPick={setHour} />
            </View>
            <View style={s.column}>
              <Text style={s.unit}>Minutes</Text>
              <Wheel key={hour === 24 ? "maximum" : "normal"} label={`${label}, minutes`} unit="minutes"
                values={hour === 24 ? lastMinute : minutes} selected={hour === 24 ? 0 : minute} disabled={hour === 24}
                onPick={setMinute} />
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={() => onPick(hour === 24 ? 1440 : hour * 60 + minute)} style={s.confirm}>
            <Text style={s.confirmText}>Valider la durée</Text>
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  wheel: { backgroundColor: C.inset, borderRadius: 13, overflow: "hidden" },
  horizontal: { height: 54 },
  vertical: { height: ROW * 3 },
  highlight: { position: "absolute", backgroundColor: C.focus, borderColor: "#513D73", borderWidth: 1, borderRadius: 10 },
  item: { alignItems: "center", justifyContent: "center" },
  number: { color: C.text, fontSize: 23, fontWeight: "700", fontVariant: ["tabular-nums"] },
  selected: { color: C.accent, fontWeight: "800" },
  field: { gap: 5 },
  label: { color: C.text, fontSize: 15, fontWeight: "700" },
  muted: { color: C.muted, fontSize: 14 },
  trigger: { minHeight: 46, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: C.border,
    backgroundColor: C.inset, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  chevron: { color: C.accent, fontSize: 23 },
  dim: { opacity: 0.55 },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(4,3,9,0.62)" },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: C.border,
    width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14, gap: 12 },
  grabber: { backgroundColor: "#524B62", width: 34, height: 4, borderRadius: 3, alignSelf: "center" },
  header: { flexDirection: "row", alignItems: "center", gap: 14 },
  cancel: { minHeight: 44, justifyContent: "center" },
  title: { color: C.text, fontSize: 19, fontWeight: "800", flex: 1, textAlign: "right" },
  action: { color: C.accent, fontSize: 14, fontWeight: "700" },
  columns: { flexDirection: "row", gap: 8 },
  column: { flex: 1, gap: 6 },
  unit: { color: C.muted, fontSize: 13, textAlign: "center" },
  confirm: { minHeight: 48, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  confirmText: { color: "#190F2C", fontSize: 15, fontWeight: "800" },
});
