"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Phone, Plus, UserPlus, Play, CalendarDays, TimerReset, Gamepad2, Users, Receipt, CirclePlay, CircleCheck, WifiOff, Cake, Clock, Store, Trophy, CircleAlert, type LucideIcon } from "lucide-react";
import api from "@/lib/api";
import { statsService } from "@/services/stats.service";
import { AddPlayerModal } from "@/components/crm/AddPlayerModal";
import { readApiUserError } from "@/lib/api-error-message";
import { useAuth } from "@/lib/auth-context";
import { useCrmVenue } from "@/lib/venue-context";
import { bookingStatusLabel } from "@/lib/crm-labels";
import { almatyToday } from "@/lib/almaty";
import { formatTenge } from "@/lib/money";

const panel = "rounded-2xl bg-[#18232d] p-4";
const row = "rounded-xl bg-[#141c26] px-4 py-3";

type TodayBooking = {
  id: string;
  startsAt: string;
  type: "BIRTHDAY" | "TEAMBUILDING";
  packageName: string;
  people: number;
  contactName: string;
  contactPhone: string;
  amountTenge: number;
  paidTenge: number;
  remainingTenge: number;
  due: { kind: "PREPAY" | "REST" | "PAID"; label: string; amount: number };
  status: string;
  soon: boolean;
};

type TodayRoom = {
  roomId: string;
  name: string;
  status: "FREE" | "BUSY" | "OFFLINE";
  remainingSeconds: number | null;
  paused: boolean;
  players: number;
  playerNicknames: string[];
};

type Today = {
  shift: { id: string; number: number; openedAt: string; operatorName: string } | null;
  bookings: TodayBooking[];
  tomorrowBookings: number;
  rooms: TodayRoom[];
  important: {
    birthdays: { userId: string; nickname: string; age: number }[];
    expiringMinutes: { userId: string; nickname: string; phone: string; minutes: number; expiresAt: string }[];
    offlineRooms: { roomId: string; name: string; minutes: number }[];
    roomEventsSyncFails: { roomId: string; name: string; detail: string; minutes: number }[];
    lowStock: { id: string; name: string; stockQty: number; lowStockAt: number }[];
    tournament: { daysLeft: number; leader: { nickname: string; points: number } | null };
  };
  monthlyTarget?: number | null;
  numbers: { scope: "DAY" | "MY_SHIFT"; sales: number; revenue: number };
};

type Stats = {
  sessionsByRoom: { name: string; count: number; roomId: string }[];
  totalSessions: number;
  totalPlayers: number;
  newPlayers: number;
};

function time(iso: string) {
  return new Date(iso).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" });
}

function mmss(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export default function DashboardPage() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";
  const { selectedVenueId, selectedVenue } = useCrmVenue();
  const [today, setToday] = useState<Today | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addPlayerOpen, setAddPlayerOpen] = useState(false);
  const [sellTo, setSellTo] = useState<string | null>(null);
  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const [tomorrowOpen, setTomorrowOpen] = useState(false);
  const [tomorrow, setTomorrow] = useState<any[] | null>(null);

  const [plan, setPlan] = useState<{ plan: number; fact: number; forecast: number; percent: number | null } | null>(null);
  const month = almatyToday().slice(0, 7);

  useEffect(() => {
    setPlan(null);
    if (!isAdmin || !selectedVenueId) return;
    const request = new AbortController();
    api.get("/finance/plan-progress", { params: { venueId: selectedVenueId, month }, signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setPlan(data); })
      .catch(() => {});
    return () => request.abort();
  }, [isAdmin, selectedVenueId, month]);

  const load = useCallback(async () => {
    if (!selectedVenueId) return;
    try {
      const [{ data }, s] = await Promise.all([
        api.get("/dashboard/today", { params: { venueId: selectedVenueId } }),
        statsService.getDashboard(selectedVenueId).catch(() => null),
      ]);
      setToday(data);
      if (s) setStats(s);
      setError(null);
    } catch (e) {
      setError(readApiUserError(e, "Не удалось загрузить главную"));
    }
  }, [selectedVenueId]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    return () => window.clearInterval(id);
  }, [load]);

  // Таймеры комнат тикают каждую секунду между обновлениями
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => setTick(0), [today]);

  async function guestsArrived(bookingId: string) {
    setBusyId(bookingId);
    try {
      await api.post(`/bookings/${bookingId}/status`, { status: "ARRIVED" });
      await load();
    } catch (e) {
      setError(readApiUserError(e, "Статус не обновлён"));
    } finally {
      setBusyId(null);
    }
  }

  async function toggleTomorrow() {
    const next = !tomorrowOpen;
    setTomorrowOpen(next);
    if (next && tomorrow == null && selectedVenueId) {
      const now = new Date();
      const almaty = new Date(now.getTime() + 5 * 3600000);
      const y = almaty.getUTCFullYear();
      const m = almaty.getUTCMonth();
      const d = almaty.getUTCDate();
      const from = new Date(Date.UTC(y, m, d + 1) - 5 * 3600000).toISOString();
      const to = new Date(Date.UTC(y, m, d + 2) - 5 * 3600000 - 1).toISOString();
      api
        .get("/bookings", { params: { venueId: selectedVenueId, from, to } })
        .then(({ data }) =>
          setTomorrow(
            (Array.isArray(data) ? data : []).filter((b: any) => b.status !== "CANCELLED" && b.status !== "NO_SHOW"),
          ),
        )
        .catch(() => setTomorrow([]));
    }
  }

  if (!selectedVenueId) {
    return <p className="text-text-secondary">Выберите игровую точку</p>;
  }
  if (!today) {
    return error ? (
      <div className={panel}>
        <p className="text-danger">{error}</p>
        <button type="button" onClick={() => void load()} className="mt-3 text-sm text-cyan hover:underline">
          Повторить
        </button>
      </div>
    ) : (
      <div className="space-y-4 animate-pulse">
        <div className="h-12 rounded-xl bg-bg-card" />
        <div className="h-16 rounded-xl bg-bg-card" />
        <div className="h-48 rounded-xl bg-bg-card" />
      </div>
    );
  }

  const monthLabel = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "long" })
    .formatToParts(new Date()).find((part) => part.type === "month")?.value;
  const { bookings, important, numbers } = today;
  const freeRooms = today.rooms.filter((r) => r.status === "FREE");
  const hasImportant =
    important.birthdays.length > 0 ||
    important.expiringMinutes.length > 0 ||
    important.offlineRooms.length > 0 ||
    important.roomEventsSyncFails.length > 0 ||
    important.lowStock.length > 0 ||
    important.tournament.leader != null;

  return (
    <div className="crm-dashboard text-text-primary">
      <header>
        <h1 className="text-[28px] font-medium leading-tight">Сегодня</h1>
        <p className="text-xs font-medium tracking-wide text-text-secondary">
          {new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", weekday: "long", day: "numeric", month: "long" }).format(new Date())}
          {selectedVenue?.name && ` · ${selectedVenue.name}`}
        </p>
      </header>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}

      <div className="crm-dashboard-actions">
        <QuickButton icon={Plus} label="Продажа" href="/cash" primary />
        <QuickButton icon={UserPlus} label="Новый игрок" onClick={() => setAddPlayerOpen(true)} />
        <QuickButton icon={Play} label="Запустить комнату" onClick={() => setRoomPickerOpen(true)} />
        <QuickButton icon={CalendarDays} label="Новая бронь" href="/bookings?new=1" />
        <QuickButton icon={TimerReset} label="Компенсация" href="/sessions-log?filter=interrupted" />
      </div>

      <div className="crm-dashboard-metrics">
        <Metric icon={Gamepad2} href="/sessions-log" label="Сеансов" value={stats?.totalSessions ?? "—"} />
        <Metric icon={Users} href="/sessions-log" label="Посетителей" value={stats?.totalPlayers ?? "—"} />
        <Metric icon={UserPlus} href="/players?filter=newToday" label="Новых игроков" value={stats ? `+${stats.newPlayers}` : "—"} />
        <Metric icon={Receipt} href={numbers.scope === "DAY" ? "/finance" : "/payments"} label={numbers.scope === "DAY" ? "Выручка дня" : "Мои продажи за смену"} value={formatTenge(numbers.revenue)} />
      </div>

      {isAdmin && plan && (
        <section className={panel}>
          <h2 className="crm-dashboard-section-title">План {monthLabel}</h2>
          <dl className="mt-6 flex flex-wrap gap-x-6 gap-y-3">
            {[
              ["План", formatTenge(plan.plan)],
              ["Факт на сегодня", formatTenge(plan.fact)],
              ["Прогноз по темпу", formatTenge(plan.forecast)],
              ["Выполнение", plan.percent == null ? "—" : `${plan.percent}%`],
            ].map(([label, value]) => (
              <div key={label}><dt className="text-xs tracking-wide text-text-secondary">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>
            ))}
          </dl>
          <progress aria-label="Выполнение плана" className="crm-dashboard-progress" max={100} value={Math.max(0, Math.min(100, plan.percent ?? 0))} />
        </section>
      )}

      {!isAdmin && today.monthlyTarget != null && (
        <section className={panel}>
          <h2 className="crm-dashboard-section-title">План {monthLabel}</h2>
          <dl className="mt-6 flex flex-wrap gap-6">
            <div><dt className="text-xs tracking-wide text-text-secondary">План точки</dt><dd className="mt-1 font-medium">{formatTenge(today.monthlyTarget)}</dd></div>
            <div><dt className="text-xs tracking-wide text-text-secondary">Мои продажи за смену</dt><dd className="mt-1 font-medium">{formatTenge(numbers.revenue)}</dd></div>
          </dl>
        </section>
      )}

      <div className="crm-dashboard-columns">
        <div className="min-w-0 space-y-5">
          <section className={panel}>
            <h2 className="crm-dashboard-section-title mb-5">Комнаты сейчас</h2>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {today.rooms.map((room) => {
                const left = room.remainingSeconds == null ? null : Math.max(0, room.remainingSeconds - (room.paused ? 0 : tick));
                const offline = room.status === "OFFLINE";
                const free = room.status === "FREE";
                const offlineMinutes = important.offlineRooms.find((entry) => entry.roomId === room.roomId)?.minutes;
                const Icon = offline ? WifiOff : free ? CircleCheck : CirclePlay;
                return (
                  <Link key={room.roomId} href="/live" className={`crm-dashboard-room ${offline ? "crm-dashboard-room-offline" : ""}`}>
                    <Icon size={18} className={offline ? "" : free ? "text-cyan" : "text-success"} />
                    <div className="min-w-0">
                      <p className="text-xs tracking-wide opacity-80">{room.name}</p>
                      <p className={`mt-1 font-medium ${free ? "text-cyan" : ""}`}>{offline ? "Нет связи" : free ? "Свободна" : room.paused ? "Пауза" : left == null ? "Идёт игра" : mmss(left)}</p>
                      <p className="mt-1 text-xs opacity-80">{offline ? `${offlineMinutes != null ? `${offlineMinutes} мин · ` : ""}Проверить моноблок` : free ? "Готова к запуску" : `Идёт игра · ${room.players} ${plural(room.players, "игрок", "игрока", "игроков")}`}</p>
                    </div>
                    <ChevronRight size={18} className="opacity-80" />
                  </Link>
                );
              })}
              {!today.rooms.length && <p className="text-sm text-text-secondary">Комнат пока нет</p>}
            </div>
          </section>

          <section className={panel}>
            <h2 className="crm-dashboard-section-title mb-5">Важное сегодня</h2>
            <ul className="space-y-1">
              {!!important.birthdays.length && <Notice icon={Cake} tone="text-indigo-400" title={`${important.birthdays.length} ${plural(important.birthdays.length, "день рождения", "дня рождения", "дней рождения")}`} detail={important.birthdays.map((b) => b.nickname).join(", ")} />}
              {!!important.expiringMinutes.length && <Notice icon={Clock} tone="text-amber-300" title="Сгорают минуты сегодня" detail={important.expiringMinutes.slice(0, 8).map((e) => `${e.nickname} ${e.minutes} мин до ${time(e.expiresAt)}`).join(", ")} />}
              {important.offlineRooms.map((room) => <Notice key={room.roomId} icon={CircleAlert} tone="text-danger" title={`${room.name} без связи ${room.minutes} мин`} detail="Проверить моноблок и Room Agent" />)}
              {important.roomEventsSyncFails.map((room) => <Notice key={room.roomId} icon={CircleAlert} tone="text-danger" title={`${room.name}: журнал игры не уходит в CRM`} detail={room.detail} />)}
              {important.lowStock.map((item) => <Notice key={item.id} icon={Store} tone="text-amber-300" title={`${item.name} на складе: ${item.stockQty} шт.`} detail={`Ниже порога ${item.lowStockAt} шт.`} />)}
              {important.tournament.leader && <Notice icon={Trophy} tone="text-cyan" href="/month-tournament" title={`Турнир месяца: ${important.tournament.daysLeft} ${plural(important.tournament.daysLeft, "день", "дня", "дней")} до конца`} detail={`Лидер — ${important.tournament.leader.nickname} · ${important.tournament.leader.points} очков`} />}
            </ul>
            {!hasImportant && <p className="text-sm text-text-secondary">На сегодня нет уведомлений</p>}
          </section>
        </div>

        <section className="min-w-0 self-start overflow-hidden rounded-2xl bg-[#18232d]">
          <div className="flex items-center justify-between gap-3 p-4">
            <h2 className="crm-dashboard-section-title">Брони на сегодня</h2>
            <Link href="/bookings" className="text-sm font-medium text-cyan">Все брони</Link>
          </div>
          {!bookings.length ? <p className="p-4 text-sm text-text-secondary">Сегодня броней нет</p> : (
            <>
              <div className="crm-dashboard-booking-head crm-dashboard-booking-grid" aria-hidden="true"><span>Время</span><span>Гость</span><span>Остаток</span><span>Статус</span></div>
              {bookings.map((booking) => {
                const arrived = booking.status === "ARRIVED";
                const unpaid = !booking.paidTenge && booking.due.kind === "PREPAY";
                const soon = booking.soon && !arrived;
                const status = arrived ? "Пришли" : soon ? "Скоро начнётся" : unpaid ? "Нет предоплаты" : booking.status === "CONFIRMED" ? "Ожидаем" : bookingStatusLabel(booking.status);
                return (
                  <details key={booking.id} className={`crm-dashboard-booking ${soon ? "crm-dashboard-booking-soon" : ""}`}>
                    <summary className="crm-dashboard-booking-grid">
                      <strong className="font-medium tabular-nums">{time(booking.startsAt)}</strong>
                      <span className="min-w-0 break-words">{booking.contactName} · {booking.contactPhone}<small>{booking.packageName} · {booking.people} {plural(booking.people, "гость", "гостя", "гостей")}</small></span>
                      <span className={unpaid ? "text-amber-300" : ""}>{formatTenge(booking.remainingTenge)}<small>{booking.paidTenge ? `предоплата ${formatTenge(booking.paidTenge)}` : "без предоплаты"}</small></span>
                      <span className={`font-medium ${arrived ? "text-success" : soon ? "text-cyan" : unpaid ? "text-amber-300" : "text-text-secondary"}`}><span className="mr-1.5 inline-block size-2 rounded-full bg-current" />{status}</span>
                      <ChevronRight size={17} className="text-text-secondary" />
                    </summary>
                    <div className="flex flex-wrap gap-2 px-4 pb-3 text-sm">
                      {!arrived && booking.status !== "COMPLETED" && <button type="button" disabled={busyId === booking.id} onClick={() => void guestsArrived(booking.id)} className="rounded-lg bg-cyan px-3 py-2 font-medium text-black disabled:opacity-50">Гости пришли</button>}
                      {booking.remainingTenge > 0 && <Link href={`/cash?booking=${booking.id}`} className="rounded-lg bg-bg-card px-3 py-2">{booking.due.kind === "PREPAY" ? "Принять предоплату" : "Принять доплату"}</Link>}
                      <a href={`tel:${booking.contactPhone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-2 rounded-lg bg-bg-card px-3 py-2"><Phone size={16} />Позвонить</a>
                    </div>
                  </details>
                );
              })}
            </>
          )}
          {today.tomorrowBookings > 0 && (
            <div className="border-t border-white/5">
              <button type="button" aria-expanded={tomorrowOpen} onClick={() => void toggleTomorrow()} className="flex w-full items-center justify-between px-4 py-4 text-sm font-medium">
                Завтра · {today.tomorrowBookings} {plural(today.tomorrowBookings, "бронь", "брони", "броней")}
                <ChevronDown size={17} className={tomorrowOpen ? "rotate-180 text-text-secondary" : "text-text-secondary"} />
              </button>
              {tomorrowOpen && <div className="space-y-2 px-4 pb-4 text-sm">{tomorrow == null ? "Загрузка…" : tomorrow.map((booking) => <p key={booking.id}>{time(booking.startsAt)} · {booking.packageName} · {booking.people} чел · {booking.contactName}</p>)}</div>}
            </div>
          )}
        </section>
      </div>

      <AddPlayerModal
        isOpen={addPlayerOpen}
        onClose={() => setAddPlayerOpen(false)}
        onAdded={(id) => {
          setAddPlayerOpen(false);
          setSellTo(id);
        }}
      />

      {sellTo ? (
        <Dialog title="Игрок добавлен" onClose={() => setSellTo(null)}>
          <p className="mt-2 text-sm text-text-secondary">Продать этому игроку?</p>
          <div className="mt-5 flex gap-2">
            <button type="button" className="min-h-12 flex-1 rounded-xl bg-bg-card" onClick={() => setSellTo(null)}>
              Нет
            </button>
            <button
              type="button"
              className="min-h-12 flex-1 rounded-xl bg-cyan font-semibold text-black"
              onClick={() => router.push(`/cash?player=${sellTo}`)}
            >
              Продать
            </button>
          </div>
        </Dialog>
      ) : null}

      {roomPickerOpen ? (
        <Dialog title="Какую комнату запустить?" onClose={() => setRoomPickerOpen(false)}>
          {freeRooms.length === 0 ? (
            <p className="mt-3 text-sm text-text-secondary">Свободных комнат нет</p>
          ) : (
            <div className="mt-3 grid gap-2">
              {freeRooms.map((r) => (
                <button
                  key={r.roomId}
                  type="button"
                  onClick={() => router.push(`/live?launch=${r.roomId}`)}
                  className="min-h-12 rounded-xl bg-bg-card px-4 text-left font-medium hover:bg-white/10"
                >
                  {r.name}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="mt-4 min-h-11 w-full rounded-xl bg-bg-card" onClick={() => setRoomPickerOpen(false)}>
            Закрыть
          </button>
        </Dialog>
      ) : null}
    </div>
  );
}

function QuickButton({ icon: Icon, label, href, onClick, primary }: { icon: LucideIcon; label: string; href?: string; onClick?: () => void; primary?: boolean }) {
  const content = <><span className={`crm-dashboard-action-icon ${primary ? "crm-dashboard-action-primary" : ""}`}><Icon size={30} /></span>{label}</>;
  return href
    ? <Link href={href} className="crm-dashboard-action">{content}</Link>
    : <button type="button" className="crm-dashboard-action" onClick={onClick}>{content}</button>;
}

function Metric({ icon: Icon, label, value, href }: { icon: LucideIcon; label: string; value: string | number; href: string }) {
  return (
    <Link href={href} className="crm-dashboard-metric">
      <Icon size={20} className="text-text-secondary" />
      <span><span className="block text-xs tracking-wide text-text-secondary">{label}</span><strong className="mt-1 block text-2xl font-medium tabular-nums">{value}</strong></span>
      <ChevronRight size={18} className="ml-auto text-text-secondary" />
    </Link>
  );
}

function Notice({ icon: Icon, tone, title, detail, href }: { icon: LucideIcon; tone: string; title: string; detail: string; href?: string }) {
  const className = `${row} flex min-h-[72px] items-center gap-4`;
  const content = <><Icon className={`shrink-0 ${tone}`} size={21} /><div><p>{title}</p>{detail && <p className="text-sm text-text-secondary">{detail}</p>}</div></>;
  if (href) return <li><Link href={href} className={`${className} hover:bg-bg-card`}>{content}<ChevronRight size={18} className="ml-auto shrink-0 text-text-secondary" /></Link></li>;
  return <li className={className}>{content}</li>;
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm rounded-2xl bg-[#141C26] p-5 shadow-xl">
        <h3 className="text-lg font-semibold">{title}</h3>
        {children}
      </div>
    </div>
  );
}
