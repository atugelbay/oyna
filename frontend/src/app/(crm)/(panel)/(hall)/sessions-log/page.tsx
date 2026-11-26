"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CircleAlert, Gamepad2 } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useCrmVenue } from "@/lib/venue-context";
import { sessionOutcomeLabel } from "@/lib/crm-labels";
import { almatyRange, almatyToday } from "@/lib/almaty";
import { readApiUserError } from "@/lib/api-error-message";
import { useCrmDictionary } from "@/lib/crm-dictionaries";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { HallHeader } from "@/components/crm/HallHeader";

const defaultReasons = [
  { value: "GAME_FAILURE", label: "Сбой игры" },
  { value: "EQUIPMENT_FAILURE", label: "Сбой оборудования" },
  { value: "OTHER", label: "Другое" },
];

type JournalRow = {
  id: string;
  start: string | null;
  room: string;
  mode: string;
  outcome: string;
  playerMinutes: { userId: string; nickname: string; minutes: number }[];
  unplayedMinutes: number;
  paidMinutes: number;
  bonusMinutes: number;
  compensations: { id: string; note: string }[];
  compensatedAt: string | null;
  endReason: string | null;
};

function fmtTime(iso: string | null) {
  return iso ? new Date(iso).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" }) : "—";
}

function tone(outcome: string) {
  return outcome === "INTERRUPTED" ? "amber" : outcome === "COMPENSATED" ? "cyan" : outcome === "COMPLETED" ? "green" : undefined;
}

const daysAgo = (days: number) => almatyToday(new Date(Date.now() - days * 86400000));

export default function SessionsLogPage() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";
  const [rows, setRows] = useState<JournalRow[]>([]);
  const [total, setTotal] = useState(0);
  const [rooms, setRooms] = useState<{ roomId: string; name: string }[]>([]);
  const [period, setPeriod] = useState("today");
  const [from, setFrom] = useState(almatyToday);
  const [to, setTo] = useState(almatyToday);
  const [roomId, setRoomId] = useState("");
  const [page, setPage] = useState(1);
  const [onlyInterrupted, setOnlyInterrupted] = useState(false);
  const [requestedCompensation, setRequestedCompensation] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [comp, setComp] = useState<JournalRow | null>(null);
  const fromDate = isAdmin && period === "custom" ? from : daysAgo(isAdmin && period === "7d" ? 6 : isAdmin && period === "30d" ? 29 : 0);
  const toDate = isAdmin && period === "custom" ? to : almatyToday();

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("filter") === "interrupted") setOnlyInterrupted(true);
    if (url.searchParams.has("compensate")) {
      setRequestedCompensation(url.searchParams.get("compensate"));
      url.searchParams.delete("compensate");
      window.history.replaceState(null, "", url);
    }
  }, []);

  const load = useCallback(async () => {
    if (!selectedVenueId || !fromDate || !toDate || fromDate > toDate) return;
    try {
      const { data } = await api.get("/sessions-journal", {
        params: { venueId: selectedVenueId, roomId: roomId || undefined, ...almatyRange(fromDate, toDate), page },
      });
      setRows(data.data ?? []);
      setTotal(data.meta?.total ?? 0);
      setError("");
    } catch (e) {
      setRows([]);
      setTotal(0);
      setError(readApiUserError(e, "Журнал не загрузился"));
    }
  }, [selectedVenueId, roomId, fromDate, toDate, page]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!requestedCompensation) return;
    const row = rows.find((item) => item.id === requestedCompensation);
    if (row?.playerMinutes.length && (isAdmin || !row.compensatedAt)) {
      setComp(row);
      setRequestedCompensation(null);
    }
  }, [rows, requestedCompensation, isAdmin]);

  useEffect(() => {
    setRoomId("");
    setPage(1);
    if (!selectedVenueId) return;
    api.get("/live", { params: { venueId: selectedVenueId } })
      .then(({ data }) => setRooms(Array.isArray(data) ? data : []))
      .catch(() => setRooms([]));
  }, [selectedVenueId]);

  async function download() {
    try {
      const { data } = await api.get("/sessions-journal/export", {
        params: { venueId: selectedVenueId, roomId: roomId || undefined, ...almatyRange(fromDate, toDate) },
        responseType: "blob",
      });
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = "oyna-sessions.xls";
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(readApiUserError(e, "Не удалось скачать журнал")); }
  }

  const visible = onlyInterrupted ? rows.filter((r) => r.outcome === "INTERRUPTED") : rows;

  return (
    <>
      <HallHeader subtitle="Журнал сеансов" action={<button type="button" className="crm-cash-outline" disabled={!selectedVenueId} onClick={() => void download()}>Скачать Excel</button>} />
      <div className="crm-hall-content">
        <div className="crm-filter-row">
          <div className="crm-cash-chips">
            {(isAdmin ? [["today", "Сегодня"], ["7d", "7 дней"], ["30d", "30 дней"], ["custom", "Указать период"]] : [["today", "Сегодня"]]).map(([id, label]) => <button type="button" key={id} aria-pressed={period === id} onClick={() => { setPeriod(id); setPage(1); }}>{period === id && <Check size={14} />}{label}</button>)}
          </div>
          {period === "custom" && isAdmin && <>
            <input type="date" aria-label="Начало периода" value={from} max={to} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
            <input type="date" aria-label="Конец периода" value={to} min={from} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </>}
          <select aria-label="Фильтр комнат" className="sm:ml-12" value={roomId} onChange={(e) => { setRoomId(e.target.value); setPage(1); }}><option value="">Комнаты: Все</option>{rooms.map((r) => <option key={r.roomId} value={r.roomId}>{r.name}</option>)}</select>
          {onlyInterrupted && <button type="button" className="crm-cash-outline" onClick={() => setOnlyInterrupted(false)}>Сбросить фильтр</button>}
        </div>
        <div className="crm-stat-row">
          <div className="crm-stat-card"><Gamepad2 size={21} /><div><small>Общее количество сеансов</small><b>{total}</b></div></div>
          <button type="button" className="crm-stat-card" aria-pressed={onlyInterrupted} onClick={() => setOnlyInterrupted(!onlyInterrupted)}><CircleAlert size={21} /><div><small>Прерванные сеансы{total > rows.length ? " на странице" : ""}</small><b>{rows.filter((r) => r.outcome === "INTERRUPTED" || r.outcome === "COMPENSATED").length}</b></div></button>
        </div>
        {error && <p className="text-danger" role="alert">{error}</p>}
        {ok && <p className="text-success" role="status">{ok}</p>}
        <div className="crm-table-wrap">
          <table className="crm-data-table crm-journal-table">
            <thead><tr><th>Время</th><th>Комната</th><th>Игроки</th><th>Списано</th><th>Компенсация</th><th>Статус</th><th aria-label="Действия" /></tr></thead>
            <tbody>
              {visible.map((row) => {
                const repeated = row.compensations.length > 0 || Boolean(row.compensatedAt);
                const hasPlayers = row.playerMinutes.length > 0;
                return <tr key={row.id} data-selected={comp?.id === row.id || undefined}>
                  <td><b>{fmtTime(row.start)}</b></td>
                  <td>{row.room}<small>{row.mode}</small></td>
                  <td>{hasPlayers ? row.playerMinutes.map((p) => `${p.nickname} ${p.minutes}`).join(" · ") : <><span>Гость</span><small>Без бонусов и рейтинга</small></>}</td>
                  <td>{row.paidMinutes + row.bonusMinutes > 0 ? <>{row.paidMinutes + row.bonusMinutes} мин<small>оплаченных {row.paidMinutes} · бонусных {row.bonusMinutes}</small></> : "—"}</td>
                  <td>{row.compensations.length ? row.compensations.map((c) => <small key={c.id}>{c.note}</small>) : "—"}{repeated && !isAdmin && <small>Повторно — только владелец</small>}</td>
                  <td><span className="crm-status" data-color={tone(row.outcome)}>{sessionOutcomeLabel(row.outcome)}</span>{row.endReason && <small>{row.endReason}</small>}</td>
                  <td>{hasPlayers && !["PENDING", "ACTIVE", "CANCELLED"].includes(row.outcome) && <button type="button" className="crm-cash-outline" disabled={repeated && !isAdmin} onClick={() => setComp(row)}>{repeated && isAdmin ? "Компенсировать ещё" : "Компенсировать"}</button>}</td>
                </tr>;
              })}
              {visible.length === 0 && <tr><td colSpan={7} className="text-text-secondary">{onlyInterrupted ? "Прерванных сеансов нет" : "Сеансов нет"}</td></tr>}
            </tbody>
          </table>
        </div>
        {total > 200 && <div className="crm-filter-row justify-end">
          <button type="button" className="crm-cash-outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Назад</button>
          <span>Страница {page}</span>
          <button type="button" className="crm-cash-outline" disabled={page * 200 >= total} onClick={() => setPage(page + 1)}>Далее</button>
        </div>}
      </div>
      {comp && <CompensateDrawer key={comp.id} row={comp} onClose={() => setComp(null)} onDone={(note) => { setComp(null); setOk(note); void load(); }} />}
    </>
  );
}

function CompensateDrawer({ row, onClose, onDone }: { row: JournalRow; onClose: () => void; onDone: (note: string) => void }) {
  const [selected, setSelected] = useState(row.playerMinutes.map((p) => p.userId));
  const [minutes, setMinutes] = useState(String(Math.min(120, row.unplayedMinutes || 10)));
  const entries = useCrmDictionary("compensation");
  const reasons = entries?.map(({ id, label }) => ({ value: id, label })) ?? defaultReasons;
  const [chosenReason, setReason] = useState("");
  const reason = reasons.some((entry) => entry.value === chosenReason) ? chosenReason : reasons[0]?.value ?? "";
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const n = Number(minutes);
    if (!selected.length) return setError("Отметьте хотя бы одного игрока");
    if (!Number.isInteger(n) || n < 10 || n > 120 || n % 10 !== 0) return setError("Укажите от 10 до 120 минут, кратно 10");
    if (reason === "OTHER" && !comment.trim()) return setError("Для «Другое» напишите комментарий");
    setBusy(true);
    try {
      const { data } = await api.post(`/sessions/${row.id}/compensate`, { userIds: selected, minutes: n, reason, comment: comment.trim() || undefined });
      onDone(data.note);
    } catch (e) { setError(readApiUserError(e, "Компенсация не начислена")); }
    finally { setBusy(false); }
  }

  return (
    <CrmDrawer title="Компенсация" onClose={onClose} footer={<button type="submit" form="crm-compensation" className="crm-cash-cta" disabled={busy || !selected.length || !reason}>{busy ? "Начисляем…" : `Компенсировать ${Number(minutes || 0) * selected.length} мин`}</button>}>
      <form id="crm-compensation" className="crm-drawer-stack" onSubmit={submit}>
        <section>
          <h3 className="crm-field-heading">Сеанс</h3>
          <div className="crm-drawer-card flex flex-wrap items-center justify-between gap-2"><div>{row.room} · {fmtTime(row.start)}<small>{row.mode}</small><small>{row.playerMinutes.map((p) => `${p.nickname} ${p.minutes}`).join(" · ")}</small></div><span className="crm-status" data-color={tone(row.outcome)}>{sessionOutcomeLabel(row.outcome)}</span></div>
        </section>
        <section>
          <h3 className="crm-field-heading">Кому начислить</h3>
          {row.playerMinutes.map((p) => <label className="crm-payment-checkbox px-4" key={p.userId}><input type="checkbox" checked={selected.includes(p.userId)} onChange={() => setSelected((prev) => prev.includes(p.userId) ? prev.filter((id) => id !== p.userId) : [...prev, p.userId])} /><span>{p.nickname}<small>Списано {p.minutes} мин</small></span></label>)}
          <label className="crm-form-field mx-4"><span>Минут каждому</span><input type="number" min={10} max={120} step={10} required value={minutes} onChange={(e) => setMinutes(e.target.value)} /><small>Бонусные минуты начисляются кратно 10</small></label>
        </section>
        <section>
          <h3 className="crm-field-heading">Причина</h3>
          <div className="crm-cash-chips mx-4">{reasons.map((r) => <button key={r.value} type="button" aria-pressed={reason === r.value} onClick={() => setReason(r.value)}>{reason === r.value && <Check size={14} />}{r.label}</button>)}</div>
          <label className="crm-form-field mx-4"><span>Комментарий</span><input value={comment} required={reason === "OTHER"} onChange={(e) => setComment(e.target.value)} /></label>
        </section>
        {error && <p className="text-danger" role="alert">{error}</p>}
      </form>
    </CrmDrawer>
  );
}
