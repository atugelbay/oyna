"use client";

import { Search, X } from "lucide-react";
import { CrmChips, CrmMonth } from "@/components/crm/CrmSection";
import { useEffect, useState } from "react";
import api from "@/lib/api";
import { almatyToday } from "@/lib/almaty";
import { readApiUserError } from "@/lib/api-error-message";
import { useCrmVenue } from "@/lib/venue-context";

const PERIODS = { day: "День", month: "Месяц", year: "Год" } as const;
const ROOMS = {
  all: "Все комнаты",
  megagrid: "Mega Grid",
  arena: "Arena",
  hide: "Hide & Seek",
  lasers: "Laser Matrix",
};
type Period = keyof typeof PERIODS;
type Board = {
  label: string;
  matchingPlayers: number;
  items: { userId: string; place: number; nick: string; points: number }[];
};

export default function RatingPage() {
  const { selectedVenueId } = useCrmVenue();
  const today = almatyToday();
  const [period, setPeriod] = useState<Period>("month");
  const [date, setDate] = useState("");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const [room, setRoom] = useState("megagrid");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    setBoard(null);
    setError("");
    if (!selectedVenueId) return;

    const request = new AbortController();
    api.get<Board>("/rating", {
      params: {
        period,
        room,
        limit,
        venueId: selectedVenueId,
        q: query || undefined,
        ...(period === "day" && date ? { date } : {}),
        ...(period === "month" ? { month } : {}),
        ...(period === "year" ? { year } : {}),
      },
      signal: request.signal,
    }).then(({ data }) => {
      if (!request.signal.aborted) setBoard(data);
    }).catch((err: unknown) => {
      if (!request.signal.aborted) setError(readApiUserError(err, "Рейтинг не загрузился"));
    });

    return () => request.abort();
  }, [date, limit, month, period, query, revision, room, selectedVenueId, year]);

  const yearNow = Number(today.slice(0, 4));
  const control = "crm-report-month";
  const leaders = query ? [] : board?.items.slice(0, 3) ?? [];
  const rows = board?.items.slice(leaders.length) ?? [];

  return (
    <div className="space-y-6">
      <header className="crm-rating-heading">
        <h1>Рейтинг</h1>
        <form className="crm-rating-search" onSubmit={(e) => { e.preventDefault(); setQuery(search.trim()); setLimit(50); }}>
          <input aria-label="Никнейм или номер телефона игрока" placeholder="Никнейм или номер телефона игрока" value={search} onChange={(e) => setSearch(e.target.value)} />
          {query && <button type="button" className="crm-table-icon" aria-label="Сбросить поиск" onClick={() => { setQuery(""); setSearch(""); }}><X size={18} /></button>}
          <button type="submit" className="crm-table-icon" aria-label="Найти"><Search size={20} /></button>
        </form>
      </header>
      <div className="crm-rating-filters">
        <div className="flex flex-wrap gap-2">
          <CrmChips label="Период" options={Object.entries(PERIODS).map(([value, label]) => ({ value: value as Period, label }))} value={period} onChange={(value) => { setPeriod(value); setLimit(50); }} />
          {period === "day" && <input aria-label="День" className={control} type="date" max={today} value={date || today} onChange={(e) => setDate(e.target.value)} />}
          {period === "month" && <CrmMonth label="Месяц" max={today.slice(0, 7)} value={month} onChange={(value) => setMonth(value || today.slice(0, 7))} />}
          {period === "year" && <select aria-label="Год" className={control} value={year} onChange={(e) => setYear(e.target.value)}>
            {Array.from({ length: Math.max(1, yearNow - 2025) }, (_, index) => yearNow - index).map((value) => <option key={value}>{value}</option>)}
          </select>}
        </div>
        <CrmChips label="Комната" options={Object.entries(ROOMS).map(([value, label]) => ({ value, label }))} value={room} onChange={(value) => { setRoom(value); setLimit(50); }} />
      </div>
      {!selectedVenueId && <p className="text-text-secondary">Выберите игровую точку</p>}
      {selectedVenueId && !board && !error && <p role="status" className="text-text-secondary">Загружаем рейтинг…</p>}
      {error && (
        <div role="alert" className="space-y-2">
          <p className="text-danger">{error}</p>
          <button type="button" className={control} onClick={() => setRevision((value) => value + 1)}>Повторить</button>
        </div>
      )}
      {query && board && <p className="text-sm text-text-secondary">Найдено · {board.matchingPlayers}</p>}
      {board && board.items.length === 0 && <p className="text-text-secondary">{query ? "Игроки не найдены" : "В этом периоде ещё нет очков"}</p>}
      {leaders.length > 0 && <ol aria-label="Лидеры" className="crm-podium">
        {(leaders.length === 3 ? [leaders[1], leaders[0], leaders[2]] : leaders).map((row) => <li key={row.userId} data-place={row.place}>
          <span className="crm-podium-avatar" aria-hidden>{row.nick[0]?.toUpperCase()}</span>
          <p>{row.nick}</p><b>{row.points.toLocaleString("ru-RU")}</b>
          <span className="crm-podium-place" aria-label={`${row.place} место`}>{row.place}</span>
        </li>)}
      </ol>}
      {rows.length > 0 && <div className="crm-table-wrap crm-rating-rows"><table className="crm-data-table">
        <thead><tr><th colSpan={2}>Никнеймы</th><th className="crm-table-number">Результат</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.userId}><td className="crm-rating-rank">{row.place}</td>
          <td><span className="crm-rating-nick"><span aria-hidden>{row.nick[0]?.toUpperCase()}</span>{row.nick}</span></td>
          <td className="crm-table-number">{row.points.toLocaleString("ru-RU")}</td></tr>)}</tbody>
      </table></div>}
      {board && board.matchingPlayers > board.items.length && limit < 200 && (
        <button type="button" className={control} onClick={() => setLimit((value) => value + 50)}>Показать ещё</button>
      )}
    </div>
  );
}
