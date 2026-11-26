import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRef, type ComponentRef } from "react";
import { RushProjects } from "../components/rush-projects";
import { FinanceSections } from "../components/finance-sections";
import { FinanceOverview } from "../components/finance-overview";
import { RushGoals } from "../components/rush-goals";
import { RushCalendar } from "../components/rush-calendar";
import { DailyCheckin } from "../components/daily-checkin";
import { NutritionJournal } from "../components/nutrition-journal";
import { SleepJournal } from "../components/sleep-journal";
import { Supplements } from "../components/supplements";
import { rushModules, useRushNavigation } from "../components/rush-navigation";
import { RushReminderSettings } from "../components/rush-reminders";

export default function ModuleScreen() {
  const { categorie, section } = useLocalSearchParams<{ categorie?: string; section?: string }>();
  const { owner, ready, error, saving, enabled, setEnabled, reload } = useRushNavigation();
  const router = useRouter();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const module = rushModules.find((item) => item.key === categorie);
  const child = module?.sections?.find((item) => item.key === section);
  const settings = module?.key === "parametres";
  const visible = !!module && enabled(module.flag) && enabled(child?.flag) &&
    (module.key !== "bilan" || enabled("health_enabled"));
  const groups = rushModules.filter((item) => item.flag || item.sections);
  const toggle = (label: string, flag: string, childRow = false) => (
    <View key={flag} style={[styles.row, childRow && styles.child]}>
      <Text style={styles.label}>{label}</Text>
      <Switch accessibilityLabel={label} value={enabled(flag)} disabled={!ready || saving}
        onValueChange={(on) => void setEnabled(flag, on)}
        trackColor={{ false: "#292936", true: "#6952A0" }} />
    </View>
  );

  return (
    <SafeAreaView edges={owner ? ["top", "left", "right"] : ["top", "bottom", "left", "right"]} style={styles.screen}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.navigate("/")} style={styles.home}>
          <Text style={styles.action}>‹ Accueil</Text>
        </Pressable>
        {(!owner || !visible || (module?.key !== "projets" && module?.key !== "objectifs")) && <Text style={styles.title}>{child?.label ?? module?.label ?? "Rush"}</Text>}
        {!owner ? <Text style={styles.muted}>Connecte-toi depuis l’accueil pour ouvrir ce module.</Text>
          : settings ? (
            <>
              <Text style={styles.muted}>Choisis les sections affichées dans Rush. Ces réglages sont partagés avec le web.</Text>
              {!!error && <Pressable onPress={reload}><Text style={styles.action}>{error} Réessayer</Text></Pressable>}
              <RushReminderSettings owner={owner} />
              {groups.map((item) => (
                <View key={item.key} style={styles.group}>
                  {item.flag && toggle(item.label, item.flag)}
                  {item.key === "sante" && toggle("Bilan", "daily_checkin_enabled", true)}
                  {item.sections?.filter((entry) => entry.flag).map((entry) =>
                    entry.flag ? toggle(entry.label, entry.flag, true) : null,
                  )}
                </View>
              ))}
            </>
          ) : visible && module?.key === "finances" && (child?.key ?? "vue-ensemble") === "vue-ensemble" && enabled("finance_overview_enabled") ? (
            <FinanceOverview key={owner} owner={owner}
              openSection={key => router.navigate({ pathname: "/module", params: { categorie: "finances", section: key } })}
              sections={(module.sections ?? []).filter(item => item.key !== "vue-ensemble" && enabled(item.flag))} />
          ) : visible && module?.key === "finances" && child ? (
            <FinanceSections key={owner + "/" + child.key} owner={owner} section={child.key} />
          ) : visible && module?.key === "projets" ? (
            <RushProjects key={owner} owner={owner} scrollToTop={() => scroll.current?.scrollTo({ y: 0, animated: false })} />
          ) : visible && module?.key === "objectifs" ? (
            <RushGoals key={owner} owner={owner} />
          ) : visible && module?.key === "calendrier" ? (
            <RushCalendar key={owner} owner={owner} />
          ) : visible && module?.key === "bilan" ? (
            <DailyCheckin key={owner} owner={owner} />
          ) : visible && module?.key === "sante" && child?.key === "nutrition" ? (
            <NutritionJournal key={owner} owner={owner} />
          ) : visible && module?.key === "sante" && child?.key === "complements" ? (
            <Supplements key={owner} owner={owner} />
          ) : visible && module?.key === "sante" && child?.key === "sommeil" ? (
            <SleepJournal key={owner} owner={owner} />
          ) : <Text style={styles.muted}>{visible ? "Cet écran sera ajouté à Rush iOS au fur et à mesure." : "Ce module est masqué dans tes paramètres."}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#09090F" },
  content: { padding: 22, gap: 15 },
  home: { minHeight: 44, justifyContent: "center" },
  title: { color: "#F8F7FC", fontSize: 31, fontWeight: "800" },
  muted: { color: "#9896A8", fontSize: 14, lineHeight: 21 },
  group: { backgroundColor: "#14141E", borderRadius: 14, paddingHorizontal: 13 },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  child: { marginLeft: 12, borderTopColor: "#292936", borderTopWidth: 1 },
  label: { color: "#F8F7FC", flex: 1, fontSize: 14 },
  action: { color: "#A78BFA", fontSize: 14, fontWeight: "700" },
});
