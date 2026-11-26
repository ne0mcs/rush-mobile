import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { remindersChanged } from "./reminder-events";
import { DateCalendarField } from "./date-calendar-field";

const TABLES = {
  comptes: "finance_accounts",
  transactions: "finance_transactions",
  budgets: "finance_monthly_budgets",
  factures: "finance_recurring_items",
  dettes: "finance_debts",
} as const;
type Section = keyof typeof TABLES;
type Row = {
  id: string; name?: string; account_id?: string | null; account_type?: string; currency?: string; starting_balance?: number; is_active?: boolean;
  transaction_type?: string; transaction_date?: string; amount?: number; category?: string; description?: string; notes?: string | null;
  updated_at?: string; debt_id?: string | null; item_type?: string; frequency?: string; next_due_date?: string; urgent_before_days?: number;
  last_paid_at?: string | null; creditor?: string | null; initial_amount?: number; remaining_amount?: number; monthly_payment?: number;
  interest_rate?: number; next_payment_date?: string | null; status?: string; month?: string; spending_limit?: number | null; savings_target?: number;
  category_limits?: Record<string, number>;
};
const EXPENSE = ["Logement", "Alimentation", "Transport", "Factures", "Abonnements", "Santé", "Sport", "Loisirs", "Shopping", "Animaux", "Dettes", "Impôts", "Autre"];
const INCOME = ["Salaire", "Pourboires", "Prime", "Remboursement", "Vente", "Revenu complémentaire", "Autre"];
const ACCOUNTS = [["checking", "Courant"], ["savings", "Épargne"], ["cash", "Espèces"], ["other", "Autre"]] as const;
const FREQUENCIES = [["once", "Une fois"], ["weekly", "Chaque semaine"], ["monthly", "Chaque mois"], ["quarterly", "Chaque trimestre"], ["yearly", "Chaque année"]] as const;
const SECTION_LABELS = { comptes: "Mes comptes", transactions: "Mes mouvements", budgets: "Budget par catégorie", factures: "Mes échéances", dettes: "Mes dettes" };
const CREATE = { comptes: "Ajouter un compte", transactions: "Ajouter un mouvement", budgets: "Fixer un plafond", factures: "Ajouter une échéance", dettes: "Ajouter une dette" };
const tone = { bg: "#09090F", card: "#14141E", soft: "#1A1726", border: "#302843", white: "#F8F7FC", muted: "#ABA8BD", accent: "#C6ABFF", tint: "#251C39", green: "#91EAB2", red: "#FFA4AE", amber: "#FFD49E" };
const monthFormat = new Intl.DateTimeFormat("fr-CH", { month: "short", year: "numeric", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("fr-CH", { day: "numeric", month: "short", timeZone: "UTC" });
const zone = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });
const formats = new Map<string, Intl.NumberFormat>();

type Draft = { row?: Row; mode: "edit" | "payment" | "category"; values: Record<string, string>; requestId?: string };
type Snapshot = { rows: Row[]; accounts: Row[]; movements: Row[]; date: string };
type Payment = { p_action: "add"; p_payment_id: string; p_kind: "facture" | "dette"; p_target_id: string; p_account_id: string; p_date: string; p_amount_cents?: number };

function todayKey() {
  const parts = zone.formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
}
function money(value: number, currency = "CHF") {
  if (!formats.has(currency)) formats.set(currency, new Intl.NumberFormat("fr-CH", /^[A-Z]{3}$/.test(currency)
    ? { style: "currency", currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  return formats.get(currency)!.format(value / 100);
}
function minor(value: number | undefined | null) {
  return Math.round(Number(value ?? 0) * 100);
}
function dateLabel(value?: string | null) {
  return value ? dayFormat.format(new Date(value + "T00:00:00Z")) : "Sans date";
}
function normalized(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}
function number(value: string | undefined, label: string, limit: { min: number; max?: number; whole?: boolean }, blank = false) {
  const raw = (value ?? "").trim().replace(/[’'\s]/g, "").replace(",", ".");
  if (blank && !raw) return 0;
  const result = Number(raw);
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(raw) || !Number.isFinite(result) || result < limit.min ||
      result > (limit.max ?? 999_999_999) || (limit.whole && !Number.isInteger(result))) throw new Error(`${label} invalide.`);
  return result;
}
function required(value: string | undefined, label: string) {
  if (!value?.trim()) throw new Error(`Renseigne ${label}.`);
  return value.trim();
}
function paymentId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, letter => {
    const digit = Math.floor(Math.random() * 16);
    return (letter === "x" ? digit : (digit & 3) | 8).toString(16);
  });
}
function linked(row: Row) {
  return !!row.debt_id || (row.description ?? "").startsWith("Remboursement ·") || normalized(row.notes ?? "").includes("depuis les elements planifies");
}

async function readPages(table: string, owner: string, active: () => boolean, filters: { key: string; op: "eq" | "gte" | "lt"; value: string }[] = []) {
  const rows: Row[] = [];
  const size = 500;
  for (let start = 0; active(); start += size) {
    let query = supabase.from(table).select("*").eq("user_id", owner);
    for (const { key, op, value } of filters) {
      query = op === "eq" ? query.eq(key, value) : op === "gte" ? query.gte(key, value) : query.lt(key, value);
    }
    const { data, error } = await query.order("id").range(start, start + size - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as Row[]));
    if ((data?.length ?? 0) < size) break;
  }
  return rows;
}
function balance(account: Row, movements: Row[]) {
  return movements.reduce((total, item) => item.account_id !== account.id ? total
    : total + minor(item.amount) * (item.transaction_type === "income" ? 1 : -1), minor(account.starting_balance));
}

export function FinanceSections({ owner, section }: { owner: string; section: string }) {
  if (!(section in TABLES)) return null;
  return <FinanceSection owner={owner} section={section as Section} />;
}
function FinanceSection({ owner, section }: { owner: string; section: Section }) {
  const [today, setToday] = useState(todayKey);
  const [state, setState] = useState<Snapshot | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [monthFilter, setMonthFilter] = useState(today.slice(0, 7));
  const [accountFilter, setAccountFilter] = useState("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [calendar, setCalendar] = useState<string | null>(null);
  const lock = useRef(false);
  const revision = useRef(0);
  const payment = useRef<Payment | null>(null);
  const month = today.slice(0, 7) + "-01";

  function refresh() {
    setToday(todayKey());
    setAttempt(value => value + 1);
  }

  useEffect(() => {
    let mounted = true;
    const request = revision.current;
    const active = () => mounted && revision.current === request;
    async function load() {
      try {
        const filters = section === "budgets" ? [{ key: "month", op: "eq", value: month }] as const : [];
        const [rows, accounts, moves] = await Promise.all([
          readPages(TABLES[section], owner, active, [...filters]),
          section === "comptes" ? Promise.resolve([]) : readPages("finance_accounts", owner, active),
          section === "comptes" || section === "budgets" || section === "dettes"
            ? readPages("finance_transactions", owner, active, section === "budgets" ? [{ key: "transaction_date", op: "gte", value: month }] : [])
            : Promise.resolve([]),
        ]);
        if (!active()) return;
        setState({ rows, accounts: section === "comptes" ? rows : accounts, movements: section === "transactions" ? rows : moves, date: today });
        setLoadError("");
      } catch {
        if (active()) setLoadError("Impossible de charger les données. Actualise pour réessayer.");
      }
    }
    void load();
    return () => { mounted = false; };
  }, [owner, section, month, today, attempt]);

  const accounts = state?.accounts ?? [];
  const activeAccounts = accounts.filter(row => row.is_active);
  const account = (id?: string | null) => accounts.find(row => row.id === id);
  const rows = state?.rows ?? [];
  const monthExpenses = (state?.movements ?? []).filter(row => row.transaction_type === "expense" && row.transaction_date?.slice(0, 7) === month.slice(0, 7));
  const budget = rows[0];
  const limits = budget?.category_limits ?? {};
  const months = [...new Set([month.slice(0, 7), ...rows.flatMap(row => row.transaction_date ? [row.transaction_date.slice(0, 7)] : [])])].sort().reverse();
  const knownChf = monthExpenses.every(row => account(row.account_id)?.currency === "CHF");

  function open(row?: Row, mode: Draft["mode"] = "edit", category = "") {
    if (lock.current) return;
    setError("");
    payment.current = null;
    setCalendar(null);
    const values = Object.fromEntries(Object.entries(row ?? {}).map(([key, value]) => [key, typeof value === "object" || value == null ? "" : String(value)]));
    if (!row) Object.assign(values, {
      account_type: "checking", account_id: activeAccounts[0]?.id ?? "", transaction_type: "expense",
      item_type: "expense", category: "", frequency: "monthly", next_due_date: today, transaction_date: today, urgent_before_days: "3",
    });
    if (mode === "category") Object.assign(values, { category, limit: category && limits[category] != null ? String(limits[category]) : "" });
    if (mode === "payment") Object.assign(values, {
      account_id: section === "factures" ? row?.account_id ?? "" : activeAccounts.find(item => item.currency === "CHF")?.id ?? "",
      payment_date: today,
      amount: section === "dettes" ? String(Math.min(Number(row?.monthly_payment) || Number(row?.remaining_amount), Number(row?.remaining_amount))) : String(row?.amount ?? ""),
    });
    setDraft({ row, mode, values, requestId: mode === "payment" ? paymentId() : undefined });
  }

  async function run(write: () => Promise<void>, close = true) {
    if (lock.current) return;
    lock.current = true;
    revision.current += 1;
    setBusy(true);
    setError("");
    try {
      await write();
      if (section === "factures") remindersChanged(owner);
      if (close) setDraft(null);
      refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Écriture non confirmée. Actualise et vérifie tes données.");
      refresh();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function save() {
    if (!draft) return;
    const { row, mode, values: v } = draft;
    if (mode === "payment") {
      if (!row || !draft.requestId) return;
      void run(async () => {
        if (!payment.current) {
          const selected = activeAccounts.find(item => item.id === v.account_id);
          if (!selected) throw new Error("Choisis un compte actif.");
          if (section === "factures" && selected.id !== row.account_id) throw new Error("Associe d’abord cette échéance à ce compte.");
          if (section === "dettes" && selected.currency !== "CHF") throw new Error("Choisis un compte en CHF.");
          if (!v.payment_date || v.payment_date > todayKey()) throw new Error("Choisis une date de paiement valide.");
          const amount = section === "dettes" ? number(v.amount, "Le montant", { min: 0.01, max: Number(row.remaining_amount) }) : null;
          payment.current = { p_action: "add", p_payment_id: draft.requestId!, p_kind: section === "factures" ? "facture" : "dette",
            p_target_id: row.id, p_account_id: selected.id, p_date: v.payment_date, ...(amount === null ? {} : { p_amount_cents: minor(amount) }) };
        }
        const result = await supabase.rpc("rush_finance_payment_v1", payment.current);
        if (result.error || result.data?.confirme !== true) throw new Error("Paiement non confirmé. Réessaie avec la même référence ou vérifie les mouvements.");
      });
      return;
    }
    void run(async () => {
      if (section === "budgets") {
        if (todayKey().slice(0, 7) + "-01" !== month) throw new Error("Le mois a changé. Ferme puis rouvre le budget.");
        const category = required(v.category, "la catégorie");
        const limit = number(v.limit, "Le plafond", { min: 0.01 });
        await writeBudget({ ...limits, [category]: limit });
        return;
      }
      let payload: Record<string, string | number | null>;
      switch (section) {
        case "comptes":
          payload = { name: required(v.name, "le nom"), account_type: required(v.account_type, "le type"),
            starting_balance: number(v.starting_balance, "Le solde de départ", { min: -999_999_999 }, true),
            ...(row ? {} : { currency: "CHF" }) };
          break;
        case "transactions":
          if (row && linked(row)) throw new Error("Ce mouvement est lié à un paiement.");
          if (!activeAccounts.some(item => item.id === v.account_id) && row?.account_id !== v.account_id) throw new Error("Choisis un compte actif.");
          payload = { account_id: required(v.account_id, "le compte"), transaction_type: v.transaction_type,
            description: required(v.description, "le libellé"), amount: number(v.amount, "Le montant", { min: 0.01 }),
            transaction_date: required(v.transaction_date, "la date"), category: required(v.category, "la catégorie"), notes: v.notes?.trim() || null };
          break;
        case "factures":
          payload = { account_id: v.account_id || null, item_type: v.item_type, name: required(v.name, "le libellé"),
            amount: number(v.amount, "Le montant", { min: 0.01 }), category: required(v.category, "la catégorie"),
            frequency: v.frequency, next_due_date: required(v.next_due_date, "la date"),
            urgent_before_days: number(v.urgent_before_days, "Le délai", { min: 0, max: 365, whole: true }, true), notes: v.notes?.trim() || null };
          break;
        case "dettes": {
          const amount = number(v.remaining_amount, "Le montant restant", { min: 0.01 });
          payload = { name: required(v.name, "le libellé"), creditor: v.creditor?.trim() || null,
            initial_amount: Math.max(Number(row?.initial_amount ?? 0), amount), remaining_amount: amount,
            monthly_payment: number(v.monthly_payment, "La mensualité", { min: 0 }, true),
            interest_rate: number(v.interest_rate, "Le taux", { min: 0, max: 100 }, true),
            next_payment_date: v.next_payment_date || null, notes: v.notes?.trim() || null, status: "active" };
          break;
        }
      }
      const table = supabase.from(TABLES[section]);
      let query = row ? table.update(payload).eq("id", row.id).eq("user_id", owner) : table.insert({ ...payload, user_id: owner });
      if (row?.updated_at) query = query.eq("updated_at", row.updated_at);
      const { data, error } = await query.select("id").single();
      if (error || !data) throw new Error("Enregistrement non confirmé. Actualise avant de réessayer.");
    });
  }

  async function writeBudget(values: Record<string, number>) {
    const table = supabase.from(TABLES.budgets);
    const query = budget
      ? table.update({ category_limits: values }).eq("user_id", owner).eq("id", budget.id).eq("updated_at", budget.updated_at)
      : table.insert({ month, user_id: owner, category_limits: values, savings_target: 0 });
    const { data, error } = await query.select("id").single();
    if (error || !data) throw new Error("Budget non confirmé. Actualise avant de réessayer.");
  }

  function remove(row: Row) {
    if (section === "transactions" && linked(row)) return;
    Alert.alert("Supprimer cette entrée ?", row.name ?? row.description ?? "", [
      { text: "Annuler", style: "cancel" },
      { text: "Supprimer", style: "destructive", onPress: () => void run(async () => {
        let query = supabase.from(TABLES[section]).delete().eq("id", row.id).eq("user_id", owner);
        if (row.updated_at) query = query.eq("updated_at", row.updated_at);
        const result = await query.select("id").single();
        if (result.error || !result.data) throw new Error("Suppression non confirmée. Actualise avant de réessayer.");
      }) },
    ]);
  }
  function toggleArchive(row: Row) {
    const title = row.is_active ? "Archiver ce compte ?" : "Réactiver ce compte ?";
    Alert.alert(title, row.name, [{ text: "Annuler", style: "cancel" },
      { text: "Confirmer", onPress: () => void run(async () => {
        if (row.is_active) {
          const items = await readPages("finance_transactions", owner, () => true, [{ key: "account_id", op: "eq", value: row.id }]);
          if (balance(row, items) !== 0) throw new Error("Le compte doit avoir un solde nul pour être archivé.");
        }
        let query = supabase.from(TABLES.comptes).update({ is_active: !row.is_active }).eq("id", row.id).eq("user_id", owner);
        if (row.updated_at) query = query.eq("updated_at", row.updated_at);
        const result = await query.select("id").single();
        if (result.error || !result.data) throw new Error("Modification du compte non confirmée.");
      }, false) },
    ]);
  }

  const filtered = rows.filter(row => {
    const name = row.name ?? row.description ?? "";
    if (!normalized(name + " " + (row.category ?? "")).includes(normalized(search))) return false;
    if (section === "transactions" && ((monthFilter !== "all" && row.transaction_date?.slice(0, 7) !== monthFilter) ||
      (accountFilter !== "all" && row.account_id !== accountFilter))) return false;
    if (filter === "all") return true;
    return section === "comptes" || section === "factures" ? !!row.is_active === (filter === "active") :
      section === "dettes" ? row.status === filter : row.transaction_type === filter;
  }).sort((a, b) => section === "transactions" ? (b.transaction_date ?? "").localeCompare(a.transaction_date ?? "") :
    section === "factures" ? (a.next_due_date ?? "").localeCompare(b.next_due_date ?? "") : (a.name ?? "").localeCompare(b.name ?? ""));
  const filters = section === "transactions" ? [["all", "Tout"], ["income", "Entrées"], ["expense", "Sorties"]]
    : [["all", "Tout"], ["active", "Actifs"], [section === "dettes" ? "paid" : "inactive", section === "dettes" ? "Remboursées" : "Archivés"]];
  const visibleFlow = new Map<string, { income: number; expense: number }>();
  if (section === "transactions") for (const row of filtered) {
    const currency = account(row.account_id)?.currency;
    if (!currency) continue;
    const sums = visibleFlow.get(currency) ?? { income: 0, expense: 0 };
    if (row.transaction_type === "income") sums.income += minor(row.amount);
    if (row.transaction_type === "expense") sums.expense += minor(row.amount);
    visibleFlow.set(currency, sums);
  }
  const show = (key: string, value: string) => setDraft(current => current ? { ...current, values: { ...current.values, [key]: value } } : current);
  const frozen = busy || !!payment.current;
  const textField = (key: string, label: string, numeric = false) => (
    <Field key={key} label={label} value={draft?.values[key] ?? ""} disabled={frozen} numeric={numeric} onChange={value => show(key, value)} />
  );
  const choices = (key: string, label: string, options: ReadonlyArray<readonly [string, string]>) => (
    <Choices label={label} options={options} value={draft?.values[key]} disabled={frozen}
      onChange={value => {
        if (key === "transaction_type" || key === "item_type") {
          setDraft(current => current ? { ...current, values: { ...current.values, [key]: value, category: "" } } : current);
        } else show(key, value);
      }} />
  );
  const dateField = (key: string, label: string, optional = false) => (
    <View style={s.formField}>
      <DateCalendarField label={label} today={today} value={draft?.values[key] ?? ""} open={calendar === key}
        disabled={frozen} onToggle={() => setCalendar(calendar === key ? null : key)}
        onChange={value => { show(key, value); setCalendar(null); }} />
      {optional && !!draft?.values[key] && <Button label="Effacer la date" disabled={frozen} onPress={() => show(key, "")} />}
    </View>
  );
  const categoryChoices = (income: boolean) => {
    const options = income ? INCOME : EXPENSE;
    const original = draft?.values.category;
    return choices("category", "Catégorie", [...options, ...(original && !options.includes(original) ? [original] : [])].map(value => [value, value]));
  };
  const selectAccount = (optional = false, chf = false) => {
    const available = activeAccounts.filter(item => !chf || item.currency === "CHF");
    const original = account(draft?.values.account_id);
    const options = [...available, ...(original && !available.some(item => item.id === original.id) ? [original] : [])]
      .map(item => [item.id, `${item.name} · ${item.currency}`] as const);
    return choices("account_id", "Compte", optional ? [["", "Sans compte"], ...options] : options);
  };

  return (
    <>
      <View style={s.hero}>
        <Text accessibilityRole="header" style={s.heading}>{SECTION_LABELS[section]}</Text>
        <Text style={s.muted}>{section === "budgets" ? "Ce mois-ci" : `${rows.length} ${section === "comptes" ? "comptes" : section === "transactions" ? "mouvements" : section === "factures" ? "échéances" : "dettes"}`}</Text>
        {state && section === "dettes" && (
          <View style={s.debtTotals}>
            <Text style={s.muted}>Reste à rembourser</Text>
            <Text style={s.heroAmount}>{money(rows.filter(row => row.status === "active").reduce((sum, row) => sum + minor(row.remaining_amount), 0))}</Text>
            <Text style={s.muted}>Mensualités · {money(rows.filter(row => row.status === "active").reduce((sum, row) => sum + Math.min(minor(row.monthly_payment), minor(row.remaining_amount)), 0))}</Text>
          </View>
        )}
        <View style={s.actions}>
          <Button label={CREATE[section]} primary disabled={!state || busy || !!loadError} onPress={() => open(section === "budgets" ? budget : undefined, section === "budgets" ? "category" : "edit")} />
          <Button label="Actualiser" disabled={busy} onPress={refresh} />
        </View>
      </View>
      {!state && !loadError && <ActivityIndicator color={tone.accent} accessibilityLabel="Chargement des finances" />}
      {!!loadError && <Text style={s.error} accessibilityRole="alert">{loadError}</Text>}
      {!draft && !!error && <Text style={s.error} accessibilityRole="alert">{error}</Text>}
      {state && section === "budgets" && (
        <View style={s.card}>
          <Text accessibilityRole="header" style={s.title}>Plafonds du mois</Text>
          {!knownChf && <Text style={s.muted}>La comparaison est disponible avec des dépenses en CHF.</Text>}
          {!Object.keys(limits).length && <Text style={s.muted}>Aucun plafond par catégorie.</Text>}
          {Object.entries(limits).map(([category, limit]) => {
            const spent = monthExpenses.filter(row => row.category === category).reduce((sum, row) => sum + minor(row.amount), 0);
            const goal = minor(limit);
            return <Pressable key={category} accessibilityRole="button" accessibilityLabel={`Modifier le plafond ${category}`} style={s.line}
              onPress={() => open(budget, "category", category)} disabled={busy}>
              <Text style={s.title}>{category}</Text>
              <Text style={knownChf && spent > goal ? s.error : s.muted}>{knownChf ? `${money(spent)} / ${money(goal)}` : money(goal)}</Text>
              {knownChf && goal > 0 && <View style={s.track}><View style={[s.fill, spent > goal && s.over, { width: `${Math.max(0, Math.min(100, spent / goal * 100))}%` }]} /></View>}
            </Pressable>;
          })}
        </View>
      )}
      {state && section !== "budgets" && (
        <>
          <Field label="Rechercher" value={search} disabled={false} onChange={setSearch} />
          {section === "transactions" && (
            <View style={s.card}>
              <Text accessibilityRole="header" style={s.title}>Période et compte</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.actions}>
                <Button label="Tous les mois" active={monthFilter === "all"} onPress={() => setMonthFilter("all")} />
                {months.map(value => <Button key={value} label={monthFormat.format(new Date(value + "-01T00:00:00Z"))}
                  active={monthFilter === value} onPress={() => setMonthFilter(value)} />)}
              </ScrollView>
              {accounts.length > 1 && <Choices label="Compte" value={accountFilter} disabled={false}
                options={[["all", "Tous les comptes"], ...accounts.map(item => [item.id, item.name ?? "Compte"] as const)]}
                onChange={setAccountFilter} />}
              {[...visibleFlow].map(([currency, sums]) => (
                <View key={currency} style={s.row}>
                  <Text style={[s.green, s.grow]}>Entrées {money(sums.income, currency)}</Text>
                  <Text style={s.error}>Sorties {money(sums.expense, currency)}</Text>
                </View>
              ))}
            </View>
          )}
          <Choices label="" options={filters.map(([value, label]) => [value, label] as const)} value={filter} disabled={false} onChange={setFilter} />
          {filtered.length === 0 && <Text style={s.muted}>Aucun résultat.</Text>}
          {filtered.map(row => {
            const related = account(row.account_id);
            const currency = section === "comptes" ? row.currency : section === "dettes" ? "CHF" : related?.currency ?? (section === "factures" && !row.account_id ? "CHF" : "");
            const value = section === "comptes" ? balance(row, state.movements) : section === "dettes" ? minor(row.remaining_amount) : minor(row.amount);
            const due = section === "dettes" ? row.next_payment_date : row.next_due_date;
            const paid = section === "dettes" ? row.status === "paid" : section === "factures" && !row.is_active;
            const entry = row.name ?? row.description ?? "Sans nom";
            const date = section === "transactions" ? row.transaction_date : due;
            const signed = section === "transactions" ? (row.transaction_type === "income" ? "+" : "−") : "";
            const editable = !(section === "transactions" && linked(row)) && !(section === "dettes" && paid);
            const days = due ? Math.round((Date.parse(due + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86_400_000) : null;
            return (
              <View key={row.id} style={s.card}>
                <View style={s.row}>
                  <Text style={[s.title, s.grow]}>{entry}</Text>
                  <Text style={section === "transactions" && row.transaction_type === "income" ? s.green : s.amount}>{signed}{money(value, currency ?? "")}</Text>
                </View>
                <Text style={s.muted}>{[row.category, related?.name, date ? dateLabel(date) : "", row.creditor,
                  section === "comptes" ? ACCOUNTS.find(([key]) => key === row.account_type)?.[1] : ""].filter(Boolean).join(" · ")}</Text>
                {section === "comptes" && !row.is_active && <Text style={s.muted}>Archivé</Text>}
                {paid && <Text style={s.green}>{section === "dettes" ? "Remboursée" : row.last_paid_at ? (row.item_type === "income" ? "Encaissée" : "Payée") : "Inactive"}</Text>}
                {!paid && days !== null && days <= (row.urgent_before_days ?? 0) && <Text style={days < 0 ? s.error : s.amber}>{days < 0 ? "En retard" : days === 0 ? "Aujourd’hui" : "Bientôt"}</Text>}
                {section === "dettes" && !!row.initial_amount && <View style={s.track}><View style={[s.fill, { width: `${Math.max(0, Math.min(100, (1 - Number(row.remaining_amount) / Number(row.initial_amount)) * 100))}%` }]} /></View>}
                {section === "dettes" && (state.movements.filter(item => item.debt_id === row.id).length > 0) && (
                  <View style={s.line}><Text style={s.muted}>Derniers remboursements</Text>
                    {state.movements.filter(item => item.debt_id === row.id).sort((a,b) => (b.transaction_date ?? "").localeCompare(a.transaction_date ?? "")).slice(0,3)
                      .map(item => <Text key={item.id} style={s.muted}>{dateLabel(item.transaction_date)} · {money(minor(item.amount))}</Text>)}
                  </View>
                )}
                <View style={s.actions}>
                  {editable && <Button label="Modifier" disabled={busy} onPress={() => open(row)} />}
                  {section === "comptes" && <Button label={row.is_active ? "Archiver" : "Réactiver"} disabled={busy} onPress={() => toggleArchive(row)} />}
                  {(section === "factures" || section === "dettes") && !paid && <Button label={section === "factures" ? (row.item_type === "income" ? "Noter l’encaissement" : "Noter le paiement") : "Noter un remboursement"}
                    disabled={busy} primary onPress={() => open(row, "payment")} />}
                  {((section === "transactions" && editable) || section === "factures" || section === "dettes") && <Button label="Supprimer" danger disabled={busy} onPress={() => remove(row)} />}
                </View>
                {!editable && section === "transactions" && <Text style={s.muted}>Mouvement lié à un paiement.</Text>}
              </View>
            );
          })}
        </>
      )}

      <Modal visible={!!draft} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!busy) setDraft(null); }}>
        <SafeAreaView style={s.sheet}>
          <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <View style={s.sheetHead}><Button label="Fermer" disabled={busy} onPress={() => setDraft(null)} />
              <Text accessibilityRole="header" style={[s.title, s.grow]}>{draft?.mode === "payment" ? "Enregistrer le paiement" : draft?.row ? "Modifier" : CREATE[section]}</Text>
            </View>
            {draft && <ScrollView contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
              {draft.mode === "payment" ? (
                <>
                  <Text style={s.title}>{draft.row?.name}</Text>
                  {section === "dettes" ? selectAccount(false, true) : <Text style={s.muted}>{account(draft.row?.account_id)?.name ?? "Associe un compte dans l’échéance."} · {money(minor(draft.row?.amount), account(draft.row?.account_id)?.currency)}</Text>}
                  {section === "dettes" && textField("amount", "Montant (CHF)", true)}
                  {dateField("payment_date", "Date du paiement")}
                </>
              ) : section === "comptes" ? (
                <>{textField("name", "Nom")}{choices("account_type", "Type de compte", ACCOUNTS)}{textField("starting_balance", "Solde de départ", true)}</>
              ) : section === "transactions" ? (
                <>{choices("transaction_type", "Mouvement", [["expense", "Sortie"], ["income", "Entrée"]])}{selectAccount()}
                  {textField("description", "Libellé")}{textField("amount", "Montant", true)}{categoryChoices(draft.values.transaction_type === "income")}
                  {dateField("transaction_date", "Date")}{textField("notes", "Note")}</>
              ) : section === "factures" ? (
                <>{choices("item_type", "Échéance", [["expense", "Dépense"], ["income", "Revenu"]])}{textField("name", "Libellé")}
                  {selectAccount(true)}{textField("amount", "Montant", true)}{categoryChoices(draft.values.item_type === "income")}
                  {choices("frequency", "Récurrence", FREQUENCIES)}{dateField("next_due_date", "Prochaine échéance")}
                  {textField("urgent_before_days", "Alerte avant échéance (jours)", true)}{textField("notes", "Note")}</>
              ) : section === "dettes" ? (
                <>{textField("name", "Nom")}{textField("creditor", "Créancier")}{textField("remaining_amount", "Montant restant (CHF)", true)}
                  {textField("monthly_payment", "Mensualité (CHF)", true)}{textField("interest_rate", "Taux annuel (%)", true)}
                  {dateField("next_payment_date", "Prochain paiement", true)}{textField("notes", "Note")}</>
              ) : (
                <>{categoryChoices(false)}{textField("limit", "Plafond (CHF)", true)}
                  {!!draft.values.category && limits[draft.values.category] != null && <Button label="Retirer ce plafond" danger disabled={busy}
                    onPress={() => { const next = { ...limits }; delete next[draft.values.category]; void run(() => writeBudget(next)); }} />}</>
              )}
              {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
              <Button label={busy ? "Enregistrement…" : payment.current ? "Réessayer avec la même référence" : "Enregistrer"} primary disabled={busy} onPress={save} />
            </ScrollView>}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

function Field({ label, value, onChange, disabled, numeric }: { label: string; value: string; onChange: (value: string) => void; disabled: boolean; numeric?: boolean }) {
  return <View style={s.formField}><Text style={s.muted}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} editable={!disabled} keyboardType={numeric ? "numbers-and-punctuation" : "default"} style={s.input} />
  </View>;
}
function Choices({ label, value, options, onChange, disabled }: { label: string; value?: string; options: ReadonlyArray<readonly [string, string]>; onChange: (value: string) => void; disabled: boolean }) {
  return <View style={s.formField}>{!!label && <Text style={s.muted}>{label}</Text>}
    {options.length ? <View style={s.actions}>{options.map(([id, title]) => <Button key={id} label={title} active={value === id} disabled={disabled} onPress={() => onChange(id)} />)}</View>
      : <Text style={s.muted}>Aucune option disponible.</Text>}
  </View>;
}
function Button({ label, onPress, disabled, primary, danger, active }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean; danger?: boolean; active?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected: active }} disabled={disabled} onPress={onPress}
    style={[s.button, active && s.active, primary && s.primary, disabled && s.dim]}>
    <Text style={primary ? s.primaryText : danger ? s.error : s.accent}>{label}</Text>
  </Pressable>;
}

const s = StyleSheet.create({
  hero: { backgroundColor: tone.tint, borderWidth: 1, borderColor: "#463660", borderRadius: 20, padding: 14, gap: 9 },
  debtTotals: { padding: 10, borderRadius: 10, gap: 4, backgroundColor: tone.soft },
  heroAmount: { color: tone.white, fontWeight: "800", fontSize: 24, fontVariant: ["tabular-nums"] },
  heading: { color: tone.white, fontSize: 24, fontWeight: "800" },
  title: { color: tone.white, fontSize: 16, fontWeight: "800" },
  muted: { color: tone.muted, fontSize: 13, lineHeight: 19 },
  amount: { color: tone.white, fontSize: 15, fontWeight: "800", fontVariant: ["tabular-nums"] },
  green: { color: tone.green, fontSize: 14, fontWeight: "700" },
  amber: { color: tone.amber, fontSize: 13, fontWeight: "700" },
  error: { color: tone.red, fontSize: 13, fontWeight: "700" },
  accent: { color: tone.accent, fontSize: 13, fontWeight: "700" },
  card: { backgroundColor: tone.card, borderWidth: 1, borderColor: tone.border, borderRadius: 15, padding: 12, gap: 7 },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  grow: { flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  button: { minHeight: 44, paddingHorizontal: 9, justifyContent: "center", alignItems: "center", borderColor: tone.border, borderWidth: 1, borderRadius: 9 },
  active: { backgroundColor: tone.tint, borderColor: tone.accent },
  primary: { backgroundColor: tone.accent, borderColor: tone.accent },
  primaryText: { color: "#190F2C", fontSize: 13, fontWeight: "800" },
  dim: { opacity: 0.45 },
  line: { gap: 4, paddingVertical: 8, borderTopColor: tone.border, borderTopWidth: StyleSheet.hairlineWidth },
  track: { height: 7, backgroundColor: tone.border, borderRadius: 7, overflow: "hidden" },
  fill: { height: 7, backgroundColor: tone.accent, borderRadius: 7 },
  over: { backgroundColor: tone.red },
  sheet: { backgroundColor: tone.bg, flex: 1 },
  sheetHead: { alignItems: "center", flexDirection: "row", gap: 8, padding: 12, borderBottomColor: tone.border, borderBottomWidth: 1 },
  form: { padding: 15, gap: 12 },
  formField: { gap: 5 },
  input: { color: tone.white, backgroundColor: tone.soft, borderColor: tone.border, borderRadius: 9, borderWidth: 1, minHeight: 44, paddingHorizontal: 10 },
});
