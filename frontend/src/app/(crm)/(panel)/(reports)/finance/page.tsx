"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import api from "@/lib/api";
import { useCrmVenue } from "@/lib/venue-context";
import { formatTenge } from "@/lib/money";
import { almatyToday } from "@/lib/almaty";
import { readApiUserError } from "@/lib/api-error-message";
import { CrmChips, CrmField, CrmMetric, CrmMonth, CrmSectionActions } from "@/components/crm/CrmSection";
import { CrmDrawer } from "@/components/crm/CrmDrawer";

type Line = { label: string; amount: number };
type Day = { day: string; revenue: number; expenses: number; profit: number };
type Overview = {
  period: { label: string; from: string; to: string }; previousPeriod: { label: string };
  revenue: number; previousRevenue: number; revenueChange: number | null;
  expenses: number; previousExpenses: number; expensesChange: number | null;
  profit: number; previousProfit: number; margin: number;
  byMethod: Line[]; byGroup: Line[]; byDay: Day[]; barter: { sales: number; minutes: number };
};
type Plan = { plan: number; fact: number; forecast: number; percent: number };
type Period = "day" | "week" | "recent" | "month";
type PeriodParams = { venueId: string; period: "custom"; from: string; to: string };
type Expense = { id: string; occurredOn: string; category: string; article: string; comment?: string; amountTenge: number; payMethod: string };
const mfmt = new Intl.DateTimeFormat("ru-RU", { month: "long", timeZone: "UTC" });
const fmt = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", weekday: "long", timeZone: "UTC" });
const nfmt = new Intl.NumberFormat("ru-RU");
const dateOnly = (value: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(new Date(value));
const monthName = (month: string) => mfmt.format(new Date(`${month}-01T12:00:00Z`));
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const localDate = (day: string) => `${day.slice(8)}.${day.slice(5, 7)}`;
const pct = (amount: number, total: number) => total ? `${nfmt.format(Math.round(amount / total * 1000) / 10)}%` : "—";

export default function FinancePage() {
  const { selectedVenueId: venueId } = useCrmVenue();
  const tab = useSearchParams().get("tab") ?? "summary";
  const today = almatyToday();
  const thisMonth = today.slice(0, 7);
  const [period, setPeriod] = useState<Period>("month");
  const [month, setMonth] = useState(thisMonth);
  const [comparison, setComparison] = useState(false);
  const [monthly, setMonthly] = useState("period");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [exportTable, setExportTable] = useState<HTMLTableElement | null>(null);
  const from = period === "month" ? `${month}-01` : addDays(today, period === "week" ? -6 : period === "recent" ? -29 : 0);
  const monthDate = new Date(`${month}-01T00:00:00Z`);
  const monthEnd = new Date(Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const to = period === "month" ? monthEnd : today;
  const params: PeriodParams = { venueId: venueId ?? "", period: "custom", from, to };

  useEffect(() => {
    if (!venueId) return;
    const request = new AbortController();
    setOverview(null);
    setError("");
    api.get<Overview>("/finance/overview", { params: { venueId, period: "custom", from, to }, signal: request.signal })
      .then(({ data }) => setOverview(data))
      .catch((err) => { if (!request.signal.aborted) setError(readApiUserError(err, "Не удалось загрузить отчёт")); });
    return () => request.abort();
  }, [venueId, from, to, revision]);

  useEffect(() => {
    if (!venueId || tab !== "summary") return;
    const request = new AbortController();
    api.get<Plan>("/finance/plan-progress", { params: { venueId, month: thisMonth }, signal: request.signal })
      .then(({ data }) => setPlan(data)).catch(() => {});
    return () => request.abort();
  }, [venueId, thisMonth, tab]);

  const change = (value: number | null) => comparison && value != null ? `${value > 0 ? "+" : ""}${value}% к прошлому периоду` : undefined;
  const refresh = useCallback(() => setRevision((prev) => prev + 1), []);
  function download() {
    const table = exportTable;
    const rows = table ? [...table.rows].map((row) => [...row.cells].map((cell) => cell.innerText)) :
      [["Дата", "Выручка", "Расходы", "Прибыль"], ...(overview?.byDay.map((d) => [d.day, d.revenue, d.expenses, d.profit]) ?? [])];
    const safe = (v: string | number) => {
      const value = String(v).replace(/[\r\n\t]+/g, " ");
      return /^[=+@-]/.test(value) && typeof v === "string" ? `'${value}` : value;
    };
    const blob = new Blob(["\ufeff", rows.map((row) => row.map(safe).join("\t")).join("\r\n")], { type: "text/tab-separated-values;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `oyna-${tab}-${from}.tsv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 0);
  }

  if (!venueId) return <p className="text-text-secondary">Выберите игровую точку</p>;
  return <>
    <CrmSectionActions><button type="button" className="crm-cash-outline" disabled={!overview} onClick={download}>Скачать Excel</button></CrmSectionActions>
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
      {tab === "pnl" && <CrmChips label="Вид P&L" value={monthly} onChange={setMonthly} options={[{ value: "period", label: "За период" }, { value: "months", label: "По месяцам" }]} />}
      <div className="flex flex-wrap items-center gap-2">
        <CrmChips label="Период" value={period} onChange={setPeriod} options={[{ value: "day", label: "Сегодня" }, { value: "week", label: "7 дней" }, { value: "recent", label: "30 дней" }]} />
        <CrmMonth label="Месяц отчёта" selected={period === "month"} value={month} max={thisMonth} onChange={(value) => { setMonth(value || thisMonth); setPeriod("month"); }} onActivate={() => setPeriod("month")} />
      </div>
      {tab !== "pnl" || monthly !== "months" ? <button type="button" className="crm-cash-outline" aria-pressed={comparison} onClick={() => setComparison(!comparison)}>{comparison ? "Скрыть сравнение" : "Сравнить с прошлым периодом"}</button> : null}
    </div>
    {error && <p className="text-danger" role="alert">{error}</p>}
    {tab === "summary" && overview && <>
      <div className="crm-report-kpis">
        <CrmMetric label="Выручка" value={formatTenge(overview.revenue)} detail={change(overview.revenueChange)} />
        <CrmMetric label="Расходы" value={formatTenge(overview.expenses)} detail={change(overview.expensesChange)} />
        <CrmMetric label="Прибыль" value={formatTenge(overview.profit)} detail={comparison ? `Прошлый период · ${formatTenge(overview.previousProfit)}` : undefined} />
        <CrmMetric label="Маржа" value={`${overview.margin}%`} detail={comparison ? `Прошлый период · ${pct(overview.previousProfit, overview.previousRevenue)}` : undefined} />
        <CrmMetric label="Точка безубыточности" value={formatTenge(overview.expenses)} detail={overview.revenue >= overview.expenses && overview.expenses > 0 ? "Пройдена" : undefined} />
      </div>
      {plan && <section className="crm-section-panel">
        <header><h2>План · {monthName(thisMonth)}</h2><Link href="/settings/plan" className="text-cyan">Настроить</Link></header>
        <dl className="my-4 flex flex-wrap gap-x-6 gap-y-3 text-sm">{[["План", formatTenge(plan.plan)], ["Факт", formatTenge(plan.fact)], ["Прогноз по темпу", formatTenge(plan.forecast)], ["Выполнение", `${plan.percent}%`]].map(([label, value]) => <div key={label}><dt className="text-text-secondary">{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}</dl>
        <progress className="crm-player-progress" max={100} value={Math.min(plan.percent, 100)} aria-label="Выполнение плана" />
      </section>}
      <RevenueChart rows={overview.byDay} />
      <div className="crm-section-halves">
        <Breakdown title="По группам товаров" rows={overview.byGroup}>{overview.barter.sales > 0 && <small>Бартер · {overview.barter.sales} продаж, {overview.barter.minutes} минут</small>}</Breakdown>
        <Breakdown title="По способам оплаты" rows={overview.byMethod}><small>Смешанные оплаты разнесены по частям</small></Breakdown>
      </div>
    </>}
    {comparison && overview && tab !== "summary" && !(tab === "pnl" && monthly === "months") && <div className="crm-stat-row">
      <CrmMetric label="Прошлый период · выручка" value={formatTenge(overview.previousRevenue)} detail={change(overview.revenueChange)} />
      <CrmMetric label="Прошлый период · расходы" value={formatTenge(overview.previousExpenses)} detail={change(overview.expensesChange)} />
      <CrmMetric label="Прошлый период · прибыль" value={formatTenge(overview.previousProfit)} />
    </div>}
    {tab === "days" && overview && <div className="crm-table-wrap"><table ref={setExportTable} className="crm-data-table"><thead><tr><th>День</th><th>Выручка</th><th>Расходы</th><th>Прибыль</th></tr></thead>
      <tbody>{[...overview.byDay].reverse().map((row) => <tr key={row.day}><td>{localDate(row.day)}</td><td>{formatTenge(row.revenue)}</td><td>{formatTenge(row.expenses)}</td><td>{formatTenge(row.profit)}</td></tr>)}</tbody></table></div>}
    {tab === "stats" && <ReportStats params={params} tableRef={setExportTable} />}
    {tab === "pnl" && (monthly === "months" ? <MonthlyPnl venueId={venueId} year={Number(month.slice(0, 4))} tableRef={setExportTable} /> : <PnlArticles params={params} month={month} tableRef={setExportTable} />)}
    {tab === "expenses" && <Expenses params={params} month={month} refresh={refresh} tableRef={setExportTable} />}
  </>;
}

function RevenueChart({ rows }: { rows: Day[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...rows.map((row) => row.revenue));
  return <section className="crm-section-panel">
    <header><h2>Выручка по дням</h2><small>{formatTenge(max)}</small></header>
    <div className="crm-revenue-chart" style={{ gridTemplateColumns: `repeat(${Math.max(1, rows.length)}, minmax(0, 1fr))` }}>
      {rows.map((row, i) => <div className="crm-revenue-column" key={row.day}>
        <button type="button" aria-label={`${fmt.format(new Date(row.day))} · ${formatTenge(row.revenue)}`} style={{ height: `${Math.max(1, row.revenue / max * 100)}%` }} onFocus={() => setHover(row.day)} onBlur={() => setHover(null)} onPointerEnter={() => setHover(row.day)} onPointerLeave={() => setHover(null)} />
        {(i % 5 === 0 || i === rows.length - 1) && <small className="crm-revenue-axis">{Number(row.day.slice(-2))}</small>}
        {hover === row.day && <span role="tooltip" className="crm-revenue-tooltip">{fmt.format(new Date(row.day))}<br /><b>{formatTenge(row.revenue)}</b></span>}
      </div>)}
    </div>
  </section>;
}

function Breakdown({ title, rows, children, counts = false }: { title: string; rows: Line[]; children?: React.ReactNode; counts?: boolean }) {
  const total = rows.reduce((sum, row) => sum + Math.max(0, row.amount), 0);
  return <section className="crm-section-panel space-y-4"><header><h2>{title}</h2><small>{counts ? "Игроков" : "Сумма"}</small></header>
    {rows.map((row) => <div key={row.label}><div className="mb-2 flex justify-between gap-4"><span>{row.label}</span><b className="text-sm">{counts ? nfmt.format(row.amount) : formatTenge(row.amount)}</b></div>
      <progress className="crm-player-progress" aria-label={row.label} value={Math.max(0, row.amount)} max={total || 1} /></div>)}
    {!rows.length && <small>Нет данных</small>}{children}</section>;
}

type TableRef = (node: HTMLTableElement | null) => void;
type RoomRow = { roomId: string; name: string; minutes: number; sessions: number; revenue: number; totalMinutes?: number; interrupted?: number; mode?: string };
type Heatmap = { hours: number[]; grid: { day: string; hours: { hour: number; count: number }[] }[] };
type Stats = { totalPlayers: number; newPlayers: number; totalSessions: number; totalSessionMinutes: number; bonusMinutesGiven: number; bonusSessionsGiven: number };

function ReportStats({ params, tableRef }: { params: PeriodParams; tableRef: TableRef }) {
  const { venueId, from, to } = params;
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [heat, setHeat] = useState<Heatmap | null>(null);
  const [players, setPlayers] = useState<Stats | null>(null);
  const [sources, setSources] = useState<Line[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    const signal = request.signal;
    setError("");
    setRooms([]); setHeat(null); setPlayers(null); setSources([]);
    const tasks = [
      api.get<{ rooms: RoomRow[] }>("/finance/rooms-played", { params: { venueId, period: "custom", from, to }, signal }).then(({ data }) => setRooms(data.rooms)),
      api.get<Heatmap>("/finance/heatmap", { params: { venueId, from: `${from}T00:00:00+05:00`, to: `${addDays(to, 1)}T00:00:00+05:00` }, signal }).then(({ data }) => setHeat(data)),
      api.get<Stats>("/stats/overview", { params: { venueId, period: "custom", from, to }, signal }).then(({ data }) => setPlayers(data)),
      api.get<{ label: string; players: number }[]>("/sources/report", { params: { from: `${from}T00:00:00+05:00`, to: `${addDays(to, 1)}T00:00:00+05:00` }, signal }).then(({ data }) => setSources(data.map((row) => ({ label: row.label, amount: row.players })))),
    ];
    void Promise.allSettled(tasks).then((results) => { if (!signal.aborted && results.some((result) => result.status === "rejected")) setError("Часть статистики не загрузилась."); });
    return () => request.abort();
  }, [venueId, from, to]);
  const max = Math.max(1, ...(heat?.grid.flatMap((row) => row.hours.map((cell) => cell.count)) ?? []));
  const grid = heat ? [...heat.grid.slice(1), ...heat.grid.slice(0, 1)] : [];
  return <>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div className="crm-table-wrap"><div className="crm-table-note">Комнаты</div><table className="crm-data-table" ref={tableRef}>
      <thead><tr>{["Комната", "Сеансов", "Сыграно минут", "Из них оплаченных", "Ср. цена минуты", "Прерванных", "Популярный режим", "Выручка"].map((header) => <th key={header}>{header}</th>)}</tr></thead>
      <tbody>{rooms.map((row) => <tr key={row.roomId}><td>{row.name}</td><td>{nfmt.format(row.sessions)}</td><td>{row.totalMinutes ?? "—"}</td><td>{nfmt.format(row.minutes)}</td><td>{row.minutes ? formatTenge(Math.round(row.revenue / row.minutes)) : "—"}</td><td>{row.interrupted ?? "—"}</td><td>{row.mode ?? "—"}</td><td>{formatTenge(row.revenue)}</td></tr>)}</tbody>
    </table><p className="crm-table-note">{rooms.length ? "Выручка рассчитана по оплаченным минутам и средней цене минуты игрока." : "За этот период сеансов нет"}</p></div>
    {heat && <section className="crm-section-panel"><header><h2>Загрузка по часам · сеансов</h2></header>
      <div className="mt-4 overflow-x-auto"><table className="crm-heatmap"><thead><tr><td />{heat.hours.map((hour) => <th key={hour}>{hour}:00</th>)}</tr></thead>
        <tbody>{grid.map((row) => <tr key={row.day}><th>{row.day}</th>{row.hours.map(({ hour, count }) => <td key={hour}><button type="button" title={`${row.day}, ${hour}:00 · ${count} сеансов`} aria-label={`${row.day}, ${hour}:00 · ${count} сеансов`} style={{ background: `rgba(30, 168, 247, ${0.13 + count / max * 0.87})` }} /></td>)}</tr>)}</tbody>
      </table></div></section>}
    <div className="crm-section-halves">
      <Breakdown title="Откуда узнали" rows={sources} counts />
      <section className="crm-section-panel space-y-4"><header><h2>Игроки</h2></header>
        {players && <div className="grid gap-3 sm:grid-cols-2">{[
          ["Всего игроков", players.totalPlayers], ["Новых игроков", players.newPlayers], ["Сеансов", players.totalSessions],
          ["Списано минут", players.totalSessionMinutes], ["Выдано бонусных минут", players.bonusMinutesGiven], ["Выдано бонусных начислений", players.bonusSessionsGiven],
        ].map(([label, value]) => <div className="rounded-xl bg-[#1f2b38] p-4" key={label}><small>{label}</small><b className="text-xl">{nfmt.format(Number(value))}</b></div>)}</div>}
        <Link className="text-sm text-cyan" href="/sessions-log">Журнал сеансов</Link>
      </section>
    </div>
  </>;
}

type Pnl = { revenue: number; expenses: number; profit: number; rows: { category: string; amount: number; percent: number | null; benchmark: number | null; over: boolean }[] };

function PnlArticles({ params, month, tableRef }: { params: PeriodParams; month: string; tableRef: TableRef }) {
  const { venueId, from, to } = params;
  const [data, setData] = useState<Pnl | null>(null);
  const [bench, setBench] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const { data: rows } = await api.get<Pnl>("/finance/pnl-articles", { params: { venueId, from, to, month, period: "custom" }, signal });
      setData(rows);
    } catch (err) { if (!signal?.aborted) setError(readApiUserError(err, "P&L не загрузился")); }
  }, [venueId, month, from, to]);
  useEffect(() => { const request = new AbortController(); setData(null); setError(""); void load(request.signal); return () => request.abort(); }, [load]);
  async function edit() {
    try {
      const [{ data: cats }, { data: existing }] = await Promise.all([api.get<string[]>("/finance/expense-categories"), api.get<Record<string, number>>("/finance/benchmarks")]);
      setBench(Object.fromEntries([...new Set([...cats, ...Object.keys(existing)])].map((label) => [label, existing[label]?.toString() ?? ""])));
    } catch (err) { setError(readApiUserError(err, "Ориентиры не загрузились")); }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!bench) return;
    try {
      await api.put("/finance/benchmarks", Object.fromEntries(Object.entries(bench).filter(([, value]) => value.trim() !== "").map(([key, value]) => [key, Number(value.replace(",", "."))])));
      setBench(null); void load();
    } catch (err) { setError(readApiUserError(err, "Ориентиры не сохранены")); }
  }
  return <>
    {error && <p className="text-danger" role="alert">{error}</p>}
    {data && <div className="crm-table-wrap"><table className="crm-data-table" ref={tableRef}>
      <thead><tr><th>Статья</th><th>Сумма</th><th>% от выручки</th><th>Ориентир</th><th /></tr></thead>
      <tbody>
        <tr data-selected="true"><td>Выручка</td><td>{formatTenge(data.revenue)}</td><td>{data.revenue ? "100%" : "—"}</td><td colSpan={2}>—</td></tr>
        {data.rows.map((row) => <tr key={row.category}><td>{row.category}</td><td>{formatTenge(row.amount)}</td><td>{row.percent != null ? `${nfmt.format(row.percent)}%` : "—"}</td>
          <td>{row.benchmark != null ? `≤ ${nfmt.format(row.benchmark)}%` : "—"}</td><td>{row.benchmark != null && row.percent != null && <span className="crm-status" data-color={row.over ? "danger" : "success"}>{row.over ? `Выше на ${nfmt.format(Math.round((row.percent - row.benchmark) * 10) / 10)} п.п.` : "В норме"}</span>}</td></tr>)}
        <tr data-selected="true"><td>Итого расходы</td><td>{formatTenge(data.expenses)}</td><td>{pct(data.expenses, data.revenue)}</td><td colSpan={2}>—</td></tr>
        <tr data-selected="true"><td>Прибыль</td><td>{formatTenge(data.profit)}</td><td>{pct(data.profit, data.revenue)}</td><td colSpan={2}>—</td></tr>
      </tbody></table></div>}
    <div><button className="crm-cash-outline" type="button" onClick={() => void edit()}>Ориентиры по статьям</button></div>
    {bench && <CrmDrawer title="Ориентиры по статьям" onClose={() => setBench(null)} footer={<button className="crm-cash-cta" form="benchmarks" type="submit">Сохранить</button>}>
      <form id="benchmarks" className="crm-form-columns" onSubmit={save}>{Object.entries(bench).map(([label, value]) => <CrmField key={label} label={`${label}, %`}><input type="number" min={0} max={100} step="0.1" value={value} onChange={(e) => setBench({ ...bench, [label]: e.target.value })} /></CrmField>)}</form>
      {error && <p className="text-danger" role="alert">{error}</p>}
    </CrmDrawer>}
  </>;
}

type Month = { month: number; revenue: number; expenses: number; profit: number; margin: number; plan: number };
function MonthlyPnl({ venueId, year, tableRef }: { venueId: string; year: number; tableRef: TableRef }) {
  const [rows, setRows] = useState<Month[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    api.get<{ months: Month[] }>("/finance/pnl", { params: { venueId, year }, signal: request.signal }).then(({ data }) => setRows(data.months)).catch((err) => {
      if (!request.signal.aborted) setError(readApiUserError(err, "P&L не загрузился"));
    });
    return () => request.abort();
  }, [venueId, year]);
  return <div className="crm-table-wrap">{error && <p role="alert" className="crm-table-note text-danger">{error}</p>}
    <table className="crm-data-table" ref={tableRef}><thead><tr>{["Месяц", "Выручка", "Расходы", "Прибыль", "Маржа", "План", "Выполнение"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{[...rows].reverse().map((row) => <tr key={row.month}><td className="capitalize">{monthName(`${year}-${String(row.month).padStart(2, "0")}`)}</td><td>{formatTenge(row.revenue)}</td><td>{formatTenge(row.expenses)}</td><td>{formatTenge(row.profit)}</td><td>{row.revenue ? `${row.margin}%` : "—"}</td><td>{row.plan ? formatTenge(row.plan) : "—"}</td><td>{pct(row.revenue, row.plan)}</td></tr>)}</tbody>
    </table></div>;
}

function Expenses({ params, month, refresh, tableRef }: { params: PeriodParams; month: string; refresh: () => void; tableRef: TableRef }) {
  const { venueId, from, to } = params;
  const [rows, setRows] = useState<Expense[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [editor, setEditor] = useState<Expense | "new" | null>(null);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const { data } = await api.get<Expense[]>("/expenses", { params: { venueId, from: `${from}T00:00:00+05:00`, to: `${to}T23:59:59.999+05:00` } });
      setRows(data);
    } catch (err) { setError(readApiUserError(err, "Не удалось загрузить расходы")); }
  }, [venueId, from, to]);
  useEffect(() => { setRows([]); void load(); }, [load]);
  useEffect(() => { api.get<string[]>("/finance/expense-categories").then(({ data }) => setCats(data)).catch(() => {}); }, []);
  function updated() { void load(); refresh(); }
  async function action(run: () => Promise<string>) {
    setError(""); setOk(""); setBusy(true);
    try { setOk(await run()); updated(); }
    catch (err) { setError(readApiUserError(err, "Операция не выполнена")); }
    finally { setBusy(false); }
  }
  const total = rows.reduce((sum, row) => sum + row.amountTenge, 0);
  const fromCash = rows.filter((row) => row.payMethod === "CASH_REGISTER").reduce((sum, row) => sum + row.amountTenge, 0);
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.category, (totals.get(row.category) ?? 0) + row.amountTenge);
  const largest = [...totals].sort((a, b) => b[1] - a[1])[0];
  return <>
    <CrmSectionActions>
      <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => {
        if (!window.confirm(`Повторить расходы прошлого месяца в «${monthName(month)}»?`)) return;
        void action(async () => { const { data } = await api.post("/expenses/repeat-last-month", { venueId, month }); return `Добавлено расходов · ${data.copied}`; });
      }}>Повторить прошлый месяц</button>
      <button type="button" className="crm-room-action" onClick={() => setEditor("new")}><Plus size={16} />Добавить расход</button>
    </CrmSectionActions>
    <div className="crm-stat-row">
      <CrmMetric label="Расходы за период" value={formatTenge(total)} />
      <CrmMetric label="Из кассы" value={formatTenge(fromCash)} />
      <CrmMetric label="Внесено вручную" value={formatTenge(total - fromCash)} />
      <CrmMetric label={largest ? `Крупнейшая статья · ${largest[0]}` : "Крупнейшая статья"} value={largest ? formatTenge(largest[1]) : "—"} />
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}{ok && <p role="status" className="text-success">{ok}</p>}
    <div className="crm-table-wrap"><table className="crm-data-table" ref={tableRef}><thead><tr>{["Дата", "Статья", "Сумма", "Комментарий", "Источник", ""].map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}><td>{localDate(dateOnly(row.occurredOn))}</td><td>{row.article}</td><td>{formatTenge(row.amountTenge)}</td><td>{row.comment || "—"}</td>
        <td><span className="crm-status" data-color={row.payMethod === "CASH_REGISTER" ? "cyan" : "muted"}>{row.payMethod === "CASH_REGISTER" ? "Из кассы" : "Вручную"}</span></td>
        <td>{row.payMethod !== "CASH_REGISTER" && <div className="flex gap-4"><button type="button" aria-label={`Изменить ${row.article}`} className="crm-table-icon" onClick={() => setEditor(row)}><Pencil size={17} /></button>
          <button type="button" aria-label={`Отменить ${row.article}`} className="crm-table-icon" disabled={busy} onClick={() => { if (window.confirm("Отменить этот расход?")) void action(async () => { await api.post(`/expenses/${row.id}/cancel`); return "Расход отменён"; }); }}><Trash2 size={17} /></button></div>}</td></tr>)}</tbody>
    </table>{rows.length === 0 && <p className="crm-table-note">Расходов за период нет</p>}</div>
    {editor && <ExpenseEditor row={editor === "new" ? undefined : editor} venueId={venueId} cats={cats} defaultDay={almatyToday() < to ? almatyToday() : to} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); updated(); }} />}
  </>;
}

function ExpenseEditor({ row, venueId, cats, defaultDay, onClose, onSaved }: { row?: Expense; venueId: string; cats: string[]; defaultDay: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ day: row ? dateOnly(row.occurredOn) : defaultDay, category: row?.category ?? cats[0] ?? "", amount: row?.amountTenge.toString() ?? "", article: row?.article ?? "", comment: row?.comment ?? "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const body = { amountTenge: Number(form.amount), category: form.category, article: form.article.trim() || form.category, comment: form.comment.trim(), occurredOn: `${form.day}T12:00:00+05:00` };
      if (row) await api.patch(`/expenses/${row.id}`, body);
      else await api.post("/expenses", { ...body, venueId, payMethod: "OWNER_CARD" });
      onSaved();
    } catch (err) { setError(readApiUserError(err, "Расход не сохранён")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title={row ? "Изменить расход" : "Добавить расход"} onClose={onClose} footer={<button className="crm-cash-cta" type="submit" form="expense-editor" disabled={busy}>Сохранить</button>}>
    <form id="expense-editor" className="space-y-4" onSubmit={save}>
      {error && <p className="text-danger" role="alert">{error}</p>}
      <div className="crm-form-columns"><CrmField label="Дата"><input type="date" required value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} /></CrmField>
        <CrmField label="Сумма, ₸"><input type="number" required min={1} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></CrmField></div>
      <CrmField label="Статья расходов"><select required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}><option value="">Выберите статью</option>{[...new Set([...cats, ...(row ? [row.category] : [])])].map((cat) => <option key={cat}>{cat}</option>)}</select></CrmField>
      <CrmField label="Название"><input value={form.article} onChange={(e) => setForm({ ...form, article: e.target.value })} /></CrmField>
      <CrmField label="Комментарий"><input value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} /></CrmField>
    </form>
  </CrmDrawer>;
}
