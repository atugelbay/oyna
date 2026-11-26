"use client";

import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { useCrmVenue } from "@/lib/venue-context";
import { payMethodLabel, saleStatusLabel } from "@/lib/crm-labels";
import { formatTenge } from "@/lib/money";
import { useAuth } from "@/lib/auth-context";
import { almatyRange, almatyToday } from "@/lib/almaty";

const METHODS = ["", "CASH", "KASPI", "HALYK", "FREEDOM"] as const;

export default function PaymentsPage() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";
  const [operators, setOperators] = useState<{ id: string; name: string }[]>([]);
  const [operatorId, setOperatorId] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const [totals, setTotals] = useState<any>(null);
  const [error, setError] = useState("");
  const [method, setMethod] = useState("");
  const [cancelledOnly, setCancelledOnly] = useState(false);
  const [scope, setScope] = useState<"current" | "period">("current");
  const [refundForm, setRefundForm] = useState<{ amount: string; reason: string; method: string } | null>(null);
  const [from, setFrom] = useState(almatyToday());
  const [to, setTo] = useState(almatyToday());
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);

  const filterParams = {
    venueId: selectedVenueId,
    method: method || undefined,
    cancelled: cancelledOnly ? "1" : undefined,
    operatorId: isAdmin && operatorId ? operatorId : undefined,
    ...(scope === "current" ? { scope } : almatyRange(from, to)),
  };

  async function load(signal?: AbortSignal) {
    if (!selectedVenueId) {
      setRows([]);
      setTotals(null);
      return;
    }
    setError("");
    try {
      const { data } = await api.get("/cash/sales", { params: { ...filterParams, limit: 500 }, signal });
      if (signal?.aborted) return;
      setRows(data.data ?? []);
      setTotals(data.totals);
    } catch (e: any) {
      if (signal?.aborted) return;
      setRows([]);
      setTotals(null);
      setError(e?.response?.data?.message || "Не удалось загрузить оплаты");
    }
  }

  useEffect(() => {
    setSelected(null);
    setRefundForm(null);
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [selectedVenueId, method, cancelledOnly, scope, from, to, operatorId]);

  useEffect(() => {
    if (!isAdmin) return;
    api
      .get("/settings/employees")
      .then(({ data }) => {
        const list = Array.isArray(data) ? data : data?.data ?? [];
        setOperators(list.map((e: any) => ({ id: String(e.id), name: String(e.name || e.nickname || e.phone) })));
      })
      .catch(() => setOperators([]));
  }, [isAdmin]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => {
      const blob = [
        row.operatorName,
        row.playerNickname,
        ...(row.playerNicknames ?? []),
        row.playerPhone,
        row.number,
        ...(row.lines?.map((l: any) => l.name) ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(needle);
    });
  }, [rows, q]);

  const byMethod = useMemo(() => {
    const map: Record<string, number> = { CASH: 0, KASPI: 0, HALYK: 0, FREEDOM: 0 };
    for (const row of filtered) {
      if (row.status === "CANCELLED") continue;
      for (const pay of row.payments ?? []) {
        map[pay.method] = (map[pay.method] ?? 0) + pay.amountTenge;
      }
    }
    return map;
  }, [filtered]);

  async function cancelSelected() {
    if (!selected) return;
    const reason = window.prompt("Причина отмены");
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await api.post(`/cash/sales/${selected.id}/cancel`, { reason: reason.trim() });
      setSelected(null);
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || "Отмена не прошла");
    } finally {
      setBusy(false);
    }
  }

  async function refundSelected() {
    if (!selected?.canRefund || !refundForm) return;
    const amount = Number(refundForm.amount);
    const limit = selected.totalTenge - selected.refundTenge;
    if (!Number.isInteger(amount) || amount < 1 || amount > limit || !refundForm.reason.trim()) {
      setError(`Укажите причину и сумму возврата от 1 до ${formatTenge(limit)}`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.post(`/cash/sales/${selected.id}/refund`, {
        amountTenge: amount,
        reason: refundForm.reason.trim(),
        method: refundForm.method,
      });
      setSelected(null);
      setRefundForm(null);
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || "Возврат не прошёл");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 text-text-primary">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Оплаты</h1>
        <button
          type="button"
          className="min-h-11 rounded-xl bg-bg-secondary px-3 text-sm"
          disabled={!selectedVenueId}
          onClick={async () => {
            const { data } = await api.get("/cash/sales/export", {
              params: filterParams,
              responseType: "blob",
            });
            const url = URL.createObjectURL(data);
            const link = document.createElement("a");
            link.href = url;
            link.download = "oyna-sales.xls";
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          Скачать Excel
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <select aria-label="Период оплат" value={scope} onChange={(e) => setScope(e.target.value as "current" | "period")} className="min-h-11 rounded-xl bg-bg-secondary px-3 text-sm">
          <option value="current">Текущая смена</option>
          <option value="period">По датам</option>
        </select>
        {scope === "period" && (
          <>
            <input aria-label="Дата с" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-h-11 rounded-xl bg-bg-secondary px-3 text-sm" />
            <input aria-label="Дата по" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-11 rounded-xl bg-bg-secondary px-3 text-sm" />
          </>
        )}
        <select value={method} onChange={(e) => setMethod(e.target.value)} className="min-h-11 rounded-xl bg-bg-secondary px-3 text-sm">
          <option value="">Все способы</option>
          {METHODS.filter(Boolean).map((m) => (
            <option key={m} value={m}>
              {payMethodLabel(m)}
            </option>
          ))}
        </select>
        {isAdmin ? (
          <select
            value={operatorId}
            onChange={(e) => setOperatorId(e.target.value)}
            className="min-h-11 rounded-xl bg-bg-secondary px-3 text-sm"
          >
            <option value="">Все операторы</option>
            {operators.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        ) : null}
        <label className="flex min-h-11 items-center gap-2 rounded-xl bg-bg-secondary px-3 text-sm">
          <input type="checkbox" checked={cancelledOnly} onChange={(e) => setCancelledOnly(e.target.checked)} />
          Только отменённые
        </label>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Поиск"
          className="min-h-11 min-w-[10rem] flex-1 rounded-xl bg-bg-secondary px-3 text-sm"
        />
      </div>

      {totals ? (
        <p className="text-sm text-text-secondary">
          {totals.count} оплат · {formatTenge(totals.sum)} · средний {formatTenge(totals.average)}
        </p>
      ) : null}
      <p className="text-sm text-text-secondary">
        {Object.entries(byMethod)
          .filter(([, sum]) => sum > 0)
          .map(([m, sum]) => `${payMethodLabel(m)} ${formatTenge(sum as number)}`)
          .join(" · ") || "Нет проведённых оплат в выборке"}
      </p>
      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      <div className="space-y-2">
        {filtered.map((row) => (
          <button
            key={row.id}
            type="button"
            onClick={() => { setSelected(row); setRefundForm(null); setError(""); }}
            className="flex w-full flex-col gap-1 rounded-xl bg-bg-secondary p-3 text-left text-sm hover:bg-white/5"
          >
            <span className="font-semibold">
              №{row.number} · {row.isBarter ? "Бартер" : formatTenge(row.totalTenge)} · {saleStatusLabel(row.status)}
            </span>
            <span className="text-text-secondary">
              {new Date(row.createdAt).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })} · {row.operatorName}
              {row.shift?.number != null ? ` · смена ${row.shift.number}` : ""}
            </span>
            <span>
              {row.isGuest ? "Гость" : (row.playerNicknames ?? []).join(", ") || "без игрока"}
              {" · "}
              {(row.lines ?? []).map((l: any) => `${l.name}${l.qty > 1 ? ` ×${l.qty}` : ""}`).join(", ")}
              {row.minutesCredited ? ` · ${row.minutesCredited} мин` : ""}
            </span>
            <span className="text-text-secondary">
              {row.isBarter
                ? row.comment || "Бартер"
                : (row.payments ?? []).map((p: any) => `${payMethodLabel(p.method)} ${formatTenge(p.amountTenge)}`).join(" + ")}
              {row.refundTenge > 0 ? ` · возврат ${formatTenge(row.refundTenge)}` : ""}
              {row.status === "COMPLETED" && !row.isBarter && !row.receiptChecked ? " · без чека" : ""}
            </span>
          </button>
        ))}
      </div>

      {selected ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-[#141C26] p-5">
            <h2 className="text-lg font-semibold">Оплата №{selected.number}</h2>
            <p className="mt-1 text-sm text-text-secondary">
              {saleStatusLabel(selected.status)} · {new Date(selected.createdAt).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}
            </p>
            <p className="mt-3 text-2xl font-bold tabular-nums">{formatTenge(selected.totalTenge)}</p>
            <div className="mt-4 space-y-2 text-sm">
              <p>Оператор: {selected.operatorName}</p>
              <p>Смена: {selected.shift?.number ?? "—"}</p>
              <p>
                {selected.isGuest
                  ? "Гость — без минут"
                  : `Игроки: ${(selected.playerNicknames ?? []).join(", ") || "без аккаунта"}`}
                {selected.playerPhone ? ` · ${selected.playerPhone}` : ""}
              </p>
              <p>Минуты: {selected.minutesCredited ?? 0}</p>
              <p>Чек: {selected.receiptChecked ? "пробит" : "не отмечен"}{selected.receiptNumber ? ` · ${selected.receiptNumber}` : ""}</p>
              <p className="font-medium">Состав</p>
              <ul className="list-disc pl-5">
                {(selected.lines ?? []).map((l: any) => (
                  <li key={l.id}>
                    {l.name} × {l.qty} — {formatTenge(l.priceTenge * l.qty)}
                    {l.minutes ? ` · ${l.minutes * l.qty} мин` : ""}
                  </li>
                ))}
              </ul>
              <p className="font-medium">Оплата</p>
              <ul className="list-disc pl-5">
                {(selected.payments ?? []).map((p: any) => (
                  <li key={p.id}>
                    {payMethodLabel(p.method)} {formatTenge(p.amountTenge)}
                    {p.changeTenge != null ? ` · сдача ${formatTenge(p.changeTenge)}` : ""}
                  </li>
                ))}
              </ul>
              {selected.cancelReason ? <p>Причина отмены: {selected.cancelReason}</p> : null}
              {selected.refundTenge > 0 ? (
                <p>
                  Возврат: {formatTenge(selected.refundTenge)}
                  {selected.refundReason ? ` · ${selected.refundReason}` : ""}
                </p>
              ) : null}
              {selected.isBarter && selected.comment ? <p>Бартер: {selected.comment}</p> : null}
            </div>
            {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
            {refundForm && (
              <div className="mt-4 grid gap-2">
                <p className="text-sm text-text-secondary">Можно вернуть до {formatTenge(selected.totalTenge - selected.refundTenge)}</p>
                <input aria-label="Сумма возврата" placeholder="Сумма возврата" inputMode="numeric" className="min-h-11 rounded-xl bg-bg-card px-3" value={refundForm.amount} onChange={(e) => setRefundForm({ ...refundForm, amount: e.target.value })} />
                <input aria-label="Причина возврата" placeholder="Причина возврата" className="min-h-11 rounded-xl bg-bg-card px-3" value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} />
                <select aria-label="Способ возврата" className="min-h-11 rounded-xl bg-bg-card px-3" value={refundForm.method} onChange={(e) => setRefundForm({ ...refundForm, method: e.target.value })}>
                  {METHODS.filter(Boolean).map((method) => <option key={method} value={method}>{payMethodLabel(method)}</option>)}
                </select>
              </div>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              {selected.canCancel && !refundForm ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={cancelSelected}
                  className="min-h-12 rounded-xl bg-bg-card px-4"
                >
                  Отменить
                </button>
              ) : null}
              {selected.canRefund && (
                <button type="button" disabled={busy} className="min-h-12 rounded-xl bg-bg-card px-4" onClick={() => refundForm ? void refundSelected() : setRefundForm({ amount: "", reason: "", method: "CASH" })}>
                  {refundForm ? "Провести возврат" : "Возврат"}
                </button>
              )}
              <button type="button" className="min-h-12 rounded-xl bg-cyan px-4 font-semibold text-black" onClick={() => setSelected(null)}>
                Закрыть
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
