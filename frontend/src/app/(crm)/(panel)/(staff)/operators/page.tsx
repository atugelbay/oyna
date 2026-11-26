"use client";

import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmChips, CrmDetailRow } from "@/components/crm/CrmSection";
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { useCrmVenue } from "@/lib/venue-context";
import { formatTenge } from "@/lib/money";
import { almatyRange, almatyToday } from "@/lib/almaty";
import { readApiUserError } from "@/lib/api-error-message";

type OperatorRow = {
  operatorId: string;
  operatorName: string;
  role?: string;
  attendance?: { shifts: number; workedHours: number; lates: number; lateMinutes: number; missed: number };
  shifts: number;
  sales: number;
  cancelled: number;
  cancelledSum: number;
  unchecked: number;
  cash: number;
  kaspi: number;
  halyk: number;
  freedom: number;
  gaps: number;
  manualMinutes: number;
  compensations: number;
  compensationMinutes: number;
};

type Kind = "sales" | "cancelled" | "unchecked" | "compensations" | "manual" | "gaps";

const KIND_TITLE: Record<Kind, string> = {
  sales: "Продажи",
  cancelled: "Отменённые продажи",
  unchecked: "Продажи без чека",
  compensations: "Компенсации",
  manual: "Ручные минуты",
  gaps: "Смены с расхождением",
};

export default function OperatorsPage() {
  const { selectedVenueId } = useCrmVenue();
  const today = almatyToday();
  const [sort, setSort] = useState("sales");
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [rows, setRows] = useState<OperatorRow[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<{ row: OperatorRow; kind: Kind } | null>(null);

  const load = useCallback(() => {
    api
      .get("/cash/operators", { params: { venueId: selectedVenueId || undefined, ...almatyRange(from, to) } })
      .then(({ data }) => {
        setRows(Array.isArray(data) ? data : []);
        setError("");
      })
      .catch((e) => setError(readApiUserError(e, "Итоги по операторам видит владелец")));
  }, [selectedVenueId, from, to]);

  useEffect(() => load(), [load]);

  function metric(row: OperatorRow, kind: Kind, value: React.ReactNode) {
    return <button type="button" className="font-semibold text-cyan hover:underline" onClick={() => setOpen({ row, kind })}>{value}</button>;
  }
  const volume = (row: OperatorRow) => row.cash + row.kaspi + row.halyk + row.freedom;
  const ranked = [...rows].sort((a, b) => sort === "hours" ? (b.attendance?.workedHours ?? 0) - (a.attendance?.workedHours ?? 0) : sort === "attendance" ? (a.attendance?.lates ?? 0) - (b.attendance?.lates ?? 0) : volume(b) - volume(a));

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-3">
      <input type="date" aria-label="Начало периода" value={from} max={to} onChange={(e) => setFrom(e.target.value || today)} className="crm-report-month" />
      <input type="date" aria-label="Конец периода" value={to} min={from} onChange={(e) => setTo(e.target.value || today)} className="crm-report-month" />
      <CrmChips value={sort} onChange={setSort} label="Сортировка сотрудников" options={[{ value: "sales", label: "По выручке" }, { value: "hours", label: "По часам" }, { value: "attendance", label: "По опозданиям" }]} />
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {!rows.length && !error && <p className="text-text-secondary">За период нет операций</p>}
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
      {ranked.map((row, index) => <section key={row.operatorId} className="crm-section-panel">
        <header><h2>{row.operatorName}</h2><span className="rounded-full bg-[#243342] px-2 py-1">{index + 1}</span></header>
        <p className="mt-2 text-xs text-text-secondary">{row.role === "ADMIN" ? "Владелец" : row.role === "MANAGER" ? "Менеджер" : "Оператор"}</p>
        <p className="my-3 text-xl font-semibold">{formatTenge(volume(row))}</p>
        <CrmDetailRow value={`${row.attendance?.shifts ?? row.shifts} · ${row.attendance?.workedHours ?? 0} ч`}>Смены · часы</CrmDetailRow>
        <CrmDetailRow value={`${row.attendance?.lates ?? 0} · ${row.attendance?.missed ?? 0}`}>Опоздания · пропуски</CrmDetailRow>
        <CrmDetailRow value={metric(row, "sales", row.sales)}>Оплаты</CrmDetailRow>
        <CrmDetailRow value={metric(row, "unchecked", row.unchecked)}>Без чека</CrmDetailRow>
        <CrmDetailRow value={metric(row, "cancelled", row.cancelled)}>Отмены</CrmDetailRow>
        <CrmDetailRow value={metric(row, "compensations", `${row.compensations} · ${row.compensationMinutes} мин`)}>Компенсации</CrmDetailRow>
        <CrmDetailRow value={metric(row, "manual", `${row.manualMinutes} мин`)}>Ручные минуты</CrmDetailRow>
        <CrmDetailRow value={metric(row, "gaps", row.gaps)}>Расхождения</CrmDetailRow>
        <small>Наличные {formatTenge(row.cash)} · Kaspi {formatTenge(row.kaspi)}</small>
        <small>Halyk {formatTenge(row.halyk)} · Freedom {formatTenge(row.freedom)}</small>
      </section>)}
    </div>
      {open ? (
        <Operations
          operatorId={open.row.operatorId}
          title={`${open.row.operatorName}: ${KIND_TITLE[open.kind]}`}
          kind={open.kind}
          venueId={selectedVenueId}
          from={from}
          to={to}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>;
}

function Operations({
  operatorId,
  title,
  kind,
  venueId,
  from,
  to,
  onClose,
}: {
  operatorId: string;
  title: string;
  kind: Kind;
  venueId: string | null;
  from: string;
  to: string;
  onClose: () => void;
}) {
  const [items, setItems] = useState<{ id: string; at: string; title: string; detail: string }[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get(`/team/operators/${operatorId}/operations`, {
        params: { kind, venueId: venueId || undefined, ...almatyRange(from, to) },
      })
      .then(({ data }) => setItems(Array.isArray(data) ? data : []))
      .catch((e) => {
        setItems([]);
        setError(readApiUserError(e, "Не загрузилось"));
      });
  }, [operatorId, kind, venueId, from, to]);

  return <CrmDrawer title={title} onClose={onClose} footer={<button type="button" onClick={onClose} className="crm-cash-cta">Готово</button>}>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {!items && <p className="text-text-secondary">Загрузка…</p>}
    {items?.length === 0 && !error && <p className="text-text-secondary">Операций за период нет</p>}
    <div className="crm-drawer-stack">
      {items?.map((item) => <div key={item.id} className="crm-drawer-card">
        <h3>{item.title}</h3>
        <small>{new Date(item.at).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}</small>
        {item.detail && <p className="text-sm text-text-secondary">{item.detail}</p>}
      </div>)}
    </div>
  </CrmDrawer>;
}
