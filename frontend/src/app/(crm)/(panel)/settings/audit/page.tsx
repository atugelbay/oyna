"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";
import { almatyRange } from "@/lib/almaty";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmField } from "@/components/crm/CrmSection";
import { readApiUserError } from "@/lib/api-error-message";

type AuditRow = { id: string; actorId?: string; actorName?: string; action: string; entity: string; entityId?: string; detail?: string; createdAt: string };
const timestamp = (value: string) => new Date(value).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" });
const actions: Record<string, string> = {
  catalog_update: "Изменение товара", stock_receipt: "Приход товара", stock_write_off: "Списание", stock_inventory: "Инвентаризация",
  dictionary_create: "Добавление значения", dictionary_update: "Изменение значения", dictionary_remove: "Удаление значения",
  schedule_create: "Добавление смены", schedule_update: "Изменение смены", schedule_times: "Сверка времени смены",
  tournament_team_reset: "Сброс попытки", tournament_team_disqualify: "Дисквалификация", tournament_team_substitute: "Замена игрока",
};
const actionName = (action: string) => actions[action] ?? action;

function formatDetail(detail?: string) {
  if (!detail) return "—";
  try { return JSON.stringify(JSON.parse(detail), null, 2); }
  catch { return detail; }
}

export default function SettingsAuditPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [initialRows, setInitialRows] = useState<AuditRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [actorId, setActorId] = useState("");
  const [action, setAction] = useState("");
  const [selected, setSelected] = useState<AuditRow | null>(null);
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError("");
    api.get<AuditRow[]>("/audit", { params: { limit: 200, ...almatyRange(from, to), actorId: actorId || undefined, action: action || undefined }, signal: request.signal })
      .then(({ data }) => { setRows(data); if (!from && !to && !actorId && !action) setInitialRows(data); })
      .catch((err) => { if (!request.signal.aborted) setError(readApiUserError(err, "Не удалось загрузить журнал")); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [from, to, actorId, action]);
  const actors = new Map(initialRows.flatMap((row) => row.actorId ? [[row.actorId, row.actorName || row.actorId] as const] : []));
  const options = [...new Set(initialRows.map((row) => row.action))].sort((a, b) => actionName(a).localeCompare(actionName(b)));
  return <>
    <div className="flex flex-wrap gap-2">
      <input type="date" aria-label="Начало периода" className="crm-report-month" max={to || undefined} value={from} onChange={(e) => setFrom(e.target.value)} />
      <input type="date" aria-label="Конец периода" className="crm-report-month" min={from || undefined} value={to} onChange={(e) => setTo(e.target.value)} />
      <select aria-label="Сотрудник" className="crm-report-month" value={actorId} onChange={(e) => setActorId(e.target.value)}><option value="">Сотрудник · Все</option>{[...actors].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
      <select aria-label="Действие" className="crm-report-month" value={action} onChange={(e) => setAction(e.target.value)}><option value="">Действие · Все</option>{options.map((key) => <option key={key} value={key}>{actionName(key)}</option>)}</select>
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div className="crm-table-wrap"><table className="crm-data-table"><thead><tr><th>Дата и время</th><th>Кто</th><th>Действие</th><th>Объект</th><th>Детали</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id} data-clickable="true"><td className="whitespace-nowrap">{timestamp(row.createdAt)}</td><td>{row.actorName || row.actorId?.slice(0, 8) || "Система"}</td>
        <td><button type="button" className="crm-table-link" onClick={() => setSelected(row)}>{actionName(row.action)}</button></td><td>{row.entity}{row.entityId && <small>{row.entityId.slice(0, 8)}</small>}</td>
        <td><div className="max-w-[480px] truncate text-text-secondary">{row.detail || "—"}</div></td></tr>)}</tbody>
    </table>{rows.length === 0 && <p className="crm-table-note">{loading ? "Загрузка журнала…" : "Записи не найдены"}</p>}</div>
    {selected && <CrmDrawer title={actionName(selected.action)} onClose={() => setSelected(null)}>
      <div className="crm-drawer-stack">
        <CrmField label="Когда"><input readOnly value={timestamp(selected.createdAt)} /></CrmField>
        <CrmField label="Кто"><input readOnly value={selected.actorName || selected.actorId || "Система"} /></CrmField>
        <CrmField label="Объект"><input readOnly value={[selected.entity, selected.entityId].filter(Boolean).join(" · ")} /></CrmField>
        <pre className="whitespace-pre-wrap break-all rounded-xl bg-[#18232d] p-4 text-sm">{formatDetail(selected.detail)}</pre>
      </div>
    </CrmDrawer>}
  </>;
}
