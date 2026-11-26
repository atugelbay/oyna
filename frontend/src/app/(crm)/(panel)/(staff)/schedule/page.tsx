"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useCrmVenue } from "@/lib/venue-context";
import { readApiUserError } from "@/lib/api-error-message";
import { almatyToday } from "@/lib/almaty";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmField, CrmSectionActions } from "@/components/crm/CrmSection";

type Shift = { id: string; userId: string; startsAt: string; endsAt: string; arrivedAt: string | null; leftAt: string | null; lateMinutes: number };
type Employee = { id: string; name: string; role?: string };
const weekDays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const addDays = (day: string, days: number) => new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
const monday = (day: string) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
const localDay = (iso: string) => almatyToday(new Date(iso));
const hm = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" }) : "";
const dateLabel = (day: string) => day.slice(8, 10) + "." + day.slice(5, 7);

function attendance(row: Shift) {
  if (!row.arrivedAt) return Date.parse(row.endsAt) < Date.now() ? { text: "не пришёл", color: "text-danger" } : null;
  if (row.lateMinutes) return { text: `опоздание ${row.lateMinutes} мин`, color: "text-danger" };
  return { text: row.leftAt ? `${hm(row.arrivedAt)} – ${hm(row.leftAt)}` : `приход ${hm(row.arrivedAt)}`, color: "text-success" };
}

export default function SchedulePage() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const owner = user?.role === "ADMIN";
  const canViewTeam = owner || user?.role === "MANAGER";
  const today = almatyToday();
  const [start, setStart] = useState(() => monday(today));
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [editor, setEditor] = useState<{ row?: Shift; day: string; userId?: string } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const days = weekDays.map((_, index) => addDays(start, index));

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!selectedVenueId || !user) return;
    try {
      const { data } = canViewTeam ? await api.get("/team/week", { params: { venueId: selectedVenueId, weekStart: start }, signal }) : await api.get("/schedule/me", { signal });
      setEmployees(canViewTeam ? data.employees : [{ id: user.id, name: user.name, role: user.role }]);
      setShifts(canViewTeam ? data.shifts : data.filter((row: Shift & { venueId: string }) => row.venueId === selectedVenueId));
      setError("");
    } catch (e) { if (!signal?.aborted) setError(readApiUserError(e, "График не загрузился")); }
  }, [canViewTeam, selectedVenueId, start, user]);

  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  async function copyWeek() {
    try {
      const { data } = await api.post("/team/week/copy", { venueId: selectedVenueId, weekStart: start });
      setNotice(data.copied ? `Скопировано смен: ${data.copied}` : "Новых смен для переноса нет");
      await load();
    } catch (e) { setError(readApiUserError(e, "Не удалось скопировать неделю")); }
  }

  return <>
    {owner && <CrmSectionActions><button type="button" className="crm-cash-outline" disabled={!selectedVenueId} onClick={() => void copyWeek()}>Копировать прошлую неделю</button>
      <button type="button" className="crm-room-action" disabled={!selectedVenueId} onClick={() => setEditor({ day: start === monday(today) ? today : start })}><Plus size={16} />Добавить смену</button></CrmSectionActions>}
    <div className="crm-filter-row gap-4"><button type="button" className="crm-cash-outline px-2.5" aria-label="Прошлая неделя" onClick={() => setStart(addDays(start, -7))}><ChevronLeft size={18} /></button>
      <b>{dateLabel(start)} – {dateLabel(days[6])}</b><button type="button" className="crm-cash-outline px-2.5" aria-label="Следующая неделя" onClick={() => setStart(addDays(start, 7))}><ChevronRight size={18} /></button></div>
    {error && <p className="text-danger" role="alert">{error}</p>}{notice && <p className="text-success" role="status">{notice}</p>}
    <div className="crm-table-wrap"><table className="crm-data-table crm-shift-grid">
      <thead><tr><th>Сотрудник</th>{days.map((day, index) => <th key={day} data-today={day === today}>{weekDays[index]} {day.slice(8)}{day === today && " · сегодня"}</th>)}</tr></thead>
      <tbody>{employees.map((employee) => <tr key={employee.id} data-selected={editor?.row?.userId === employee.id}>
        <td>{employee.name}<small>{employee.role === "MANAGER" ? "Менеджер" : employee.role === "ADMIN" ? "Владелец" : "Оператор"}</small></td>
        {days.map((day) => {
          const rows = shifts.filter((row) => row.userId === employee.id && localDay(row.startsAt) === day);
          return <td key={day} data-today={day === today}>{rows.map((row) => {
            const mark = attendance(row);
            return <button key={row.id} type="button" className="crm-shift-cell" onClick={() => setEditor({ row, day, userId: employee.id })}>{hm(row.startsAt)}–{hm(row.endsAt)}{mark && <small className={mark.color}>{mark.text}</small>}</button>;
          })}{!rows.length && (owner ? <button type="button" className="text-text-secondary" aria-label={`Добавить смену · ${employee.name} · ${day}`} onClick={() => setEditor({ day, userId: employee.id })}>—</button> : "—")}</td>;
        })}
      </tr>)}</tbody>
    </table>{!employees.length && <p className="crm-table-note">Сотрудники не найдены</p>}</div>
    {editor && selectedVenueId && <ShiftEditor key={editor.row?.id || editor.day + editor.userId} initial={editor} employees={employees} shifts={shifts} venueId={selectedVenueId} today={today} owner={owner} currentUser={user?.id} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void load(); }} />}
  </>;
}

function ShiftEditor({ initial, employees, shifts, venueId, today, owner, currentUser, onClose, onSaved }: {
  initial: { row?: Shift; day: string; userId?: string }; employees: Employee[]; shifts: Shift[]; venueId: string;
  today: string; owner: boolean; currentUser?: string; onClose: () => void; onSaved: () => void;
}) {
  const row = initial.row;
  const [fix, setFix] = useState(false);
  const [employeeId, setEmployeeId] = useState(initial.userId ?? employees[0]?.id ?? "");
  const [date, setDate] = useState(initial.day);
  const [start, setStart] = useState(row ? hm(row.startsAt) : "12:00");
  const [end, setEnd] = useState(row ? hm(row.endsAt) : "20:00");
  const [arrived, setArrived] = useState(row ? hm(row.arrivedAt) : "");
  const [left, setLeft] = useState(row ? hm(row.leftAt) : "");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const employee = employees.find((item) => item.id === employeeId);
  const mark = row && attendance(row);
  const mayArrive = row && row.userId === currentUser && initial.day === today && !row.arrivedAt && !row.leftAt;

  async function action(fn: () => Promise<unknown>) {
    if (busy) return;
    setError("");
    setBusy(true);
    try { await fn(); onSaved(); }
    catch (e) { setError(readApiUserError(e, "Изменение не сохранилось")); }
    finally { setBusy(false); }
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (!owner) return;
    if (fix && row) {
      void action(() => api.patch(`/team/schedule/${row.id}/times`, {
        arrivedAt: arrived ? `${initial.day}T${arrived}` : null,
        leftAt: left ? `${arrived && left < arrived && localDay(row.endsAt) !== initial.day ? addDays(initial.day, 1) : initial.day}T${left}` : null,
        comment,
      }));
      return;
    }
    if (start === end) { setError("Укажите положительную длительность смены"); return; }
    const body = { venueId, userId: employeeId, startsAt: `${date}T${start}`, endsAt: `${end < start ? addDays(date, 1) : date}T${end}` };
    void action(() => row ? api.patch(`/team/schedule/${row.id}`, body) : api.post("/schedule", body));
  }

  const editorWeek = monday(date || initial.day);
  const count = shifts.filter((shift) => shift.userId === employeeId && localDay(shift.startsAt) >= editorWeek && localDay(shift.startsAt) < addDays(editorWeek, 7)).length;
  return <CrmDrawer title={fix ? "Поправить время" : row ? "Смена" : "Новая смена"} onClose={onClose} footer={owner ? <>
    {row && !fix && !row.arrivedAt && <button type="button" className="crm-cash-outline" data-danger="true" disabled={busy} onClick={() => { if (window.confirm("Удалить смену из графика?")) void action(() => api.delete(`/team/schedule/${row.id}`)); }}>Удалить смену</button>}
    <button type="submit" form="schedule-editor" disabled={busy || (fix && !comment.trim())} className="crm-cash-cta">{row ? "Сохранить" : "Добавить смену"}</button>
  </> : mayArrive ? <button type="button" className="crm-cash-cta" disabled={busy} onClick={() => void action(() => api.post(`/schedule/${row.id}/arrive`))}>Я на месте</button> : undefined}>
    <form id="schedule-editor" className="crm-drawer-stack" onSubmit={save}>
      {row && <div className="crm-drawer-card"><div className="flex flex-wrap justify-between gap-2"><div>{employee?.name || "Сотрудник"} · {dateLabel(initial.day)}<small>По графику {hm(row.startsAt)}–{hm(row.endsAt)}</small><small>{row.arrivedAt ? `Пришёл ${hm(row.arrivedAt)}` : "Приход не отмечен"} · {row.leftAt ? `ушёл ${hm(row.leftAt)}` : "уход не отмечен"}</small></div>{mark && <span className={mark.color}>{mark.text}</span>}</div>
        {owner && !fix && <button className="mt-3 text-sm text-cyan" type="button" onClick={() => setFix(true)}>Поправить приход и уход</button>}
      </div>}
      {fix ? <section><h3 className="crm-field-heading">Время</h3>
        <div className="crm-form-columns"><CrmField label="Пришёл"><input type="time" value={arrived} onChange={(e) => setArrived(e.target.value)} /></CrmField><CrmField label="Ушёл"><input type="time" value={left} onChange={(e) => setLeft(e.target.value)} /></CrmField></div>
        <CrmField label="Комментарий" hint="Обязательно. Правка попадёт в журнал"><input required value={comment} onChange={(e) => setComment(e.target.value)} /></CrmField>
      </section> : <section><h3 className="crm-field-heading">Смена</h3>
        <CrmField label="Сотрудник"><select required disabled={!owner || !!row?.arrivedAt} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}><option value="">Выберите</option>{employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></CrmField>
        <CrmField label="День"><input type="date" required disabled={!owner || !!row?.arrivedAt} value={date} onChange={(e) => setDate(e.target.value)} /></CrmField>
        <div className="crm-form-columns"><CrmField label="Начало"><input type="time" required readOnly={!owner} value={start} onChange={(e) => setStart(e.target.value)} /></CrmField><CrmField label="Конец"><input type="time" required readOnly={!owner} value={end} onChange={(e) => setEnd(e.target.value)} /></CrmField></div>
        {!row && <small className="px-4">Смен у сотрудника на этой неделе: {count + 1}</small>}
      </section>}
      {error && <p className="text-danger" role="alert">{error}</p>}
    </form>
  </CrmDrawer>;
}
