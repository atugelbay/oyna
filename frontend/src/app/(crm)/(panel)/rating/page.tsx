"use client";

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
  const control = "min-h-11 min-w-0 rounded-xl bg-bg-secondary px-3 text-sm";
  const leaders = query ? [] : board?.items.slice(0, 3) ?? [];
  const rows = board?.items.slice(leaders.length) ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Рейтинг</h1>
      <div className="flex flex-wrap items-center gap-2">
        <label>
          <span className="sr-only">Период</span>
          <select className={control} value={period} onChange={(e) => { setPeriod(e.target.value as Period); setLimit(50); }}>
            {Object.entries(PERIODS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </label>
        {period === "day" && (
          <input aria-label="День" className={control} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        )}
        {period === "month" && (
          <input aria-label="Месяц" className={control} type="month" max={today.slice(0, 7)} value={month} onChange={(e) => setMonth(e.target.value || today.slice(0, 7))} />
        )}
        {period === "year" && (
          <select aria-label="Год" className={control} value={year} onChange={(e) => setYear(e.target.value)}>
            {Array.from({ length: Math.max(1, yearNow - 2025) }, (_, index) => yearNow - index).map((value) => <option key={value}>{value}</option>)}
          </select>
        )}
        <select aria-label="Комната" className={control} value={room} onChange={(e) => { setRoom(e.target.value); setLimit(50); }}>
          {Object.entries(ROOMS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
      </div>
      <form className="flex max-w-lg flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(search.trim()); setLimit(50); }}>
        <input className={`${control} flex-1`} aria-label="Никнейм или телефон" placeholder="Никнейм или телефон" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button type="submit" className="rounded-xl bg-cyan px-4 text-sm font-medium text-black">Найти</button>
        {query && <button type="button" className={control} onClick={() => { setQuery(""); setSearch(""); }}>Сбросить</button>}
      </form>
      {!selectedVenueId && <p className="text-text-secondary">Выберите игровую точку</p>}
      {selectedVenueId && !board && !error && <p role="status" className="text-text-secondary">Загружаем рейтинг…</p>}
      {error && (
        <div role="alert" className="space-y-2">
          <p className="text-danger">{error}</p>
          <button type="button" className={control} onClick={() => setRevision((value) => value + 1)}>Повторить</button>
        </div>
      )}
      {board && <p className="text-sm text-text-secondary">{board.label}</p>}
      {board && board.items.length === 0 && <p className="text-text-secondary">{query ? "Игроки не найдены" : "В этом периоде ещё нет очков"}</p>}
      {leaders.length > 0 && (
        <ol aria-label="Лидеры" className="grid gap-2 sm:grid-cols-3">
          {(leaders.length === 3 ? [leaders[1], leaders[0], leaders[2]] : leaders).map((row) => (
            <li key={row.userId} className="min-w-0 rounded-xl bg-bg-secondary p-4 text-center">
              <p className="text-sm text-text-secondary">{row.place} место</p>
              <p className="break-words text-lg font-semibold">{row.nick}</p>
              <p className="tabular-nums text-cyan">{row.points.toLocaleString("ru-RU")} очков</p>
            </li>
          ))}
        </ol>
      )}
      {rows.length > 0 && (
        <table className="w-full table-fixed rounded-xl bg-bg-secondary text-sm">
          <thead><tr className="text-left text-text-secondary"><th className="w-16 p-3">Место</th><th className="p-3">Игрок</th><th className="w-24 p-3 text-right">Очки</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.userId} className="border-t border-white/10">
                <td className="p-3 tabular-nums">{row.place}</td>
                <td className="break-words p-3">{row.nick}</td>
                <td className="p-3 text-right tabular-nums">{row.points.toLocaleString("ru-RU")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {board && board.matchingPlayers > board.items.length && limit < 200 && (
        <button type="button" className={control} onClick={() => setLimit((value) => value + 50)}>Показать ещё</button>
      )}
    </div>
  );
}
