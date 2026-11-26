"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Banknote, CircleAlert, ReceiptText, Store } from "lucide-react";
import api from "@/lib/api";
import { useCrmVenue } from "@/lib/venue-context";
import { payMethodLabel, saleStatusLabel } from "@/lib/crm-labels";
import { formatTenge } from "@/lib/money";
import { useAuth } from "@/lib/auth-context";
import { almatyRange, almatyToday } from "@/lib/almaty";
import { readApiUserError } from "@/lib/api-error-message";
import { useCrmDictionary } from "@/lib/crm-dictionaries";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmChips, CrmDetailRow, CrmField, CrmMetric, CrmSectionActions } from "@/components/crm/CrmSection";
import { CertificateActivation, certificateStatus, type GiftCertificate } from "@/components/crm/CertificateActivation";

const methods = ["CASH", "KASPI", "HALYK", "FREEDOM"];
const periods = [
  { value: "current", label: "Текущая смена" }, { value: "today", label: "Сегодня" },
  { value: "week", label: "7 дней" }, { value: "month", label: "30 дней" }, { value: "custom", label: "Указать период" },
];
const defaultReasons = ["Ошибка кассира", "Клиент передумал", "Двойная оплата", "Другое"].map((label) => ({ value: label, label }));
type Sale = {
  id: string; number: number; createdAt: string; operatorName: string; status: string; receiptChecked: boolean;
  isBarter: boolean; isGuest: boolean; totalTenge: number; refundTenge: number; minutesCredited: number;
  playerNicknames: string[]; playerPhone?: string; priceOverrideReason?: string; canCancel: boolean; canRefund: boolean;
  comment?: string; cancelReason?: string; refundReason?: string; usedMinutes?: number; minuteUsage?: { nickname: string; used: number; remaining: number }[];
  lines: { id: string; name: string; qty: number; priceTenge: number; minutes: number }[];
  payments: { id: string; method: string; amountTenge: number }[];
};

function localDate(value: string, time = true) {
  return new Date(value).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", ...(time ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }) });
}

function paymentText(sale: Sale) {
  return sale.isBarter ? "Бартер" : sale.payments.map((p) => `${payMethodLabel(p.method)} ${formatTenge(p.amountTenge)}`).join(" + ") || "—";
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PaymentJournal({ initialCertificates = false }: { initialCertificates?: boolean }) {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const admin = user?.role === "ADMIN";
  const [operators, setOperators] = useState<{ id: string; name: string }[]>([]);
  const [operatorId, setOperatorId] = useState("");
  const [rows, setRows] = useState<Sale[]>([]);
  const [totals, setTotals] = useState({ count: 0, sum: 0, average: 0, unchecked: 0 });
  const [error, setError] = useState("");
  const [method, setMethod] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [period, setPeriod] = useState(initialCertificates ? "month" : "current");
  const today = almatyToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [query, setQuery] = useState("");
  const [showCertificates, setShowCertificates] = useState(initialCertificates);
  const [certificates, setCertificates] = useState<GiftCertificate[]>([]);
  const [activation, setActivation] = useState<string | null>(null);
  const [selected, setSelected] = useState<Sale | null>(null);

  const start = period === "custom" ? from : almatyToday(new Date(Date.now() - (period === "month" ? 29 : period === "week" ? 6 : 0) * 86400000));
  const end = period === "custom" ? to : today;
  const load = useCallback(async (signal?: AbortSignal) => {
    if (!selectedVenueId) return;
    try {
      if (showCertificates) {
        const { data } = await api.get<GiftCertificate[]>("/certificates", { params: { venueId: selectedVenueId, ...almatyRange(start, end) }, signal });
        setCertificates(data);
      } else {
        const { data } = await api.get("/cash/sales", { params: {
          venueId: selectedVenueId, scope: period === "current" ? "current" : undefined,
          ...period !== "current" && almatyRange(start, end), method: method || undefined,
          cancelled: cancelled ? "1" : undefined, operatorId: admin ? operatorId || undefined : undefined, limit: 500,
        }, signal });
        setRows(data.data ?? []);
        setTotals(data.totals);
      }
      setError("");
    } catch (e) { if (!signal?.aborted) setError(readApiUserError(e, "Журнал не загрузился")); }
  }, [admin, cancelled, end, method, operatorId, period, selectedVenueId, showCertificates, start]);

  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  useEffect(() => {
    if (!admin) return;
    api.get("/settings/employees").then(({ data }) => setOperators(data)).catch(() => setOperators([]));
  }, [admin]);

  const filtered = rows.filter((row) => [row.number, row.operatorName, row.playerPhone, ...row.playerNicknames, ...row.lines.map((line) => line.name)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const visibleCerts = certificates.filter((row) => [row.code, row.title, row.activatedForName].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const certStats = [
    { name: "Продано", rows: certificates },
    { name: "Активировано", rows: certificates.filter((c) => certificateStatus(c) === "ACTIVATED") },
    { name: "Ждут активации", rows: certificates.filter((c) => certificateStatus(c) === "SOLD") },
    { name: "Истёк срок", rows: certificates.filter((c) => certificateStatus(c) === "EXPIRED") },
  ];

  async function exportRows() {
    if (showCertificates) {
      const lines = [["Код", "Номинал, мин", "Цена, ₸", "Продан", "Действует до", "Статус"], ...visibleCerts.map((row) => [row.code, row.minutes, row.priceTenge, localDate(row.soldAt), localDate(row.activateBy, false), certificateStatus(row)])];
      download(new Blob(["\uFEFF" + lines.map((line) => line.join("\t")).join("\r\n")], { type: "text/tab-separated-values;charset=utf-8" }), "oyna-certificates.tsv");
      return;
    }
    try {
      const { data } = await api.get("/cash/sales/export", { responseType: "blob", params: {
        venueId: selectedVenueId, scope: period === "current" ? "current" : undefined,
        ...period !== "current" && almatyRange(start, end), method: method || undefined,
        cancelled: cancelled ? "1" : undefined, operatorId: admin ? operatorId || undefined : undefined,
      } });
      download(data, "oyna-sales.xls");
    } catch (e) { setError(readApiUserError(e, "Выгрузка не удалась")); }
  }

  return <>
    <CrmSectionActions>
      <button className="crm-cash-outline" type="button" disabled={!selectedVenueId} onClick={() => void exportRows()}>Скачать Excel</button>
      <Link className="crm-cash-outline" href="/cash#movement">Внести / изъять</Link>
      <Link className="crm-cash-outline" href="/cash#shift-summary">Итог смены</Link>
    </CrmSectionActions>
    <div className="crm-filter-row">
      <CrmChips label="Период" options={showCertificates ? periods.slice(1) : periods} value={period} onChange={setPeriod} />
      {period === "custom" && <><input aria-label="Дата с" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><input aria-label="Дата по" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></>}
      {!showCertificates && <>
        {admin && <select aria-label="Оператор" value={operatorId} onChange={(e) => setOperatorId(e.target.value)}><option value="">Оператор: Все</option>{operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}
        <select aria-label="Способ оплаты" value={method} onChange={(e) => setMethod(e.target.value)}><option value="">Способ: Все</option>{methods.map((m) => <option key={m} value={m}>{payMethodLabel(m)}</option>)}</select>
      </>}
      <div className="crm-cash-chips">{!showCertificates && <button type="button" aria-pressed={cancelled} onClick={() => setCancelled(!cancelled)}>Отменённые</button>}
        <button type="button" aria-pressed={showCertificates} onClick={() => { if (!showCertificates && period === "current") setPeriod("month"); setShowCertificates(!showCertificates); setQuery(""); }}>Сертификаты</button></div>
      <input className="crm-payment-query" aria-label="Поиск" placeholder={showCertificates ? "Код или игрок" : "Поиск по оплатам"} value={query} onChange={(e) => setQuery(e.target.value)} />
    </div>
    {error && <p className="text-danger" role="alert">{error}</p>}
    <div className="crm-stat-row">{showCertificates ? certStats.map(({ name, rows }) => <CrmMetric key={name} label={name} value={rows.length} detail={`на ${formatTenge(rows.reduce((sum, c) => sum + c.priceTenge, 0))}`} icon={<ReceiptText size={20} />} />) : <>
      <CrmMetric label="Оплат" value={totals.count} icon={<ReceiptText size={20} />} />
      <CrmMetric label="Выручка" value={formatTenge(totals.sum)} icon={<Banknote size={20} />} />
      <CrmMetric label="Средний чек" value={formatTenge(totals.average)} icon={<Store size={20} />} />
      <CrmMetric label="Без чека" value={totals.unchecked ?? 0} icon={<CircleAlert size={20} />} />
    </>}</div>
    {showCertificates ? <div className="crm-table-wrap"><table className="crm-data-table">
      <thead><tr>{["Код", "Номинал", "Цена", "Продан", "Активирован", "Действует до", "Статус", ""].map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{visibleCerts.map((row) => {
        const status = certificateStatus(row);
        return <tr key={row.id}><td className="font-medium">{row.code}</td><td>{row.minutes} мин</td><td>{formatTenge(row.priceTenge)}</td>
          <td>{localDate(row.soldAt)}<small>{[row.soldByName, ...(row.methods ?? []).map(payMethodLabel)].filter(Boolean).join(" · ")}</small></td>
          <td>{row.activatedForName || (row.activatedAt ? "Игрок" : "—")}{row.activatedAt && <small>{localDate(row.activatedAt)}</small>}</td>
          <td>{localDate(row.activateBy, false)}</td><td><span className="crm-status" data-color={status === "ACTIVATED" ? "green" : status === "SOLD" ? "cyan" : undefined}>{status === "ACTIVATED" ? "Активирован" : status === "SOLD" ? "Ждёт активации" : "Истёк"}</span></td>
          <td>{status === "SOLD" && <button type="button" className="crm-cash-outline" onClick={() => setActivation(row.code)}>Активировать</button>}</td></tr>;
      })}</tbody></table>{visibleCerts.length === 0 && <p className="crm-table-note">Сертификаты не найдены</p>}</div> :
      <div className="crm-table-wrap"><table className="crm-data-table">
        <thead><tr>{["Время", "Оператор", "Игрок", "Что куплено", "Минуты", "Сумма", "Способ", "Чек"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{filtered.map((row) => <tr key={row.id} data-clickable="true">
          <td><button className="crm-table-link text-cyan" type="button" aria-label={`Оплата №${row.number}`} onClick={() => setSelected(row)}>{new Date(row.createdAt).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" })}</button></td>
          <td>{row.operatorName}</td><td>{row.playerNicknames.join(", ") || (row.isGuest ? "Гость" : "—")}</td>
          <td>{row.lines.map((line) => `${line.name}${line.qty > 1 ? ` × ${line.qty}` : ""}`).join(" · ")}{row.priceOverrideReason && <small>Цена изменена · {row.operatorName}</small>}</td>
          <td>{row.status === "CANCELLED" ? "отменено" : row.minutesCredited ? `+${row.minutesCredited}` : "—"}</td>
          <td>{formatTenge(row.totalTenge)}{row.refundTenge > 0 && <small>Возврат {formatTenge(row.refundTenge)}</small>}</td><td>{paymentText(row)}</td>
          <td>{row.isBarter ? "—" : <span className="crm-status" data-color={row.status === "CANCELLED" ? "red" : row.receiptChecked ? "green" : "amber"}>{row.status === "CANCELLED" ? "Отменена" : row.receiptChecked ? "пробит" : "без чека"}</span>}</td>
        </tr>)}</tbody></table>{filtered.length === 0 && <p className="crm-table-note">Оплаты не найдены</p>}</div>}
    {activation !== null && <CertificateActivation initialCode={activation} certificates={certificates} onClose={() => setActivation(null)} onActivated={() => { setActivation(null); void load(); }} />}
    {selected && <SaleDrawer key={selected.id} sale={selected} onClose={() => setSelected(null)} onDone={() => { setSelected(null); void load(); }} />}
  </>;
}

function SaleDrawer({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<"view" | "cancel" | "refund">("view");
  const entries = useCrmDictionary("cancellation");
  const reasons = entries?.map(({ label }) => ({ label, value: label })) ?? defaultReasons;
  const [chosenReason, setReason] = useState("");
  const reason = reasons.some((entry) => entry.value === chosenReason) ? chosenReason : reasons[0]?.value ?? "";
  const [comment, setComment] = useState("");
  const [method, setMethod] = useState(sale.payments[0]?.method ?? "CASH");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const remaining = sale.totalTenge - sale.refundTenge;
  const parsed = Number(amount);
  const refundMethods = [...new Set(sale.payments.map((p) => p.method))];

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !comment.trim() || mode === "view" || (mode === "cancel" && !reason)) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/cash/sales/${sale.id}/${mode}`, mode === "cancel" ? { reason: `${reason} · ${comment.trim()}` } : { amountTenge: parsed, reason: comment.trim(), method });
      onDone();
    } catch (e) { setError(readApiUserError(e, "Операция не выполнена")); }
    finally { setBusy(false); }
  }

  const title = mode === "cancel" ? "Отменить продажу" : mode === "refund" ? "Возврат" : `Оплата №${sale.number}`;
  return <CrmDrawer title={title} onClose={onClose} footer={mode === "view" ? <>
    {sale.canCancel && <button type="button" className="crm-cash-outline" onClick={() => setMode("cancel")}>Отменить продажу</button>}
    {sale.canRefund && <button type="button" className="crm-cash-cta" onClick={() => setMode("refund")}>Возврат</button>}
  </> : <button type="submit" form="sale-operation" className="crm-cash-cta" disabled={busy || !comment.trim() || (mode === "cancel" && !reason) || (mode === "refund" && (!Number.isInteger(parsed) || parsed < 1 || parsed > remaining))}>{mode === "cancel" ? "Отменить продажу" : `Вернуть ${formatTenge(parsed || 0)}`}</button>}>
    <form id="sale-operation" className="crm-drawer-stack" onSubmit={submit}>
      <div className="crm-drawer-card">
        <small>Оплата №{sale.number} · {localDate(sale.createdAt)} · {sale.operatorName}</small>
        <strong className="text-[28px] font-semibold">{formatTenge(sale.totalTenge)}</strong>
        {sale.lines.map((line) => <CrmDetailRow key={line.id} value={formatTenge(line.qty * line.priceTenge)}>{line.name}{line.qty > 1 && ` × ${line.qty}`}</CrmDetailRow>)}
        <div className="mt-4">{paymentText(sale)}<small>{saleStatusLabel(sale.status)} · {sale.receiptChecked ? "чек пробит" : "чек не отмечен"}</small>
          <small>{sale.playerNicknames.join(", ") || (sale.isGuest ? "Гость" : "")}</small>
          {sale.priceOverrideReason && <small>Цена изменена · {sale.priceOverrideReason}</small>}
          {sale.cancelReason && <small>{sale.cancelReason}</small>}
          {sale.refundTenge > 0 && <small>Возврат {formatTenge(sale.refundTenge)} · {sale.refundReason}</small>}
        </div>
      </div>
      {!!sale.usedMinutes && <p className="crm-drawer-notice">Часть минут уже сыграна · {sale.usedMinutes} мин</p>}
      {mode === "cancel" && <section><h3 className="crm-field-heading">Что произойдёт</h3><CrmDetailRow value={sale.minutesCredited ? `${sale.minutesCredited} мин` : "—"}>Минуты снимем</CrmDetailRow><CrmDetailRow value="Отменена">Продажа</CrmDetailRow><CrmDetailRow value={paymentText(sale)}>Вернуть деньги</CrmDetailRow></section>}
      {mode === "refund" && sale.minuteUsage?.length ? <section><h3 className="crm-field-heading">Минуты</h3>{sale.minuteUsage.map((item) => <CrmDetailRow key={item.nickname} value={`сыграно ${item.used} · снимем ${item.remaining}`}>{item.nickname}</CrmDetailRow>)}</section> : null}
      {mode === "refund" && <section><h3 className="crm-field-heading">Сколько вернуть</h3><CrmField label="Сумма возврата" hint={`Можно вернуть до ${formatTenge(remaining)}`}><input type="number" min={1} max={remaining} required value={amount} onChange={(e) => setAmount(e.target.value)} /></CrmField>
        <CrmChips label="Способ возврата" options={refundMethods.map((value) => ({ value, label: payMethodLabel(value) }))} value={method} onChange={setMethod} />
      </section>}
      {mode !== "view" && <section><h3 className="crm-field-heading">Причина</h3>{mode === "cancel" && <CrmChips options={reasons} value={reason} onChange={setReason} />}
        <CrmField label="Комментарий" hint="Обязательно"><input required value={comment} onChange={(e) => setComment(e.target.value)} /></CrmField>
      </section>}
      {error && <p className="text-danger" role="alert">{error}</p>}
    </form>
  </CrmDrawer>;
}
