"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Cake, Check, ChevronLeft, ChevronRight, Plus, Search, UserPlus } from "lucide-react";
import { AddPlayerModal, type EditPlayerPayload } from "@/components/crm/AddPlayerModal";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { PlayerProfileModal, playerStatusTone } from "@/components/crm/PlayerProfileModal";
import { SegmentBadge } from "@/components/crm/SegmentBadge";
import { useConfirmDelete } from "@/components/ui/ConfirmDeleteModal";
import { useAuth } from "@/lib/auth-context";
import { useCrmVenue } from "@/lib/venue-context";
import { readApiUserError } from "@/lib/api-error-message";
import { playersService } from "@/services/players.service";
import type { Player, Segment, VisitStatus } from "./types";

const segments: { value: "" | Segment; label: string }[] = [
  { value: "", label: "Все" },
  { value: "BRONZE", label: "Bronze" },
  { value: "SILVER", label: "Silver" },
  { value: "GOLD", label: "Gold" },
  { value: "PLATINUM", label: "Platinum" },
  { value: "LEGEND", label: "Legend" },
];
const statuses = ["", "Новый", "Постоянный", "Нечастый", "Неактивный"] as const;
const pageSize = 10;

function birthday(date: string | undefined) {
  return date ? new Date(date).toLocaleDateString("ru-RU", { timeZone: "UTC" }) : "—";
}

function expiry(date: string | undefined) {
  return date ? ` · до ${new Date(date).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" })}` : "";
}

function PlayersPageContent() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState<"" | Segment>("");
  const [status, setStatus] = useState<"" | VisitStatus>("");
  const [quick, setQuick] = useState<"" | "newToday" | "birthdayToday">(() => params.get("filter") === "newToday" ? "newToday" : "");
  const [page, setPage] = useState(1);
  const [players, setPlayers] = useState<Player[]>([]);
  const [stats, setStats] = useState({ newToday: 0, birthdaysToday: 0 });
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [editor, setEditor] = useState<"new" | EditPlayerPayload | null>(null);
  const [profileId, setProfileId] = useState<string | null>(() => params.get("player"));
  const [created, setCreated] = useState<{ id: string; nickname: string } | null>(null);
  const { confirmDelete, dialog: deleteDialog } = useConfirmDelete();

  useEffect(() => {
    const id = params.get("player");
    if (id) setProfileId(id);
  }, [params]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    const timeout = window.setTimeout(() => {
      const query = search.trim();
      playersService.list({
        q: /^[\d+ ()-]+$/.test(query) ? query.replace(/\D/g, "").replace(/^8(?=\d{10}$)/, "7") : query || undefined,
        page, limit: pageSize, filter: quick || undefined, segment: segment || undefined, status: status || undefined, balances: true,
      }).then((data) => {
        if (!current) return;
        setPlayers(data.data ?? []);
        setTotal(data.meta?.total ?? 0);
      }).catch((e) => {
        if (current) { setPlayers([]); setTotal(0); setError(readApiUserError(e, "Игроки не загрузились")); }
      }).finally(() => { if (current) setLoading(false); });
    }, search ? 180 : 0);
    return () => { current = false; window.clearTimeout(timeout); };
  }, [search, page, quick, status, segment, revision]);

  useEffect(() => {
    let current = true;
    playersService.getStats(selectedVenueId ?? undefined)
      .then((data) => { if (current) setStats({ newToday: data.newToday ?? 0, birthdaysToday: data.birthdaysToday ?? 0 }); })
      .catch(() => { if (current) setStats({ newToday: 0, birthdaysToday: 0 }); });
    return () => { current = false; };
  }, [selectedVenueId, revision]);

  function closeProfile() {
    setProfileId(null);
    if (params.has("player")) router.replace("/players", { scroll: false });
  }

  async function deactivate(player: EditPlayerPayload) {
    if (!await confirmDelete({
      title: "Удалить игрока?",
      message: `Игрок «${player.nickname}» потеряет доступ и исчезнет из списка. История сохранится.`,
      confirmLabel: "Удалить",
    })) return;
    try { await playersService.deactivate(player.id); closeProfile(); setPage(1); refresh((n) => n + 1); }
    catch (e) { setError(readApiUserError(e, "Не удалось удалить игрока")); }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const pageButtons = [...new Set([1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);

  return (
    <section className="crm-players">
      <header className="crm-players-title">
        <div><h1>Игроки</h1><p>Управление игроками</p></div>
        <label className="crm-cash-search"><input aria-label="Поиск игрока" placeholder="Никнейм или номер телефона игрока" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} /><Search size={22} /></label>
        <button type="button" className="crm-room-action" onClick={() => setEditor("new")}><Plus size={20} />Добавить</button>
      </header>
      <div className="crm-stat-row">
        <button type="button" className="crm-stat-card" aria-pressed={quick === "newToday"} onClick={() => { setQuick(quick === "newToday" ? "" : "newToday"); setPage(1); }}><UserPlus size={21} /><div><small>Новых игроков за сегодня</small><b>{stats.newToday}</b></div></button>
        <button type="button" className="crm-stat-card" aria-pressed={quick === "birthdayToday"} onClick={() => { setQuick(quick === "birthdayToday" ? "" : "birthdayToday"); setPage(1); }}><Cake size={21} /><div><small>Сегодня день рождения</small><b>{stats.birthdaysToday}</b></div></button>
      </div>
      <div className="crm-players-filters">
        <div className="crm-cash-chips" aria-label="Сегмент">{segments.map((item) => <button key={item.label} type="button" aria-pressed={segment === item.value} onClick={() => { setSegment(item.value); setPage(1); }}>{segment === item.value && <Check size={14} />}{item.label}</button>)}</div>
        <div className="crm-cash-chips items-center" aria-label="Статус"><span className="mr-2 text-sm text-text-secondary">Статус</span>{statuses.map((item) => <button key={item} type="button" aria-pressed={status === item} onClick={() => { setStatus(item); setPage(1); }}>{status === item && <Check size={14} />}{item || "Все"}</button>)}</div>
      </div>
      {error && <p className="text-danger" role="alert">{error}</p>}
      <div className="crm-table-wrap">
        <table className="crm-data-table crm-players-table">
          <thead><tr><th>Ник</th><th>Контакты</th><th>Дата рождения</th><th>Статус</th><th>Сеансов</th><th>Баланс</th><th>Сегмент</th><th aria-label="Действия" /></tr></thead>
          <tbody aria-busy={loading}>
            {players.map((player) => <tr key={player.id} data-selected={profileId === player.id || undefined}>
              <td><button className="inline-flex items-center gap-4" type="button" onClick={() => setProfileId(player.id)}><span className="crm-player-avatar">{player.nickname.slice(0, 1).toUpperCase()}</span>{player.nickname}</button></td>
              <td>{player.phone}</td>
              <td className={quick === "birthdayToday" ? "text-[#929bff]" : undefined}>{birthday(player.birthDate)}{player.age && ` · ${player.age}`}</td>
              <td><span className="crm-status" data-color={playerStatusTone(player.status)}>{player.status}</span></td>
              <td className="text-right">{player.sessionsCount}</td>
              <td>Оплаченные {player.paidMinutes ?? 0} мин{expiry(player.paidExpiresAt)}<small>Бонусные {player.bonusMinutes ?? 0} мин{Boolean(player.legacyMinutes) && ` · Остаток ${player.legacyMinutes} мин`}</small></td>
              <td><SegmentBadge segment={player.segment} /></td>
              <td><button className="px-4 py-1 text-cyan" type="button" aria-label={`Открыть ${player.nickname}`} onClick={() => setProfileId(player.id)}>Открыть</button></td>
            </tr>)}
            {players.length === 0 && <tr><td colSpan={8} className="text-text-secondary">{loading ? "Загрузка игроков…" : "Игроки не найдены"}</td></tr>}
          </tbody>
        </table>
        {total > 0 && <div className="crm-players-pagination">
          <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} из {total} игроков</span>
          <div><span>Строк на странице: {pageSize}</span>
            <button type="button" aria-label="Предыдущая страница" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button>
            {pageButtons.map((n, i) => <span key={n} className="inline-flex items-center gap-1">{i > 0 && n - pageButtons[i - 1] > 1 && <span>…</span>}<button type="button" aria-current={n === page ? "page" : undefined} onClick={() => setPage(n)}>{n}</button></span>)}
            <button type="button" aria-label="Следующая страница" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button>
          </div>
        </div>}
      </div>
      {editor && <AddPlayerModal isOpen editPlayer={editor === "new" ? null : editor} onClose={() => setEditor(null)} onAdded={(id, nickname) => {
        refresh((n) => n + 1);
        setPage(1);
        setCreated({ id, nickname });
      }} onExisting={setProfileId} onUpdated={() => refresh((n) => n + 1)} />}
      {created && <CrmDrawer title="Новый игрок" onClose={() => setCreated(null)} footer={<>
        <button type="button" className="crm-cash-outline" onClick={() => setCreated(null)}>Не сейчас</button>
        <button type="button" className="crm-cash-cta" onClick={() => router.push(`/cash?player=${created.id}`)}>Продать</button>
      </>}>
        <div className="crm-drawer-stack">
          <div className="my-7 grid justify-items-center gap-4"><Check size={42} className="rounded-full border-4 border-success p-1 text-success" /><h3 className="text-2xl font-semibold">Игрок создан</h3><p className="text-text-secondary">{created.nickname}</p></div>
          <div className="crm-drawer-card">Продать этому игроку?<small>Касса откроется с выбранным игроком. Баланс сейчас 0 мин.</small></div>
        </div>
      </CrmDrawer>}
      {profileId && !editor && <PlayerProfileModal key={`${profileId}-${revision}`} playerId={profileId} isOpen onClose={closeProfile} onEdit={setEditor} onDeactivate={user?.role === "ADMIN" ? deactivate : undefined} />}
      {deleteDialog}
    </section>
  );
}

export default function PlayersPage() {
  return <Suspense fallback={<p className="text-text-secondary">Загрузка игроков…</p>}><PlayersPageContent /></Suspense>;
}
