"use client";

import { useState, type FormEvent, useEffect } from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { CrmDrawer } from "./CrmDrawer";
import { CrmDetailRow, CrmField } from "./CrmSection";
import { readApiUserError } from "@/lib/api-error-message";
import { roomsService } from "@/services/rooms.service";
import { uniqueSessionsFromModes } from "@/lib/room-sessions";

type EditRoomPayload = {
  id: string; name: string; type?: string; maxPlayers?: number; defaultLevelDuration?: number; engineRoomId?: string | null;
  useDevCommands?: boolean; lastHeartbeatAt?: string; hasStationApiKey?: boolean;
  modes: Array<{ id: string; name: string; config?: unknown | null }>;
};

interface AddRoomModalProps {
  isOpen: boolean; onClose: () => void; venueId: string; defaultType?: string; onAdded?: () => void;
  editRoom?: EditRoomPayload | null;
}

export function AddRoomModal({ isOpen, onClose, venueId, defaultType = "grid", onAdded, editRoom }: AddRoomModalProps) {
  const [name, setName] = useState("");
  const [type, setType] = useState(defaultType);
  const [maxPlayers, setMaxPlayers] = useState(5);
  const [useDevCommands, setUseDevCommands] = useState(false);
  const [duration, setDuration] = useState(600);
  const [sessionName, setSessionName] = useState("");
  const [sessionMinutes, setSessionMinutes] = useState("10");
  const [sessions, setSessions] = useState<{ name: string; minutes: number }[]>([]);
  const [dirtySessions, setDirtySessions] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [qrUrl, setQrUrl] = useState("");
  const [qrBusy, setQrBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(editRoom?.name ?? "");
    setType(editRoom?.type ?? defaultType);
    setMaxPlayers(editRoom?.maxPlayers ?? 5);
    setDuration(editRoom?.defaultLevelDuration ?? 600);
    setUseDevCommands(editRoom?.useDevCommands ?? false);
    setSessions(uniqueSessionsFromModes(editRoom?.modes));
    setDirtySessions(false); setSessionName(""); setSessionMinutes("10"); setError(""); setCopied(false); setQrUrl("");
  }, [isOpen, editRoom, defaultType]);

  function addSession() {
    const value = sessionName.trim();
    const minutes = Number(sessionMinutes);
    if (!value || !Number.isInteger(minutes) || minutes < 1 || sessions.some((row) => row.name === value)) {
      setError("Укажите уникальное название и длительность сеанса от одной минуты");
      return;
    }
    setSessions([...sessions, { name: value, minutes }]);
    setDirtySessions(true); setSessionName(""); setError("");
  }

  async function refreshQr() {
    if (!editRoom) return;
    setQrBusy(true); setError("");
    try { setQrUrl(await roomsService.refreshLobbyQr(editRoom.id)); }
    catch (err) { setError(readApiUserError(err, "Не удалось обновить QR")); }
    finally { setQrBusy(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setError(""); setSubmitting(true);
    try {
      const setupSessions = dirtySessions || !editRoom ? sessions : undefined;
      const data = { name: name.trim(), type: type.trim(), maxPlayers, useDevCommands, defaultLevelDuration: duration, setupSessions };
      if (editRoom) await roomsService.update(editRoom.id, data);
      else await roomsService.create({ ...data, venueId });
      onAdded?.(); onClose();
    } catch (err) { setError(readApiUserError(err, "Не удалось сохранить комнату")); }
    finally { setSubmitting(false); }
  }

  return <CrmDrawer open={isOpen} title={editRoom ? "Настройки комнаты" : "Новая комната"} onClose={onClose} footer={<button type="submit" form="room-editor" className="crm-cash-cta" disabled={submitting || !name.trim() || !type.trim()}>Сохранить</button>}>
    <form id="room-editor" className="crm-drawer-stack" onSubmit={save}>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <section><h3 className="crm-field-heading">Комната</h3>
        <CrmField label="Название"><input required value={name} onChange={(e) => setName(e.target.value)} /></CrmField>
        <div className="crm-form-columns">
          <CrmField label="Тип"><input required value={type} onChange={(e) => setType(e.target.value)} /></CrmField>
          <CrmField label="Макс. игроков"><input required type="number" min={1} value={maxPlayers} onChange={(e) => setMaxPlayers(Number(e.target.value))} /></CrmField>
        </div>
        <CrmField label="Длительность уровня, сек"><input required type="number" min={10} value={duration} onChange={(e) => setDuration(Number(e.target.value))} /></CrmField>
      </section>
      <section><h3 className="crm-field-heading">Сеансы</h3>
        {sessions.map((row) => <CrmDetailRow key={row.name} value={<><span>{row.minutes} мин</span><button type="button" className="crm-table-icon ml-3" aria-label={`Удалить ${row.name}`} onClick={() => { setSessions(sessions.filter((item) => item.name !== row.name)); setDirtySessions(true); }}><Trash2 size={16} /></button></>}>{row.name}</CrmDetailRow>)}
        <div className="crm-form-columns">
          <CrmField label="Название сеанса"><input maxLength={100} value={sessionName} onChange={(e) => setSessionName(e.target.value)} /></CrmField>
          <CrmField label="Длительность, мин"><input type="number" min={1} value={sessionMinutes} onChange={(e) => setSessionMinutes(e.target.value)} /></CrmField>
        </div>
        <div><button type="button" className="crm-cash-outline" onClick={addSession}><Plus size={16} />Добавить сеанс</button></div>
      </section>
      <section><h3 className="crm-field-heading">Room Agent</h3>
        {editRoom && <>
          <CrmDetailRow value={editRoom.hasStationApiKey ? "Ключ задан" : "Нет ключа"}>Ключ агента</CrmDetailRow>
          <CrmDetailRow value={<button type="button" className="crm-cash-outline" disabled={qrBusy} onClick={() => void refreshQr()}>{qrBusy ? "Обновляем…" : "Обновить QR"}</button>}>QR для входа в лобби{qrUrl && <small aria-live="polite">Ссылка передана агенту</small>}</CrmDetailRow>
          <CrmDetailRow value={editRoom.engineRoomId || "—"}>ID моноблока</CrmDetailRow>
          <CrmDetailRow value={<button type="button" className="crm-cash-outline" onClick={async () => { try { await navigator.clipboard.writeText(editRoom.id); setCopied(true); } catch { setError("Не удалось скопировать ID"); } }}><Copy size={15} />{copied ? "Скопировано" : "Копировать"}</button>}>ID комнаты<small>{editRoom.id}</small></CrmDetailRow>
        </>}
        <CrmDetailRow value={<button type="button" className="crm-toggle" role="switch" aria-label="Команды разработчика" aria-checked={useDevCommands} onClick={() => setUseDevCommands(!useDevCommands)} />}>Команды разработчика<small>Для виртуальных комнат и стендов</small></CrmDetailRow>
      </section>
    </form>
  </CrmDrawer>;
}
