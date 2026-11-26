import { useEffect, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { supabase } from "../lib/supabase";

type Money = number | string;
type Account = { id: string; name: string; currency: string; starting_balance: Money; is_active: boolean };
type Transaction = { id: string; account_id: string; transaction_type: string; amount: Money; description: string; transaction_date: string };
type Bill = { id: string; account_id: string | null; name: string; amount: Money; next_due_date: string; urgent_before_days: number };
type Debt = { id: string; name: string; remaining_amount: Money; monthly_payment: Money; next_payment_date: string | null };
type Budget = { spending_limit: Money | null; savings_target: Money };
type Data = { accounts: Account[]; transactions: Transaction[]; bills: Bill[]; debts: Debt[]; budget: Budget | null };
type Totals = { balance: number; income: number; expenses: number };
const cents = (amount: Money) => Math.round(Number(amount) * 100);
const C = { card: "#14141E", panel: "#100E19", tint: "#241C39", border: "#332B49", text: "#F8F7FC", muted: "#ABA8BD", accent: "#C6ABFF", green: "#91EAB2", red: "#FFA4AE", amber: "#FFD49E" };
const dayFormat = new Intl.DateTimeFormat("fr-CH", { timeZone: "UTC", day: "numeric", month: "short" });
const monthFormat = new Intl.DateTimeFormat("fr-CH", { timeZone: "UTC", month: "long", year: "numeric" });
const zoneFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });
const currencies = new Map<string, Intl.NumberFormat>();

function dayKey() {
  const parts = zoneFormat.formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
}
function money(amount: number, currency: string) {
  let formatter = currencies.get(currency);
  if (!formatter) {
    formatter = /^[A-Z]{3}$/.test(currency)
      ? new Intl.NumberFormat("fr-CH", { style: "currency", currency })
      : new Intl.NumberFormat("fr-CH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    currencies.set(currency, formatter);
  }
  return formatter.format(amount / 100);
}
function split(data: Data, month: string) {
  const accounts = new Map(data.accounts.map(account => [account.id, account]));
  const balances = new Map(data.accounts.map(account => [account.id, cents(account.starting_balance)]));
  const groups = new Map<string, Totals>();
  const totals = (currency: string) => {
    const existing = groups.get(currency);
    if (existing) return existing;
    const value = { balance: 0, income: 0, expenses: 0 };
    groups.set(currency, value);
    return value;
  };
  const monthRows: Transaction[] = [];
  let unknownMonthCurrency = false;

  for (const row of data.transactions) {
    if (row.transaction_type !== "income" && row.transaction_type !== "expense") continue;
    const amount = cents(row.amount);
    const direction = row.transaction_type === "income" ? 1 : -1;
    const account = accounts.get(row.account_id);
    if (account) balances.set(account.id, (balances.get(account.id) ?? 0) + amount * direction);
    if (!row.transaction_date.startsWith(month)) continue;
    monthRows.push(row);
    if (!account?.currency) { unknownMonthCurrency = true; continue; }
    const group = totals(account.currency);
    if (direction > 0) group.income += amount;
    else group.expenses += amount;
  }
  for (const account of data.accounts) {
    if (account.is_active) totals(account.currency).balance += balances.get(account.id) ?? 0;
  }
  return { accounts, balances, groups, monthRows, unknownMonthCurrency };
}

async function loadFinance(owner: string, today: string, active: () => boolean): Promise<Data> {
  const results = await Promise.all([
    supabase.from("finance_accounts").select("id,name,currency,starting_balance,is_active").eq("user_id", owner).order("name").range(0, 999),
    supabase.from("finance_recurring_items").select("id,account_id,name,amount,next_due_date,urgent_before_days")
      .eq("user_id", owner).eq("item_type", "expense").eq("is_active", true).order("next_due_date").limit(10),
    supabase.from("finance_debts").select("id,name,remaining_amount,monthly_payment,next_payment_date")
      .eq("user_id", owner).eq("status", "active").order("next_payment_date", { nullsFirst: false }).range(0, 999),
    supabase.from("finance_monthly_budgets").select("spending_limit,savings_target").eq("user_id", owner).eq("month", today.slice(0, 7) + "-01").maybeSingle(),
  ]);
  for (const result of results) if (result.error) throw result.error;
  const [accounts, bills, debts, budget] = results;
  if ((accounts.data?.length ?? 0) >= 1000 || (debts.data?.length ?? 0) >= 1000) throw new Error("Données incomplètes");
  const transactions: Transaction[] = [];
  const page = 500;
  for (let start = 0; active(); start += page) {
    const { data, error } = await supabase.from("finance_transactions")
      .select("id,account_id,transaction_type,amount,description,transaction_date").eq("user_id", owner)
      .lte("transaction_date", today).order("transaction_date", { ascending: false }).order("id").range(start, start + page - 1);
    if (error) throw error;
    transactions.push(...((data ?? []) as Transaction[]));
    if ((data?.length ?? 0) < page) break;
  }
  return { accounts: (accounts.data ?? []) as Account[], bills: (bills.data ?? []) as Bill[],
    debts: (debts.data ?? []) as Debt[], budget: budget.data as Budget | null, transactions };
}

function rowsDue(data: Data, accounts: Map<string, Account>) {
  const bills = data.bills.map(bill => ({
    key: "bill/" + bill.id, name: bill.name, date: bill.next_due_date,
    amount: cents(bill.amount), currency: bill.account_id ? accounts.get(bill.account_id)?.currency ?? "" : "CHF",
    label: "Facture", urgentDays: bill.urgent_before_days,
  }));
  const debts = data.debts.flatMap(debt => debt.next_payment_date ? [{
    key: "debt/" + debt.id, name: debt.name, date: debt.next_payment_date,
    amount: Math.min(cents(debt.monthly_payment), cents(debt.remaining_amount)), currency: "CHF", label: "Dette", urgentDays: 0,
  }] : []);
  return [...bills, ...debts].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8);
}

export function FinanceOverview({ owner, sections = [], openSection }: {
  owner: string; sections?: { key: string; label: string }[]; openSection?: (key: string) => void;
}) {
  const [today, setToday] = useState(dayKey);
  const [data, setData] = useState<Data | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const month = today.slice(0, 7);
  function refresh() {
    setToday(dayKey());
    setAttempt(value => value + 1);
  }
  useEffect(() => {
    const listener = AppState.addEventListener("change", status => {
      if (status === "active") { setToday(dayKey()); setAttempt(value => value + 1); }
    });
    return () => listener.remove();
  }, []);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError(false);
    loadFinance(owner, today, () => active).then(result => {
      if (active) { setData(result); setLoadedDate(today); }
    }).catch(() => {
      if (active) setError(true);
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, [owner, today, attempt]);

  const ready = data && loadedDate === today;
  const values = ready ? split(data, month) : null;
  const monthTitle = monthFormat.format(new Date(month + "-01T00:00:00Z"));
  const due = ready && values ? rowsDue(data, values.accounts) : [];
  const canShowBudget = values && !values.unknownMonthCurrency && [...values.groups.keys()].every(currency => currency === "CHF");
  const expenses = values?.groups.get("CHF")?.expenses ?? 0;
  const spendingLimit = data?.budget?.spending_limit == null ? null : cents(data.budget.spending_limit);
  const debtTotal = data?.debts.reduce((sum, debt) => sum + cents(debt.remaining_amount), 0) ?? 0;

  return (
    <>
      <View style={s.hero}>
        <View style={s.row}>
          <View style={s.grow}><Text style={s.eyebrow}>FINANCES</Text><Text accessibilityRole="header" style={s.heading}>Ce mois-ci</Text><Text style={s.month}>{monthTitle}</Text></View>
          <Pressable accessibilityRole="button" accessibilityLabel="Actualiser les finances" disabled={busy}
            onPress={refresh} style={s.button}><Text style={s.accent}>Actualiser</Text></Pressable>
        </View>
        {ready && values && [...values.groups].map(([currency, totals]) => (
          <View key={currency} style={s.heroAmounts}>
            <Text style={s.label}>Solde des comptes actifs · {currency}</Text>
            <Text style={[s.balance, totals.balance < 0 && s.red]}>{money(totals.balance, currency)}</Text>
            <View style={s.cards}>
              <Metric label="Entrées" value={money(totals.income, currency)} tone="green" />
              <Metric label="Sorties" value={money(totals.expenses, currency)} tone="red" />
              <Metric label="Solde du mois" value={money(totals.income - totals.expenses, currency)} tone={totals.income >= totals.expenses ? "green" : "red"} />
            </View>
          </View>
        ))}
        {ready && values?.groups.size === 0 && <Text style={s.label}>Aucun compte ou mouvement enregistré.</Text>}
      </View>
      {sections.length > 0 && (
        <View style={s.cards}>
          {sections.map(item => (
            <Pressable key={item.key} accessibilityRole="button" style={[s.metric, s.shortcut]} onPress={() => openSection?.(item.key)}>
              <Text style={s.name}>{item.label}</Text><Text style={s.accent}>›</Text>
            </Pressable>
          ))}
        </View>
      )}
      {busy && <ActivityIndicator color={C.accent} accessibilityLabel="Chargement des finances" />}
      {error && <Pressable accessibilityRole="button" onPress={refresh} style={s.panel}><Text style={s.red}>Impossible d’actualiser les finances. Réessayer.</Text></Pressable>}
      {ready && values && (
        <>
          {values.unknownMonthCurrency && <Text style={s.label}>Certains mouvements du mois ont une devise non renseignée. Ils sont exclus des totaux par devise.</Text>}
          <View style={s.panel}>
            <Text accessibilityRole="header" style={s.title}>Échéances</Text>
            {due.length === 0 && <Text style={s.label}>Aucune échéance enregistrée.</Text>}
            {due.map(item => {
              const days = Math.round((Date.parse(item.date + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86_400_000);
              const status = days < 0 ? "En retard" : days === 0 ? "Aujourd’hui" : days <= item.urgentDays ? "Bientôt" : null;
              return (
                <View key={item.key} style={[s.row, s.divider]}>
                  <View style={s.grow}>
                    <Text style={s.name}>{item.name}</Text>
                    <Text style={s.label}>{item.label} · {dayFormat.format(new Date(item.date + "T00:00:00Z"))}</Text>
                    {status && <Text style={days < 0 ? s.red : s.amber}>{status}</Text>}
                  </View>
                  <Text style={s.amount}>{money(item.amount, item.currency)}{!item.currency && " · devise inconnue"}</Text>
                </View>
              );
            })}
          </View>
          {data.budget && (
            <View style={s.panel}>
              <Text accessibilityRole="header" style={s.title}>Budget du mois</Text>
              {spendingLimit !== null && canShowBudget && (
                <>
                  <Text style={s.amount}>{money(expenses, "CHF")} / {money(spendingLimit, "CHF")}</Text>
                  {spendingLimit > 0 && (
                    <View style={s.track}><View style={[s.fill, expenses > spendingLimit && s.over,
                      { width: `${Math.max(0, Math.min(100, expenses / spendingLimit * 100))}%` }]} /></View>
                  )}
                  {expenses > spendingLimit && <Text style={s.red}>Budget dépassé</Text>}
                </>
              )}
              {spendingLimit !== null && !canShowBudget && <Text style={s.label}>Plafond CHF · {money(spendingLimit, "CHF")}</Text>}
              {cents(data.budget.savings_target) > 0 && <Text style={s.label}>Objectif d’épargne · {money(cents(data.budget.savings_target), "CHF")}</Text>}
            </View>
          )}
          <View style={s.panel}>
            <Text accessibilityRole="header" style={s.title}>Comptes actifs</Text>
            {!data.accounts.some(account => account.is_active) && <Text style={s.label}>Aucun compte actif.</Text>}
            {data.accounts.filter(account => account.is_active).map(account => (
              <View key={account.id} style={[s.row, s.divider]}>
                <Text style={[s.name, s.grow]}>{account.name}</Text>
                <Text style={s.amount}>{money(values.balances.get(account.id) ?? 0, account.currency)}</Text>
              </View>
            ))}
            {debtTotal > 0 && <Text style={[s.label, s.divider]}>Dettes restantes · {money(debtTotal, "CHF")}</Text>}
          </View>
          {values.monthRows.length > 0 && (
            <View style={s.panel}>
              <Text accessibilityRole="header" style={s.title}>Derniers mouvements</Text>
              {values.monthRows.slice(0, 6).map(row => {
                const account = values.accounts.get(row.account_id);
                const income = row.transaction_type === "income";
                return (
                  <View key={row.id} style={[s.row, s.divider]}>
                    <View style={s.grow}><Text style={s.name}>{row.description}</Text>
                      <Text style={s.label}>{dayFormat.format(new Date(row.transaction_date + "T00:00:00Z"))} · {account?.name ?? "Compte inconnu"}</Text></View>
                    <Text style={income ? s.green : s.red}>{income ? "+" : "−"}{money(cents(row.amount), account?.currency ?? "")}</Text>
                  </View>
                );
              })}
            </View>
          )}
        </>
      )}
    </>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone: "green" | "red" }) {
  return <View style={s.metric}><Text style={s.label}>{label}</Text><Text style={[s.amount, s[tone]]}>{value}</Text></View>;
}
const s = StyleSheet.create({
  hero: { backgroundColor: C.tint, borderWidth: 1, borderColor: C.border, borderRadius: 20, padding: 15, gap: 12 },
  heading: { fontSize: 23, fontWeight: "800", color: C.text },
  eyebrow: { fontSize: 11, letterSpacing: 1.1, fontWeight: "800", color: C.accent },
  month: { textTransform: "capitalize", color: C.muted, fontSize: 13 },
  shortcut: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10 },
  heroAmounts: { gap: 6 },
  balance: { fontSize: 29, fontWeight: "800", color: C.text, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", gap: 9, alignItems: "center" },
  grow: { flex: 1, minWidth: 0, gap: 3 },
  button: { minHeight: 44, justifyContent: "center", paddingHorizontal: 9, borderRadius: 9, borderWidth: 1, borderColor: C.border },
  accent: { color: C.accent, fontWeight: "800", fontSize: 13 },
  green: { color: C.green, fontWeight: "700" },
  red: { color: C.red, fontWeight: "700" },
  amber: { color: C.amber, fontWeight: "700" },
  cards: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  metric: { flexBasis: "45%", flexGrow: 1, padding: 8, gap: 3, borderRadius: 8, backgroundColor: C.panel },
  label: { color: C.muted, fontSize: 13, lineHeight: 18 },
  amount: { color: C.text, fontSize: 14, fontWeight: "800", fontVariant: ["tabular-nums"], flexShrink: 1, textAlign: "right" },
  name: { color: C.text, fontWeight: "700", fontSize: 15 },
  title: { color: C.text, fontWeight: "800", fontSize: 18 },
  panel: { backgroundColor: C.card, borderRadius: 17, padding: 13, borderWidth: 1, borderColor: C.border, gap: 8 },
  divider: { borderTopColor: C.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 7, minHeight: 38 },
  track: { height: 7, borderRadius: 7, overflow: "hidden", backgroundColor: C.border },
  fill: { height: 7, borderRadius: 7, backgroundColor: C.accent },
  over: { backgroundColor: C.red },
});
