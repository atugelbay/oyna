"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Pencil, Phone, Plus } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useCrmVenue } from "@/lib/venue-context";
import { bookingStatusLabel } from "@/lib/crm-labels";
import { almatyRange, almatyToday } from "@/lib/almaty";
import { readApiUserError } from "@/lib/api-error-message";
import { formatTenge } from "@/lib/money";
import { BookingDayPanel } from "@/components/crm/BookingDayPanel";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { HallHeader } from "@/components/crm/HallHeader";

const birthdayPackages = [
  { name: "START", minutes: 40, weekday: 50000, weekend: 50000 },
  { name: "STANDARD", minutes: 60, weekday: 80000, weekend: 80000 },
  { name: "LEVEL UP", minutes: 90, weekday: 80000, weekend: 100000 },
  { name: "BOSS MODE", minutes: 120, weekday: 120000, weekend: 120000 },
];
const teamPackages = [
  { name: "40 мин", minutes: 40, weekday: 6000, weekend: 7000 },
  { name: "60 мин", minutes: 60, weekday: 8000, weekend: 9000 },
  { name: "90 мин", minutes: 90, weekday: 11000, weekend: 12000 },
];

type Room = { roomId: string; name: string; maxPlayers: number };
type Source = { id: string; code: string; label: string };
type Booking = React.ComponentProps<typeof BookingDayPanel>["booking"] & {
  roomId: string | null;
  startsAt: string;
  endsAt: string | null;
  contactName: string;
  packageName: string;
  status: string;
  paidTenge: number;
  prepayTenge: number;
  contactPhone: string;
  type: "BIRTHDAY" | "TEAMBUILDING";
  sourceCode: string;
  comment?: string | null;
  createdAt: string;
  createdByName?: string;
  broughtByName?: string;
};

const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(date).toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty", ...options });

function shiftDay(day: string, amount: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function localTime(date: string | number) {
  return new Date(new Date(date).getTime() + 5 * 3600000).toISOString().slice(0, 16);
}

function bookingEnd(row: Booking) {
  return row.endsAt ?? new Date(Date.parse(row.startsAt) + row.packageMinutes * 60000).toISOString();
}

function statusColor(row: Booking, now: number) {
  const ahead = (Date.parse(row.startsAt) - now) / 60000;
  if (["ARRIVED", "COMPLETED", "CANCELLED", "NO_SHOW"].includes(row.status) || Date.parse(bookingEnd(row)) <= now) return "past";
  if (row.paidTenge < row.prepayTenge || row.status === "NEW") return "unpaid";
  return ahead >= 0 && ahead <= 60 ? "soon" : "waiting";
}

function bookingTitle(row: Booking) {
  return `${row.contactName} · ${row.type === "BIRTHDAY" ? "ДР " : "Тимбилдинг "}${row.packageName}`;
}

export default function BookingsPage() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const today = almatyToday();
  const [day, setDay] = useState(today);
  const [now, setNow] = useState(() => Date.now());
  const [rows, setRows] = useState<Booking[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ roomId: string; hour: number; row?: Booking } | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.get<Booking[]>("/bookings", { params: { venueId: selectedVenueId, ...almatyRange(day, day) } });
    setRows(data);
    setError("");
  }, [day, selectedVenueId]);

  useEffect(() => {
    let current = true;
    setRows([]);
    if (selectedVenueId) {
      api.get<Booking[]>("/bookings", { params: { venueId: selectedVenueId, ...almatyRange(day, day) } })
        .then(({ data }) => { if (current) { setRows(data); setError(""); } })
        .catch((e) => { if (current) setError(readApiUserError(e, "Брони не загрузились")); });
    }
    return () => { current = false; };
  }, [day, selectedVenueId]);

  useEffect(() => {
    let current = true;
    setRooms([]);
    setSelectedId(null);
    if (selectedVenueId) api.get<Room[]>("/live", { params: { venueId: selectedVenueId } })
      .then(({ data }) => { if (current) setRooms(data); })
      .catch((e) => { if (current) setError(readApiUserError(e, "Комнаты не загрузились")); });
    return () => { current = false; };
  }, [selectedVenueId]);

  useEffect(() => {
    api.get<Source[]>("/sources").then(({ data }) => setSources(data)).catch(() => {});
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("new") !== "1") return;
    setEditor({ roomId: "", hour: 16 });
    url.searchParams.delete("new");
    window.history.replaceState(null, "", url);
  }, []);

  const active = rows.find((row) => row.id === selectedId);
  const dayStart = Date.parse(`${day}T00:00:00+05:00`);
  const toHour = (date: string | number) => (new Date(date).getTime() - dayStart) / 3600000;
  const first = Math.min(10, ...rows.map((r) => Math.max(0, Math.floor(toHour(r.startsAt)))));
  const last = Math.max(23, ...rows.map((r) => Math.min(24, Math.ceil(toHour(bookingEnd(r))))));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const percent = (hour: number) => `${((hour - first) / hours.length) * 100}%`;
  const nowHour = toHour(now);
  const lanes = rows.some((r) => !rooms.some((room) => room.roomId === r.roomId))
    ? [...rooms, { roomId: "", name: "Без комнаты", maxPlayers: 0 }]
    : rooms;

  return (
    <>
      <HallHeader subtitle="Брони по комнатам" action={<button type="button" className="crm-room-action" disabled={!selectedVenueId} onClick={() => setEditor({ roomId: "", hour: 16 })}><Plus size={16} />Новая бронь</button>} />
      <div className="crm-hall-content">
        <div className="crm-cash-chips crm-booking-dates">
          {Array.from({ length: 6 }, (_, i) => shiftDay(today, i)).map((date, i) => (
            <button type="button" key={date} aria-pressed={day === date} onClick={() => setDay(date)}>
              {day === date && <Check size={14} />}{i === 0 ? "Сегодня" : i === 1 ? "Завтра" : formatDate(`${date}T12:00:00Z`, { weekday: "short", day: "numeric", month: "short" })}
            </button>
          ))}
          <label className="crm-booking-date-picker">Выбрать дату <input type="date" aria-label="Выбрать дату" value={day} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} /></label>
        </div>
        <div className="crm-booking-legend" aria-label="Статусы брони">
          <span className="crm-status" data-color="cyan">Скоро · ожидаем</span>
          <span className="crm-status" data-color="blue">Ожидаем</span>
          <span className="crm-status" data-color="amber">Нет предоплаты</span>
          <span className="crm-status">Прошла</span>
          <span>▢ Свободно — нажмите, чтобы забронировать</span>
        </div>
        {error && <p className="text-danger" role="alert">{error}</p>}
        <div className="crm-booking-scroll">
          <div className="crm-booking-timeline">
            <div className="crm-booking-lane crm-booking-hours">
              <div>Комната</div>
              <div className="crm-booking-track" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}>
                {hours.map((hour) => <span key={hour}>{String(hour).padStart(2, "0")}:00</span>)}
              </div>
            </div>
            {lanes.map((room) => {
              const bookings = rows.filter((row) => room.roomId ? row.roomId === room.roomId : !rooms.some((r) => r.roomId === row.roomId));
              return (
                <div className="crm-booking-lane" key={room.roomId}>
                  <div><p>{room.name}</p>{room.maxPlayers > 0 && <small>до {room.maxPlayers} игроков</small>}</div>
                  <div className="crm-booking-track" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}>
                    {hours.map((hour) => {
                      const available = room.roomId && hour >= Math.ceil(nowHour) && !bookings.some((row) => !["CANCELLED", "NO_SHOW"].includes(row.status) && toHour(row.startsAt) < hour + 1 && toHour(bookingEnd(row)) > hour);
                      return <div className="crm-booking-slot" key={hour}>{available && <button type="button" aria-label={`Новая бронь · ${room.name} · ${hour}:00`} onClick={() => setEditor({ roomId: room.roomId, hour })}><Plus size={16} /></button>}</div>;
                    })}
                    {bookings.filter((row) => !["CANCELLED", "NO_SHOW"].includes(row.status)).map((row) => (
                      <button type="button" key={row.id} className="crm-booking-block" data-status={statusColor(row, now)} title={bookingTitle(row)} onClick={() => setSelectedId(row.id)} style={{ left: percent(Math.max(first, toHour(row.startsAt))), right: `calc(100% - ${percent(Math.min(last, toHour(bookingEnd(row))))})` }}>
                        <small>{localTime(row.startsAt).slice(11)}–{localTime(bookingEnd(row)).slice(11)}</small>
                        <strong>{bookingTitle(row)}</strong>
                        <small>{row.people} чел. · {row.status === "COMPLETED" ? "Закрыта" : `остаток ${formatTenge(Math.max(0, row.amountTenge - row.paidTenge))}`}</small>
                      </button>
                    ))}
                    {day === today && nowHour >= first && nowHour < last && <span className="crm-booking-now" style={{ left: percent(nowHour) }}>{room === lanes[0] && <b>{localTime(now).slice(11)}</b>}</span>}
                  </div>
                </div>
              );
            })}
            {lanes.length === 0 && <p className="p-5 text-text-secondary">Комнат нет</p>}
          </div>
        </div>
        {rows.some((row) => ["CANCELLED", "NO_SHOW"].includes(row.status)) && <details><summary className="cursor-pointer text-text-secondary">Отменённые брони</summary>
          {rows.filter((row) => ["CANCELLED", "NO_SHOW"].includes(row.status)).map((row) => <button key={row.id} type="button" className="crm-cash-outline m-1" onClick={() => setSelectedId(row.id)}>{bookingTitle(row)}</button>)}
        </details>}
      </div>
      {active && !editor && <BookingDetail row={active} room={rooms.find((room) => room.roomId === active.roomId)?.name} source={sources.find((source) => source.code === active.sourceCode)?.label} now={now} isOwner={user?.role === "ADMIN"} onClose={() => setSelectedId(null)} onEdit={() => setEditor({ hour: 16, roomId: active.roomId ?? "", row: active })} onChanged={load} />}
      {editor && <BookingEditor venueId={selectedVenueId} day={day} rooms={rooms} sources={sources} initial={editor} creator={user?.name || user?.nickname} onClose={() => setEditor(null)} onSaved={async (nextDay) => {
        setEditor(null);
        if (nextDay !== day) { setSelectedId(null); setDay(nextDay); }
        else await load().catch((e) => setError(readApiUserError(e, "Брони не обновились")));
      }} />}
    </>
  );
}

function BookingDetail({ row, room, source, now, isOwner, onClose, onEdit, onChanged }: {
  row: Booking; room?: string; source?: string; now: number; isOwner: boolean;
  onClose: () => void; onEdit: () => void; onChanged: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const due = Math.max(0, row.amountTenge - row.paidTenge);
  const closed = ["CANCELLED", "NO_SHOW", "COMPLETED"].includes(row.status);
  const tone = statusColor(row, now);
  async function setStatus(status: string) {
    setBusy(true);
    setError("");
    try { await api.post(`/bookings/${row.id}/status`, { status }); await onChanged(); }
    catch (e) { setError(readApiUserError(e, "Статус не обновился")); }
    finally { setBusy(false); }
  }

  return (
    <CrmDrawer title="Бронь" onClose={onClose} actions={!closed && <button type="button" className="crm-cash-outline" onClick={onEdit}><Pencil size={16} />Изменить</button>} footer={!closed && <>
      {due > 0 && <Link className="crm-cash-outline" href={`/cash?booking=${row.id}`}>{row.paidTenge < row.prepayTenge ? "Принять предоплату" : "Принять доплату"}</Link>}
      <button type="button" className="crm-cash-cta" disabled={busy} onClick={() => void setStatus(row.status === "ARRIVED" ? "COMPLETED" : "ARRIVED")}>{row.status === "ARRIVED" ? "Завершить бронь" : "Гости пришли"}</button>
    </>}>
      <div className="crm-drawer-stack">
        <div className="crm-drawer-card flex min-h-28 flex-wrap items-center justify-between gap-3">
          <div><p>{bookingTitle(row)}</p><small>{formatDate(row.startsAt, { day: "numeric", month: "long" })} · {localTime(row.startsAt).slice(11)}–{localTime(bookingEnd(row)).slice(11)} · {room || "Без комнаты"}</small></div>
          <span className="crm-status" data-color={tone === "soon" ? "cyan" : tone === "unpaid" ? "amber" : "blue"}>{tone === "soon" ? `Через ${Math.ceil((Date.parse(row.startsAt) - now) / 60000)} мин` : bookingStatusLabel(row.status)}</span>
        </div>
        <section>
          <h3 className="crm-field-heading">Детали</h3>
          <Detail label="Гостей" value={row.people} />
          <Detail label="Телефон" value={<a className="inline-flex items-center gap-4" href={`tel:${row.contactPhone}`}>{row.contactPhone}<Phone size={17} className="text-cyan" /></a>} />
          <Detail label="Откуда узнали" value={source || row.sourceCode || "—"} />
          <Detail label="Кто привёл" value={row.broughtByName || "—"} />
          <Detail label="Пакет" value={`${row.packageName} · ${row.packageMinutes} мин игры`} />
        </section>
        <section>
          <h3 className="crm-field-heading">Оплата</h3>
          <Detail label={`${row.packageName} · ${row.people} гостей`} value={formatTenge(row.amountTenge)} />
          <Detail label="Предоплата по брони" value={formatTenge(row.prepayTenge)} />
          <Detail label="Оплачено через кассу" value={formatTenge(row.paidTenge)} />
          <Detail label="Остаток к оплате" value={<b>{formatTenge(due)}</b>} />
          <small className="px-4">Цена зафиксирована при создании брони</small>
        </section>
        {row.comment && <section><h3 className="crm-field-heading">Комментарий</h3><p className="px-4">{row.comment}</p></section>}
        <section><h3 className="crm-field-heading">История</h3><div className="px-4">Создана{row.createdByName && ` · ${row.createdByName}`}<small>{formatDate(row.createdAt, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</small></div></section>
        <details><summary className="crm-field-heading cursor-pointer">День праздника · участники и начисления</summary><BookingDayPanel booking={row} onChanged={() => { void onChanged().catch((e) => setError(readApiUserError(e, "Брони не обновились"))); }} /></details>
        {!closed && isOwner && <div className="flex flex-wrap gap-2">
          {row.status === "NEW" && <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => void setStatus("CONFIRMED")}>Подтвердить</button>}
          <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => { if (window.confirm("Отменить бронь?")) void setStatus("CANCELLED"); }}>Отменить бронь</button>
          <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => { if (window.confirm("Отметить неявку?")) void setStatus("NO_SHOW"); }}>Не пришли</button>
        </div>}
        {error && <p className="text-danger" role="alert">{error}</p>}
      </div>
    </CrmDrawer>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="crm-drawer-row"><span>{label}</span><span>{value}</span></div>;
}

function BookingEditor({ venueId, day, rooms, sources, initial, creator, onClose, onSaved }: {
  venueId: string | null; day: string; rooms: Room[]; sources: Source[]; initial: { roomId: string; hour: number; row?: Booking }; creator?: string; onClose: () => void; onSaved: (day: string) => Promise<void>;
}) {
  const editing = initial.row;
  const [type, setType] = useState<"BIRTHDAY" | "TEAMBUILDING">("BIRTHDAY");
  const [packageName, setPackageName] = useState("STANDARD");
  const [date, setDate] = useState(editing ? localTime(editing.startsAt).slice(0, 10) : day);
  const time = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
  const [start, setStart] = useState(editing ? localTime(editing.startsAt).slice(11) : time(initial.hour));
  const [end, setEnd] = useState(editing ? localTime(bookingEnd(editing)).slice(11) : time(Math.min(initial.hour + 3, 23)));
  const [room, setRoom] = useState(initial.roomId);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [people, setPeople] = useState(10);
  const [source, setSource] = useState("");
  const [prepay, setPrepay] = useState(10000);
  const [comment, setComment] = useState(editing?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const packages = type === "BIRTHDAY" ? birthdayPackages : teamPackages;
  const pack = packages.find((item) => item.name === packageName) ?? packages[1];
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const price = weekday === 0 || weekday === 6 ? pack.weekend : pack.weekday;
  const perPerson = type === "BIRTHDAY" ? price / 10 : price;
  const total = perPerson * people;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!venueId || busy) return;
    setError("");
    if (end === start) return setError("Время окончания должно отличаться от начала");
    setBusy(true);
    const startsAt = `${date}T${start}`;
    const nextDay = end <= start ? shiftDay(date, 1) : date;
    const endsAt = `${nextDay}T${end}`;
    try {
      const schedule = { startsAt, endsAt, roomId: room || undefined, comment: comment.trim() };
      if (editing) await api.patch(`/bookings/${editing.id}/schedule`, schedule);
      else await api.post("/bookings", {
        ...schedule, venueId, type, packageName: pack.name, packageMinutes: pack.minutes, packagePrice: price,
        ...(type === "TEAMBUILDING" ? { pricePerPerson: price } : {}),
        contactName: contactName.trim(), contactPhone: contactPhone.trim(), people, sourceCode: source || sources[0]?.code, prepayTenge: prepay,
      });
      await onSaved(date);
    } catch (e) { setError(readApiUserError(e, "Бронь не сохранена")); }
    finally { setBusy(false); }
  }

  return (
    <CrmDrawer title={editing ? "Изменить бронь" : "Новая бронь"} onClose={onClose} footer={<button form="crm-booking-editor" type="submit" className="crm-cash-cta" disabled={busy}>{busy ? "Сохраняем…" : editing ? "Сохранить" : "＋ Создать бронь"}</button>}>
      <form id="crm-booking-editor" className="crm-drawer-stack" onSubmit={submit}>
        {!editing && <>
          <section><h3 className="crm-field-heading">Что празднуем</h3><div className="crm-cash-chips">
            {(["BIRTHDAY", "TEAMBUILDING"] as const).map((kind) => <button key={kind} type="button" aria-pressed={kind === type} onClick={() => { setType(kind); setPackageName(kind === "BIRTHDAY" ? "STANDARD" : "60 мин"); }}>{kind === type && <Check size={14} />}{kind === "BIRTHDAY" ? "День рождения" : "Тимбилдинг"}</button>)}
          </div></section>
          <section><h3 className="crm-field-heading">Пакет</h3><div className="crm-cash-chips">
            {packages.map((item) => <button key={item.name} type="button" aria-pressed={item.name === pack.name} onClick={() => setPackageName(item.name)}>{item.name === pack.name && <Check size={14} />}{item.name}{type === "BIRTHDAY" && ` · ${item.minutes} мин`}</button>)}
          </div></section>
        </>}
        <section>
          <h3 className="crm-field-heading">Когда и где</h3>
          <div className="crm-form-columns">
            <label className="crm-form-field"><span>День</span><input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <div className="crm-form-columns">
              <label className="crm-form-field"><span>Начало</span><input type="time" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
              <label className="crm-form-field"><span>Окончание</span><input type="time" required value={end} onChange={(e) => setEnd(e.target.value)} /></label>
            </div>
          </div>
          <label className="crm-form-field"><span>Комната</span><select value={room} onChange={(e) => setRoom(e.target.value)}><option value="">Без комнаты</option>{rooms.map((r) => <option key={r.roomId} value={r.roomId}>{r.name}</option>)}</select></label>
        </section>
        {!editing && <>
          <section>
            <h3 className="crm-field-heading">Контакт</h3>
            <div className="crm-form-columns">
              <label className="crm-form-field"><span>Имя</span><input required value={contactName} onChange={(e) => setContactName(e.target.value)} /></label>
              <label className="crm-form-field"><span>Телефон</span><input required type="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} /></label>
              <label className="crm-form-field"><span>Сколько человек</span><input required type="number" min={6} max={type === "TEAMBUILDING" ? 20 : undefined} value={people || ""} onChange={(e) => setPeople(Number(e.target.value))} /></label>
              <label className="crm-form-field"><span>Откуда узнали</span><select required value={source || sources[0]?.code || ""} onChange={(e) => setSource(e.target.value)}><option value="">Выберите</option>{sources.map((s) => <option key={s.id} value={s.code}>{s.label}</option>)}</select></label>
            </div>
            {creator && <label className="crm-form-field"><span>Кто привёл</span><input readOnly value={creator} /></label>}
          </section>
          <section>
            <h3 className="crm-field-heading">Оплата</h3>
            <label className="crm-form-field"><span>Предоплата, ₸</span><input type="number" min={0} max={total} value={prepay} onChange={(e) => setPrepay(Number(e.target.value))} /><small>По умолчанию 10 000 ₸</small></label>
            <div className="crm-drawer-card">
              <Detail label={`${pack.name} · ${formatTenge(perPerson)} × ${people} гостей`} value={formatTenge(total)} />
              <Detail label="Предоплата" value={formatTenge(prepay)} />
              <Detail label="Остаток в день праздника" value={<b>{formatTenge(Math.max(0, total - prepay))}</b>} />
              <small className="mt-2 px-4">Цена фиксируется при создании брони</small>
            </div>
          </section>
        </>}
        <section><h3 className="crm-field-heading">Комментарий</h3><label className="crm-form-field"><span>Комментарий</span><input value={comment} onChange={(e) => setComment(e.target.value)} /></label></section>
        {error && <p className="text-danger" role="alert">{error}</p>}
      </form>
    </CrmDrawer>
  );
}
