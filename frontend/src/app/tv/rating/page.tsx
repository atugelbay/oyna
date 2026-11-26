"use client";

import { useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000/api";
const localTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Almaty",
  hour: "2-digit",
  minute: "2-digit",
});

type Board = {
  label: string;
  updatedAt: string;
  items: { place: number; nick: string; points: number }[];
};
type TvData = { day: Board; month: Board; year: Board; seconds: number; ticker: string | null };
type Connection = "loading" | "online" | "offline" | "revoked" | "missing";

export default function TvRatingPage() {
  const [data, setData] = useState<TvData | null>(null);
  const [connection, setConnection] = useState<Connection>("loading");
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.get("point") || !params.get("key")) {
      setConnection("missing");
      return;
    }
    const controller = new AbortController();
    let poll: number | undefined;

    async function load() {
      try {
        const res = await fetch(`${API}/tv/rating?${params}`, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (res.status === 401 || res.status === 403) {
          setData(null);
          setConnection("revoked");
          return;
        }
        if (!res.ok) throw new Error("TV request failed");
        const json: TvData = await res.json();
        if (controller.signal.aborted) return;
        setData(json);
        setConnection("online");
      } catch {
        if (!controller.signal.aborted) setConnection("offline");
      }
      if (!controller.signal.aborted) poll = window.setTimeout(load, 30_000);
    }

    void load();
    return () => {
      controller.abort();
      window.clearTimeout(poll);
    };
  }, []);

  const seconds = data?.seconds || 15;
  const hasData = data !== null;
  useEffect(() => {
    if (!hasData) return;
    const spin = window.setInterval(() => setSlide((n) => (n + 1) % 3), seconds * 1000);
    return () => window.clearInterval(spin);
  }, [hasData, seconds]);

  const current = data ? [data.day, data.month, data.year][slide] : null;

  return (
    <main className="flex min-h-screen cursor-none flex-col gap-6 bg-black p-6 text-white md:p-10">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-3xl font-bold md:text-5xl">{current?.label || "Рейтинг OYNA"}</h1>
        {connection === "offline" && current && <p role="status" className="text-amber-300">Нет связи · последние данные</p>}
      </header>
      {!current && (
        <p role="status" className="text-xl text-white/70 md:text-3xl">
          {connection === "missing" && "Откройте ссылку из настроек ТВ-экрана в CRM."}
          {connection === "revoked" && "Ссылка отозвана или недействительна. Откройте новую ссылку из CRM."}
          {connection === "loading" && "Загружаем рейтинг…"}
          {connection === "offline" && "Нет связи. Повторяем подключение…"}
        </p>
      )}
      {current && current.items.length === 0 && <p className="text-xl text-white/70">В этом периоде ещё нет очков</p>}
      {current && (
        <ol className="flex-1 space-y-2 text-2xl md:text-4xl">
          {current.items.map((row, index) => (
            <li key={index} className="flex items-baseline gap-4 border-b border-white/10 py-2">
              <span className="min-w-[2ch] tabular-nums text-white/60">{row.place}.</span>
              <span className="min-w-0 flex-1 break-words">{row.nick}</span>
              <span className="tabular-nums">{row.points.toLocaleString("ru-RU")}</span>
            </li>
          ))}
        </ol>
      )}
      {current && (
        <footer className="mt-auto flex flex-wrap justify-between gap-3 text-white/70">
          <p>{data?.ticker}</p>
          <p>Обновлено {localTime.format(new Date(current.updatedAt))}</p>
        </footer>
      )}
    </main>
  );
}
