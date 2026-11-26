"use client";

import { useEffect, useState } from "react";
import { Check, Plus } from "lucide-react";
import api from "@/lib/api";
import { almatyToday } from "@/lib/almaty";
import { readApiUserError } from "@/lib/api-error-message";
import { CrmDrawer } from "./CrmDrawer";
import { CrmChips, CrmField } from "./CrmSection";

export type TournamentStatus = "UPCOMING" | "ACTIVE" | "COMPLETED" | "CANCELLED";
export type Tournament = {
  id: string; venueId: string; name: string; description?: string | null; dateStart: string; dateEnd: string;
  maxTeams: number; status: TournamentStatus; stage: string; roomIds: string[];
  rooms: { id: string; name: string; key?: string }[]; _count?: { teams: number }; leader?: { name: string; score: number } | null;
};
export const tournamentStatus: Record<TournamentStatus, { label: string; color: string }> = {
  ACTIVE: { label: "Активный", color: "success" }, UPCOMING: { label: "Предстоящий", color: "cyan" },
  COMPLETED: { label: "Завершён", color: "muted" }, CANCELLED: { label: "Отменён", color: "danger" },
};
export const eventDay = (value: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(new Date(value));
export const eventDate = (value: string) => new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "Asia/Almaty" }).format(new Date(value));
const stages = [{ value: "group", label: "Групповой" }, { value: "final", label: "Финал" }];
type Room = { id: string; name: string; type: string; engineRoomId?: string };

export function TournamentEditor({ venueId, row, locked = false, onClose, onSaved }: { venueId: string; row?: Tournament; locked?: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const today = almatyToday();
  const [form, setForm] = useState({ name: row?.name ?? "", description: row?.description ?? "", from: row ? eventDay(row.dateStart) : today,
    to: row ? eventDay(row.dateEnd) : today, stage: row?.stage ?? "group", status: row?.status ?? "UPCOMING", maxTeams: row?.maxTeams ?? 16 });
  const [roomIds, setRoomIds] = useState(row?.roomIds ?? []);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    api.get<Room[]>(`/rooms/venue/${venueId}`, { signal: request.signal }).then(({ data }) => {
      setRooms(data.filter((room) => /mega[\s_-]*grid|arena|hide/i.test([room.name, room.type, room.engineRoomId].join(" "))));
    }).catch((err) => { if (!request.signal.aborted) setError(readApiUserError(err, "Комнаты не загрузились")); });
    return () => request.abort();
  }, [venueId]);

  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const body = { name: form.name.trim(), description: form.description.trim(),
        dateStart: `${form.from}T00:00:00+05:00`, dateEnd: `${form.to}T23:59:59+05:00`, maxTeams: form.maxTeams,
        status: form.status, ...(locked ? {} : { stage: form.stage, roomIds }) };
      const { data } = row ? await api.patch<Tournament>(`/tournaments/${row.id}`, body) : await api.post<Tournament>("/tournaments", { ...body, venueId });
      onSaved(data.id);
    } catch (err) { setError(readApiUserError(err, "Не удалось сохранить турнир")); }
    finally { setBusy(false); }
  }

  return <CrmDrawer title={row ? "Изменить турнир" : "Новый турнир"} onClose={onClose} footer={<><button className="crm-cash-outline" onClick={onClose} type="button">Отмена</button><button className="crm-cash-cta" form="tournament-editor" type="submit" disabled={busy || !form.name.trim()}>{!row && <Plus size={17} />}{row ? "Сохранить" : "Создать турнир"}</button></>}>
    <form id="tournament-editor" className="crm-drawer-stack" onSubmit={save}>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <section><h3 className="crm-field-heading">Турнир</h3>
        <CrmField label="Наименование"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></CrmField>
        <CrmField label="Правила / описание" hint="Покажется игрокам в приложении"><input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></CrmField>
        <div className="crm-form-columns">
          <CrmField label="Дата начала"><input required type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></CrmField>
          <CrmField label="Дата окончания"><input required type="date" min={form.from} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></CrmField>
        </div>
        <CrmField label="Макс. команд" hint="Капитаны регистрируют команды в приложении"><input required type="number" min={1} value={form.maxTeams} onChange={(e) => setForm({ ...form, maxTeams: Number(e.target.value) })} /></CrmField>
      </section>
      <section><h3 className="crm-field-heading">Этап</h3>{locked ? <p>{stages.find((stage) => stage.value === form.stage)?.label ?? form.stage}</p> : <CrmChips options={stages} value={form.stage} onChange={(stage) => setForm({ ...form, stage })} />}</section>
      <section><h3 className="crm-field-heading">Комнаты турнира</h3>
        <div className="crm-cash-chips">{rooms.map((room) => <button type="button" key={room.id} disabled={locked} aria-pressed={roomIds.includes(room.id)} onClick={() => setRoomIds((ids) => ids.includes(room.id) ? ids.filter((id) => id !== room.id) : [...ids, room.id])}>{roomIds.includes(room.id) && <Check size={14} />}{room.name}</button>)}</div>
        {rooms.length === 0 && <p className="text-text-secondary text-sm">У площадки нет турнирных комнат</p>}
      </section>
      <section><h3 className="crm-field-heading">Статус</h3><CrmChips options={Object.entries(tournamentStatus).filter(([value]) => row || value === "ACTIVE" || value === "UPCOMING").map(([value, data]) => ({ value: value as TournamentStatus, label: data.label }))} value={form.status} onChange={(status) => setForm({ ...form, status })} /></section>
      <p className="rounded-xl bg-[#243342] p-4 text-sm">В команде 4 игрока с аккаунтом. Одна попытка на команду. Игровые минуты и общий рейтинг сохраняются.</p>
    </form>
  </CrmDrawer>;
}
