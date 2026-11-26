"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, EllipsisVertical, Pencil, Phone } from "lucide-react";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import type { EditPlayerPayload } from "@/components/crm/AddPlayerModal";
import { SegmentBadge } from "@/components/crm/SegmentBadge";
import { readApiUserError } from "@/lib/api-error-message";
import { playersService } from "@/services/players.service";
import { formatTenge } from "@/lib/money";
import { payMethodLabel, saleStatusLabel, sessionOutcomeLabel } from "@/lib/crm-labels";
import api from "@/lib/api";
import type { Player } from "@/app/(crm)/(panel)/players/types";

interface PlayerProfileModalProps {
  playerId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit?: (player: EditPlayerPayload) => void;
  onDeactivate?: (player: EditPlayerPayload) => void | Promise<void>;
  initialTopUpOpen?: boolean;
}

type Card = {
  balance: { paidMinutes: number; bonusMinutes: number; paidExpiresAt: string | null; bonusExpiresAt: string | null };
  loyalty: { tier: string; nextTier: string; minutes90: number; minutesToNext: number; visitsIn60: number; visitsGoal: number };
  firstVisit?: string;
  lastVisit?: string;
  payments: { id: string; number: number; at: string; status: string; totalTenge: number; refundTenge: number; isBarter: boolean; items: string; methods: string[]; minutes: number }[];
  sessions: { id: string; at: string; room: string; mode: string; outcome: string; minutes: number }[];
  compensations: { id: string; at: string; minutes: number; note: string }[];
  rewards: { id: string; at: string; minutes: number; reason: string | null }[];
};

const tabs = [["all", "Все"], ["payments", "Оплаты"], ["sessions", "Сеансы"], ["compensations", "Компенсации"], ["rewards", "Награды"]] as const;
type Tab = (typeof tabs)[number][0];
type Entry = { id: string; at: string; tab: Exclude<Tab, "all">; title: string; details: string; amount?: string };

export function playerStatusTone(status: string) {
  return status === "Постоянный" ? "green" : status === "Новый" ? "cyan" : status === "Нечастый" ? "amber" : undefined;
}

function date(iso: string | null | undefined, options: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" }) {
  return iso ? new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", ...options }).format(new Date(iso)) : "—";
}

function entries(card: Card): Entry[] {
  const payments: Entry[] = card.payments.map((p) => ({
    id: p.id, at: p.at, tab: "payments", title: `Оплата №${p.number} · ${p.items}`,
    details: [p.status !== "COMPLETED" ? saleStatusLabel(p.status) : "", p.methods.map(payMethodLabel).join(" + "), p.refundTenge ? `возврат ${formatTenge(p.refundTenge)}` : ""].filter(Boolean).join(" · "),
    amount: p.isBarter ? "Бартер" : formatTenge(p.totalTenge),
  }));
  const sessions: Entry[] = card.sessions.map((s) => ({ id: s.id, at: s.at, tab: "sessions", title: `Сеанс · ${s.room} · ${sessionOutcomeLabel(s.outcome).toLowerCase()}`, details: s.mode, amount: s.minutes ? `−${s.minutes} мин` : undefined }));
  const compensations: Entry[] = card.compensations.map((c) => ({ id: c.id, at: c.at, tab: "compensations", title: "Компенсация", details: c.note, amount: `+${c.minutes} мин` }));
  const rewards: Entry[] = (card.rewards ?? []).map((r) => ({ id: r.id, at: r.at, tab: "rewards", title: r.reason || "Награда", details: "", amount: `+${r.minutes} мин` }));
  return [...payments, ...sessions, ...compensations, ...rewards].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function PlayerProfileModal({ playerId, isOpen, onClose, onEdit, onDeactivate }: PlayerProfileModalProps) {
  const router = useRouter();
  const [player, setPlayer] = useState<Player | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("all");

  useEffect(() => {
    if (!isOpen || !playerId) return;
    let current = true;
    setError("");
    setCard(null);
    setPlayer(null);
    setTab("all");
    Promise.all([playersService.getById(playerId), api.get<Card>(`/players/${playerId}/card`)])
      .then(([p, response]) => { if (current) { setPlayer(p); setCard(response.data); } })
      .catch((e) => { if (current) setError(readApiUserError(e, "Карточка игрока не загрузилась")); });
    return () => { current = false; };
  }, [playerId, isOpen]);

  if (!isOpen || !playerId) return null;
  const markedPhone = player?.phone || "";
  const phoneAvailable = /^\+?[\d ()-]{10,}$/.test(markedPhone);
  const loyalty = card?.loyalty;
  const goal = (loyalty?.minutes90 ?? 0) + (loyalty?.minutesToNext ?? 0);
  const history = card ? entries(card).filter((entry) => tab === "all" || entry.tab === tab) : [];

  return (
    <CrmDrawer title="Игрок" onClose={onClose} actions={player && <div className="flex items-center gap-4">
      {onEdit && <button type="button" aria-label="Редактировать игрока" onClick={() => onEdit(player)}><Pencil size={20} /></button>}
      {onDeactivate && <details className="relative"><summary className="cursor-pointer list-none text-text-secondary" aria-label="Действия игрока"><EllipsisVertical size={20} /></summary><button type="button" className="absolute right-0 top-full z-10 mt-2 whitespace-nowrap rounded-lg bg-[#263645] px-4 py-2" onClick={() => void onDeactivate(player)}>Удалить игрока</button></details>}
    </div>} footer={<button type="button" className="crm-cash-cta" disabled={!player} onClick={() => router.push(`/cash?player=${playerId}`)}>Продать</button>}>
      {error ? <p className="text-danger" role="alert">{error}</p> : !player || !card ? <p className="text-text-secondary">Загрузка карточки…</p> : (
        <div className="crm-drawer-stack">
          <div className="flex items-center gap-4">
            <span className="crm-player-avatar" data-large="true">{player.nickname.slice(0, 1).toUpperCase()}</span>
            <div>
              <div className="flex flex-wrap items-center gap-3"><h3 className="text-2xl font-semibold">{player.nickname}</h3><SegmentBadge segment={player.segment} /><span className="crm-status" data-color={playerStatusTone(player.status)}>{player.status}</span></div>
              <small>{player.age ? `${player.age} · ` : ""}Сеансов {player.sessionsCount}</small>
            </div>
          </div>
          <div className="crm-drawer-card crm-form-columns">
            <div><small>Телефон</small>{phoneAvailable ? <a className="inline-flex w-full items-center justify-between gap-2" href={`tel:${markedPhone.replace(/[^+\d]/g, "")}`}>{markedPhone}<Phone className="text-cyan" size={17} /></a> : markedPhone || "—"}</div>
            <div><small>Дата рождения</small>{date(player.birthDate, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" })}{player.age && ` · ${player.age}`}</div>
            <div><small>Первый визит</small>{date(card.firstVisit)}</div>
            <div><small>Последний визит</small>{date(card.lastVisit)}</div>
          </div>
          <div className="crm-form-columns items-start">
            {loyalty && <div className="crm-drawer-card">
              <small>Статус · {loyalty.tier}</small>
              <p className="mb-3 mt-5 font-medium">Сыграно {loyalty.minutes90} мин за 90 дней</p>
              <progress className="crm-player-progress" aria-label="Прогресс уровня лояльности" max={goal || 1} value={loyalty.minutes90} />
              {loyalty.tier !== loyalty.nextTier && <small className="mt-2">До {loyalty.nextTier} — {loyalty.minutesToNext} мин</small>}
            </div>}
            <div className="crm-drawer-card">
              <small>Баланс</small>
              <p className="mt-5 font-medium">Оплаченные {card.balance.paidMinutes} мин {card.balance.paidExpiresAt && <span className="text-sm text-text-secondary">до {date(card.balance.paidExpiresAt, { hour: "2-digit", minute: "2-digit" })}</span>}</p>
              <small className="mt-5">Бонусные {card.balance.bonusMinutes} мин{card.balance.bonusExpiresAt && ` · до ${date(card.balance.bonusExpiresAt, { day: "2-digit", month: "2-digit" })}`}</small>
            </div>
          </div>
          {loyalty && <section>
            <h3 className="crm-field-heading">Задания</h3>
            <div className="crm-drawer-card flex items-center justify-between gap-4"><div>Карта визитов {loyalty.visitsIn60} / {loyalty.visitsGoal}<small>За последние 60 дней</small></div><b className="text-sm">+60 мин</b></div>
          </section>}
          <section>
            <h3 className="crm-field-heading">История</h3>
            <div className="crm-cash-chips">{tabs.map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{tab === id && <Check size={14} />}{label}</button>)}</div>
            <ul className="grid gap-1">
              {history.map((entry) => <li className="crm-drawer-card flex items-center justify-between gap-4" key={`${entry.tab}-${entry.id}`}><div>{entry.title}<small>{date(entry.at, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{entry.details && ` · ${entry.details}`}</small></div>{entry.amount && <b className="shrink-0 text-sm">{entry.amount}</b>}</li>)}
              {history.length === 0 && <li className="crm-drawer-card text-text-secondary">Записей нет</li>}
            </ul>
          </section>
        </div>
      )}
    </CrmDrawer>
  );
}
