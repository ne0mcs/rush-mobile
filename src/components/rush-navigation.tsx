import { useGlobalSearchParams, usePathname, useRouter, type Href } from "expo-router";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { RushReminderBridge } from "./rush-reminders";
import { useCheckinBadge } from "./use-checkin-badge";
import { useSleepReminder } from "./use-sleep-reminder";

type Section = { label: string; key: string; flag?: string };
type Module = { label: string; key: string; icon: string; flag?: string; sections?: Section[] };

export const rushModules: Module[] = [
  { key: "accueil", label: "Aujourd’hui", icon: "⌂" },
  { key: "calendrier", label: "Calendrier", icon: "▦" },
  { key: "bilan", label: "Bilan", icon: "✓", flag: "daily_checkin_enabled" },
  { key: "sport", label: "Sport", icon: "↗", flag: "sport_enabled", sections: [
    { key: "programme", label: "Programme", flag: "sport_program_enabled" },
    { key: "running", label: "Running", flag: "sport_running_enabled" },
    { key: "progression", label: "Progression", flag: "sport_progress_enabled" },
  ] },
  { key: "sante", label: "Santé", icon: "♡", flag: "health_enabled", sections: [
    { key: "nutrition", label: "Nutrition", flag: "health_nutrition_enabled" },
    { key: "complements", label: "Compléments", flag: "health_supplements_enabled" },
    { key: "sommeil", label: "Sommeil", flag: "health_sleep_enabled" },
  ] },
  { key: "finances", label: "Finances", icon: "₣", flag: "finances_enabled", sections: [
    { key: "vue-ensemble", label: "Vue d’ensemble", flag: "finance_overview_enabled" },
    { key: "comptes", label: "Comptes", flag: "finance_accounts_enabled" },
    { key: "transactions", label: "Transactions", flag: "finance_transactions_enabled" },
    { key: "budgets", label: "Budgets", flag: "finance_budgets_enabled" },
    { key: "factures", label: "Factures", flag: "finance_bills_enabled" },
    { key: "dettes", label: "Dettes", flag: "finance_debts_enabled" },
  ] },
  { key: "projets", label: "Projets", icon: "◎", flag: "projects_enabled" },
  { key: "objectifs", label: "Objectifs", icon: "◇", flag: "goals_enabled" },
  { key: "parametres", label: "Paramètres", icon: "⚙" },
];
const flags = rushModules.flatMap((module) =>
  [module.flag, ...(module.sections ?? []).map((section) => section.flag)],
).filter((flag): flag is string => !!flag);
type Preferences = Partial<Record<string, boolean>>;
type PreferenceState = { owner: string; values: Preferences };
type Navigation = {
  owner: string | null;
  ready: boolean;
  saving: boolean;
  error: string;
  enabled: (flag: string | undefined) => boolean;
  setEnabled: (flag: string, value: boolean) => Promise<void>;
  reload: () => void;
};

const NavigationContext = createContext<Navigation | null>(null);
export function useRushNavigation() {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error("Navigation Rush indisponible");
  return navigation;
}

export function RushNavigationProvider({ children }: { children: ReactNode }) {
  const [owner, setOwner] = useState<string | null>(null);
  const [state, setState] = useState<PreferenceState | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const authUser = useRef<string | null>(null);
  const updating = useRef(false);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const userId = session?.user.id ?? null;
      authUser.current = userId;
      setOwner(userId);
    });
    const app = AppState.addEventListener("change", (status) => {
      if (status === "active") setRefresh((current) => current + 1);
    });
    return () => {
      data.subscription.unsubscribe();
      app.remove();
    };
  }, []);

  useEffect(() => {
    if (!owner) return;
    const id = owner;
    let active = true;
    async function load() {
      const { data, error: loadError } = await supabase.from("user_module_preferences")
        .select(flags.join(",")).eq("user_id", id).maybeSingle();
      if (!active || updating.current || authUser.current !== id) return;
      if (loadError) {
        setError(loadError.message);
        return;
      }
      setError("");
      setState({ owner: id, values: (data ?? {}) as Preferences });
    }
    void load().catch(() => {
      if (active && authUser.current === id) setError("Préférences indisponibles.");
    });
    return () => { active = false; };
  }, [owner, refresh]);

  const ready = state?.owner === owner && owner !== null;
  const values = ready ? state.values : {};
  const enabled = (flag: string | undefined) => !flag || values[flag] !== false;

  async function setEnabled(flag: string, value: boolean) {
    if (!owner || !ready || updating.current || !flags.includes(flag)) return;
    updating.current = true;
    setSaving(true);
    setError("");
    try {
      const { error: saveError } = await supabase.from("user_module_preferences")
        .upsert({ user_id: owner, [flag]: value }, { onConflict: "user_id" });
      if (saveError) throw saveError;
      if (authUser.current === owner) {
        setState((previous) => ({
          owner,
          values: { ...(previous?.owner === owner ? previous.values : {}), [flag]: value },
        }));
      }
    } catch {
      if (authUser.current === owner) setError("Enregistrement impossible. Réessaie.");
    } finally {
      updating.current = false;
      setSaving(false);
    }
  }

  return (
    <NavigationContext.Provider value={{ owner, ready, saving, error, enabled, setEnabled,
      reload: () => setRefresh((current) => current + 1) }}>
      <RushReminderBridge owner={owner} ready={ready} enabled={{
        bilan: enabled("health_enabled") && enabled("daily_checkin_enabled"),
        nuit: enabled("health_enabled") && enabled("health_sleep_enabled"),
        calendrier: true,
        factures: enabled("finances_enabled") && enabled("finance_bills_enabled"),
        complements: enabled("health_enabled") && enabled("health_supplements_enabled"),
      }} />
      {children}
    </NavigationContext.Provider>
  );
}

const sleepShortcut: Module = { key: "ma-nuit", label: "Ma nuit", icon: "☾" };

function destination(module: Module, section?: Section): Href {
  if (module.key === sleepShortcut.key) return { pathname: "/module", params: { categorie: "sante", section: "sommeil" } } as Href;
  if (module.key === "accueil") return "/";
  if (module.key === "sport") return { pathname: "/sport", params: { section: section?.key ?? "programme" } } as Href;
  return { pathname: "/module", params: { categorie: module.key, section: section?.key ?? "" } } as Href;
}

export function RushBottomBar() {
  const { owner, enabled, ready } = useRushNavigation();
  const router = useRouter();
  const pathname = usePathname();
  const { categorie, section } = useGlobalSearchParams<{ categorie?: string; section?: string }>();
  const [menu, setMenu] = useState<Module | null>(null);
  const checkinReady = useCheckinBadge(owner, enabled("daily_checkin_enabled") && enabled("health_enabled"));
  const visible = rushModules.filter((module) =>
    enabled(module.flag) && (module.key !== "bilan" || enabled("health_enabled")) &&
    (!module.sections || module.sections.some((section) => enabled(section.flag))),
  );
  const sleepDue = useSleepReminder(owner, ready && enabled("health_enabled") && enabled("health_sleep_enabled"));
  const items = sleepDue ? visible.flatMap(module => module.key === "accueil" ? [module, sleepShortcut] : [module]) : visible;
  if (!owner) return null;

  function navigate(module: Module, section?: Section) {
    setMenu(null);
    router.navigate(destination(module, section));
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.bar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.items}>
        {items.map((module) => {
          const sleepSelected = sleepDue && pathname === "/module" && categorie === "sante" && section === "sommeil";
          const selected = (module.key === sleepShortcut.key && sleepSelected) ||
            (module.key === "accueil" && pathname === "/") ||
            (module.key === "sport" && pathname === "/sport") ||
            (pathname === "/module" && module.key === categorie && !sleepSelected);
          const showDot = module.key === sleepShortcut.key || (module.key === "bilan" && checkinReady);
          return (
            <Pressable key={module.key} accessibilityRole="button"
              accessibilityLabel={module.key === sleepShortcut.key ? "Ma nuit, disponible à renseigner" : showDot ? "Bilan, disponible à compléter" : module.label}
              accessibilityState={{ selected }} onPress={() => module.sections ? setMenu(module) : navigate(module)}
              style={[styles.item, selected && styles.active]}>
              <View style={styles.iconWrap}>
                <Text style={[styles.icon, selected && styles.selected]}>{module.icon}</Text>
                {showDot && <View style={styles.badge} />}
              </View>
              <Text style={[styles.label, selected && styles.selected]}>{module.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <Modal visible={menu !== null} transparent animationType="slide" onRequestClose={() => setMenu(null)}>
        <View style={styles.overlay}>
          <Pressable accessibilityLabel="Fermer le menu" style={StyleSheet.absoluteFill} onPress={() => setMenu(null)} />
          <SafeAreaView edges={["bottom"]} style={styles.sheet}>
            <Text style={styles.title}>{menu?.label}</Text>
            {menu?.sections?.filter((section) => enabled(section.flag)).map((section) => (
              <Pressable key={section.key} accessibilityRole="button" style={styles.sheetRow}
                onPress={() => navigate(menu, section)}>
                <Text style={styles.sheetLabel}>{section.label}</Text>
                <Text style={styles.selected}>›</Text>
              </Pressable>
            ))}
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: "#14141E", borderTopColor: "#292936", borderTopWidth: 1 },
  items: { paddingHorizontal: 6, paddingVertical: 5, gap: 3 },
  item: { minWidth: 70, minHeight: 50, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", gap: 2, borderRadius: 9 },
  active: { backgroundColor: "#242033" },
  iconWrap: { alignItems: "center", minWidth: 22, position: "relative" },
  badge: { position: "absolute", top: 0, right: -5, width: 10, height: 10, borderRadius: 5,
    backgroundColor: "#FF5265", borderColor: "#14141E", borderWidth: 1 },
  icon: { color: "#9896A8", fontSize: 20 },
  label: { color: "#9896A8", fontSize: 10, fontWeight: "700" },
  selected: { color: "#A78BFA" },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#0009" },
  sheet: { backgroundColor: "#14141E", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  title: { color: "#F8F7FC", fontSize: 23, fontWeight: "800", marginBottom: 14 },
  sheetRow: { minHeight: 49, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderTopWidth: 1, borderTopColor: "#292936" },
  sheetLabel: { color: "#F8F7FC", fontSize: 16, fontWeight: "600" },
});
