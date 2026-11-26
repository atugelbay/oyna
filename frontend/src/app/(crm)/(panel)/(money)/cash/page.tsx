"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Drawer from "@mui/material/Drawer";
import { Check, Plus, Search, X } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useCrmVenue } from "@/lib/venue-context";
import { CATALOG_CATEGORY_LABEL, payMethodLabel } from "@/lib/crm-labels";
import { formatTenge } from "@/lib/money";
import { isAlmatyWeekend } from "@/lib/almaty";

type CatalogItem = {
  id: string;
  name: string;
  category: string;
  priceTenge: number;
  priceWeekendTenge?: number | null;
  minutes?: number | null;
};

type LineKind = "ITEM" | "CERTIFICATE" | "BOOKING";

type CartLine = {
  key: string;
  kind: LineKind;
  itemId?: string;
  bookingId?: string;
  name: string;
  qty: number;
  priceTenge: number;
  minutes: number;
  category: string;
};

type CardMethod = "KASPI" | "HALYK" | "FREEDOM";
type PayMode = "CASH" | CardMethod | "MIXED";

type PlayerHit = { id: string; nickname: string; phone?: string };

type CashBooking = {
  id: string;
  startsAt: string;
  contactName: string;
  contactPhone: string;
  packageName: string;
  people: number;
  amountTenge: number;
  paidTenge: number;
  due: { kind: "PREPAY" | "REST"; label: string; amount: number; remaining: number };
};

type ShiftSummary = {
  sales: number;
  revenue: number;
  refunds: number;
  cancelled: number;
  minutes: number;
  byMethod: Record<string, number>;
  cashIn: number;
  cashOut: number;
  expenses?: number;
};

const CARD_METHODS: CardMethod[] = ["KASPI", "HALYK", "FREEDOM"];
const CASH_CATEGORIES = [
  ["ALL", "Все"], ["GAMES", "Игра"], ["PROMO", "Акции"], ["PACKAGES", "ДР и тимбилдинг"],
  ["BOOKING", "Брони"], ["CERTIFICATE", "Сертификаты"], ["PRODUCTS", "Товары"], ["BARTER", "Бартер"],
];

/** Порядок групп плиток: игра, акции, ДР и тимбилдинг, товары, бартер */
const CATEGORY_ORDER = ["GAMES", "PROMO", "PACKAGES", "WATER", "OTHER", "BARTER"];

function catalogPrice(item: CatalogItem) {
  if (isAlmatyWeekend() && item.priceWeekendTenge != null) return item.priceWeekendTenge;
  return item.priceTenge;
}

function toInt(value: string) {
  const n = Number(String(value).replace(/\s/g, ""));
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

export default function CashPage() {
  const { selectedVenueId } = useCrmVenue();
  return <CashRegister key={selectedVenueId} selectedVenueId={selectedVenueId} />;
}

function CashRegister({ selectedVenueId }: { selectedVenueId: string | null }) {
  const { user } = useAuth();
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";

  const [shift, setShift] = useState<{ id: string; number: number; openedById: string } | null>(null);
  const [loadedVenueId, setLoadedVenueId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [openingCash, setOpeningCash] = useState("0");
  const [openingNote, setOpeningNote] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);

  // Кому продаём
  const [playerQ, setPlayerQ] = useState("");
  const [playerHits, setPlayerHits] = useState<PlayerHit[]>([]);
  const [players, setPlayers] = useState<PlayerHit[]>([]);
  const [guest, setGuest] = useState(false);

  // Чек
  const [catalogFilter, setCatalogFilter] = useState("ALL");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [bookingKind, setBookingKind] = useState<"PREPAY" | "REST" | null>(null);
  const [certificateAction, setCertificateAction] = useState<"sell" | "activate" | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [barterComment, setBarterComment] = useState("");

  // Брони и сертификаты
  const [bookingQ, setBookingQ] = useState("");
  const [bookings, setBookings] = useState<CashBooking[]>([]);
  const [certCode, setCertCode] = useState("");

  // Оплата
  const [payMode, setPayMode] = useState<PayMode>("CASH");
  const [mixedCard, setMixedCard] = useState<CardMethod>("KASPI");
  const [cashPart, setCashPart] = useState("");
  const [cashReceived, setCashReceived] = useState("");
  const [terminalOk, setTerminalOk] = useState(false);
  const [receiptChecked, setReceiptChecked] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [movementOpen, setMovementOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lastSaleTotal, setLastSaleTotal] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ saleId: string; text: string; codes?: string[] } | null>(null);

  // Смена
  const [summary, setSummary] = useState<ShiftSummary | null>(null);
  const [expected, setExpected] = useState<any>(null);
  const [shiftBarter, setShiftBarter] = useState<{ sales: number; minutes: number } | null>(null);
  const [unchecked, setUnchecked] = useState(0);
  const [xOpen, setXOpen] = useState(false);
  const [overdue, setOverdue] = useState<any[]>([]);
  const [moveType, setMoveType] = useState<"IN" | "OUT" | "EXPENSE">("OUT");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveComment, setMoveComment] = useState("");
  const [closeForm, setCloseForm] = useState({ cash: "", kaspi: "", halyk: "", freedom: "", comment: "" });

  // Отмена и возврат

  const total = useMemo(() => cart.reduce((s, l) => s + l.priceTenge * l.qty, 0), [cart]);
  const gameMinutes = useMemo(
    () => cart.filter((l) => l.kind === "ITEM").reduce((s, l) => s + l.minutes * l.qty, 0),
    [cart],
  );
  const isBarter = cart.length > 0 && cart.every((l) => l.category === "BARTER");
  const perPlayer = players.length ? gameMinutes / players.length : 0;
  const hasCard = payMode !== "CASH" && total > 0 && !isBarter;
  const cashDue = payMode === "CASH" ? total : payMode === "MIXED" ? toInt(cashPart) || 0 : 0;
  const change = cashReceived !== "" ? Math.max(0, toInt(cashReceived) - cashDue) : 0;

  const catalogGroups = useMemo(() => {
    const groups = new Map<string, CatalogItem[]>();
    for (const item of catalog) {
      const list = groups.get(item.category) ?? [];
      list.push(item);
      groups.set(item.category, list);
    }
    const rank = (c: string) => {
      const i = CATEGORY_ORDER.indexOf(c);
      return i === -1 ? CATEGORY_ORDER.length : i;
    };
    return [...groups.entries()]
      .filter(([c]) => c !== "CERTIFICATE")
      .sort(([a], [b]) => rank(a) - rank(b));
  }, [catalog]);

  /** Сертификаты из кассового каталога */
  const certificateTiles = useMemo(
    () => catalog.filter((i) => i.category === "CERTIFICATE" && (i.minutes ?? 0) > 0),
    [catalog],
  );

  const load = useCallback(async () => {
    if (!selectedVenueId) return;
    const [{ data: current }, { data: items }] = await Promise.all([
      api.get("/cash/shifts/current", { params: { venueId: selectedVenueId } }),
      api.get("/cash/catalog", { params: { venueId: selectedVenueId } }),
    ]);
    setShift(current);
    setLoadedVenueId(selectedVenueId);
    setCatalog(items ?? []);
    if (current?.id && (isAdmin || current.openedById === user?.id)) {
      try {
        const { data: report } = await api.get(`/cash/shifts/${current.id}/report`);
        setExpected(report.expected);
        setSummary(report.summary ?? null);
        setShiftBarter(report.barter ?? null);
        setUnchecked(report.uncheckedReceipts ?? 0);
        setCloseForm((f) => ({
          ...f,
          cash: String(report.expected?.cash ?? ""),
          kaspi: String(report.expected?.kaspi ?? ""),
          halyk: String(report.expected?.halyk ?? ""),
          freedom: String(report.expected?.freedom ?? ""),
        }));
      } catch {
        setExpected(null);
        setSummary(null);
        setShiftBarter(null);
      }
    } else {
      setExpected(null);
      setSummary(null);
      setShiftBarter(null);
    }
  }, [selectedVenueId, isAdmin, user?.id]);

  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (loadedVenueId === selectedVenueId && (target === "open-shift" || target === "close-shift")) {
      document.getElementById(target)?.scrollIntoView();
    }
  }, [loadedVenueId, selectedVenueId, shift?.id]);

  useEffect(() => {
    load().catch((e) => setError(e?.response?.data?.message || "Не удалось загрузить кассу"));
  }, [load]);

  useEffect(() => {
    if (!isAdmin) return;
    api
      .get("/cash/alerts/overdue-shifts", { params: { venueId: selectedVenueId || undefined } })
      .then(({ data }) => setOverdue(Array.isArray(data) ? data : []))
      .catch(() => setOverdue([]));
  }, [isAdmin, selectedVenueId, shift?.id]);

  useEffect(() => {
    const q = playerQ.trim();
    if (q.length < 2) {
      setPlayerHits([]);
      return;
    }
    const t = window.setTimeout(() => {
      api
        .get("/users/search", { params: { q, limit: 8 } })
        .then(({ data }) => {
          const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
          setPlayerHits(
            rows.map((u: any) => ({
              id: String(u.id),
              nickname: String(u.nickname ?? u.name ?? "Игрок"),
              phone: u.phone ? String(u.phone) : undefined,
            })),
          );
        })
        .catch(() => setPlayerHits([]));
    }, 280);
    return () => window.clearTimeout(t);
  }, [playerQ]);

  useEffect(() => {
    if (!selectedVenueId || !shift?.id) return;
    const t = window.setTimeout(() => {
      api
        .get("/cash/bookings", { params: { venueId: selectedVenueId, q: bookingQ.trim() || undefined } })
        .then(({ data }) => setBookings(Array.isArray(data) ? data : []))
        .catch(() => setBookings([]));
    }, 280);
    return () => window.clearTimeout(t);
  }, [bookingQ, selectedVenueId, shift?.id]);

  // Переход с главной или из карточки: /cash?player=<id> или /cash?booking=<id>
  const prefillDone = useRef(false);
  useEffect(() => {
    if (prefillDone.current || !shift?.id || !selectedVenueId) return;
    prefillDone.current = true;
    const params = new URLSearchParams(window.location.search);
    const playerId = params.get("player");
    const bookingId = params.get("booking");
    if (playerId) {
      api
        .get(`/users/${playerId}`)
        .then(({ data }) =>
          addPlayer({ id: String(data.id), nickname: String(data.nickname ?? data.name ?? "Игрок"), phone: data.phone }),
        )
        .catch(() => setError("Игрок не найден"));
    }
    if (bookingId) {
      api
        .get("/cash/bookings", { params: { venueId: selectedVenueId } })
        .then(({ data }) => {
          const found = (Array.isArray(data) ? data : []).find((b: CashBooking) => b.id === bookingId);
          if (found) addBooking(found);
          else setError("По этой брони нечего оплачивать");
        })
        .catch(() => setError("Бронь не загрузилась"));
    }
    if (playerId || bookingId) window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shift?.id, selectedVenueId]);

  function resetSale() {
    setCart([]);
    setPlayers([]);
    setGuest(false);
    setBarterComment("");
    setCashPart("");
    setCashReceived("");
    setTerminalOk(false);
    setReceiptChecked(false);
  }

  async function openShift() {
    setError("");
    setBusy(true);
    try {
      await api.post("/cash/shifts/open", {
        venueId: selectedVenueId,
        openingCash: toInt(openingCash) || 0,
        openingNote: openingNote.trim() || undefined,
      });
      setOpeningNote("");
      window.dispatchEvent(new Event("crm:shift-changed"));
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || "Не удалось открыть смену");
    } finally {
      setBusy(false);
    }
  }

  function addPlayer(hit: PlayerHit) {
    setGuest(false);
    setPlayers((prev) => (prev.some((p) => p.id === hit.id) ? prev : [...prev, hit]));
    setPlayerQ("");
    setPlayerHits([]);
  }

  function toggleGuest() {
    setGuest((g) => !g);
    setPlayers([]);
    setPlayerQ("");
    setPlayerHits([]);
  }

  function pushLine(line: Omit<CartLine, "qty">, step = 1) {
    const barter = line.category === "BARTER";
    if (cart.length > 0 && cart.some((l) => l.category === "BARTER") !== barter) {
      setError("Бартер проводится отдельным чеком");
      return;
    }
    setError("");
    setCart((prev) => {
      const found = prev.find((l) => l.key === line.key);
      if (found) return prev.map((l) => (l.key === line.key ? { ...l, qty: l.qty + step } : l));
      return [...prev, { ...line, qty: step }];
    });
  }

  function addItem(item: CatalogItem) {
    const minutes = item.minutes ?? 0;
    // Несколько игроков: плитка с минутами добавляется на каждого
    const step = minutes > 0 && players.length > 1 ? players.length : 1;
    pushLine(
      {
        key: `ITEM:${item.id}`,
        kind: "ITEM",
        itemId: item.id,
        name: item.name,
        priceTenge: catalogPrice(item),
        minutes,
        category: item.category,
      },
      step,
    );
  }

  function addCertificate(item: CatalogItem) {
    pushLine({
      key: `CERT:${item.id}`,
      kind: "CERTIFICATE",
      itemId: item.id,
      name: `Сертификат ${item.minutes} мин`,
      priceTenge: catalogPrice(item),
      minutes: item.minutes ?? 0,
      category: "CERTIFICATE",
    });
  }

  function addBooking(b: CashBooking) {
    if (cart.some((l) => l.kind === "BOOKING")) {
      setError("Одна бронь на чек");
      return;
    }
    pushLine({
      key: `BOOKING:${b.id}`,
      kind: "BOOKING",
      bookingId: b.id,
      name: `${b.due.label} брони · ${b.contactName}`,
      priceTenge: b.due.amount,
      minutes: 0,
      category: "BOOKING",
    });
  }

  function setQty(key: string, qty: number) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, qty } : l)).filter((l) => l.qty > 0));
  }

  function setLinePrice(key: string, value: string) {
    const price = toInt(value);
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, priceTenge: Number.isFinite(price) ? price : 0 } : l)));
  }

  async function activateCertificate() {
    setError("");
    setOk("");
    if (!certCode.trim()) return setError("Введите код сертификата");
    if (players.length !== 1) return setError("Для активации выберите одного игрока");
    setBusy(true);
    try {
      const { data } = await api.post("/certificates/activate", { code: certCode.trim(), userId: players[0].id });
      setOk(`Сертификат активирован: +${data.minutes ?? ""} мин игроку ${players[0].nickname}, действуют 24 ч`);
      setCertCode("");
    } catch (e: any) {
      setError(e?.response?.data?.message || "Сертификат не активирован");
    } finally {
      setBusy(false);
    }
  }

  function askConfirm() {
    setError("");
    setOk("");
    if (!cart.length) return setError("Добавьте товары в чек");
    if (gameMinutes > 0 && !guest && players.length === 0) {
      return setError("Выберите игрока или нажмите «Гость»");
    }
    if (gameMinutes > 0 && players.length > 0) {
      if (gameMinutes % players.length !== 0) {
        return setError(`Минуты не делятся поровну на ${players.length} игроков: добавьте плитку на каждого`);
      }
      if ((gameMinutes / players.length) % 10 !== 0) return setError("Каждому игроку — кратно 10 минутам");
    }
    if (isBarter) {
      if (!barterComment.trim()) return setError("Бартер: напишите, кто и по какому договору");
    } else if (total > 0) {
      if (payMode === "MIXED") {
        const part = toInt(cashPart);
        if (!Number.isFinite(part) || part < 1 || part >= total) {
          return setError("Смешанная оплата: наличными — от 1 ₸ и меньше итога");
        }
      }
      if (payMode === "CASH" || payMode === "MIXED") {
        if (!Number.isFinite(toInt(cashReceived)) || toInt(cashReceived) < cashDue) {
          return setError("Укажите полученные наличные — не меньше суммы наличными");
        }
      }
      if (hasCard && !terminalOk) return setError("Отметьте «Терминал: Одобрено»");
    }
    if (lastSaleTotal != null && lastSaleTotal === total && total > 0) {
      const okDup = window.confirm("Это точно новая оплата? Сумма совпадает с предыдущей.");
      if (!okDup) return;
    }
    setConfirmOpen(true);
  }

  function buildPayments() {
    if (isBarter && total === 0) return [];
    if (payMode === "CASH") return [{ method: "CASH", amountTenge: total, cashReceived: toInt(cashReceived) }];
    if (payMode === "MIXED") {
      const part = toInt(cashPart);
      return [
        { method: "CASH", amountTenge: part, cashReceived: toInt(cashReceived) },
        { method: mixedCard, amountTenge: total - part },
      ];
    }
    return [{ method: payMode, amountTenge: total }];
  }

  async function conductSale() {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/cash/sales", {
        venueId: selectedVenueId,
        userIds: players.map((p) => p.id),
        guest: guest || undefined,
        lines: cart.map((l) => ({
          kind: l.kind,
          itemId: l.itemId,
          bookingId: l.bookingId,
          name: l.name,
          qty: l.qty,
          priceTenge: l.priceTenge,
          minutes: l.minutes,
        })),
        payments: buildPayments(),
        receiptChecked: isBarter ? true : receiptChecked,
        comment: isBarter ? barterComment.trim() : undefined,
      });
      setLastSaleTotal(total);
      const codes = (data.certificates ?? []).map((c: any) => `${c.code} (${c.minutes} мин)`);
      const who =
        data.minutesPerPlayer && players.length
          ? ` · ${players.map((p) => p.nickname).join(", ")}: +${data.minutesPerPlayer} мин каждому`
          : guest
            ? " · Гость"
            : "";
      setBanner({
        saleId: data.id,
        text: isBarter
          ? `Бартер проведён · ${data.minutesCredited} мин${who}`
          : `Оплата проведена · ${formatTenge(data.totalTenge)}${who}${receiptChecked ? "" : " · без чека"}`,
        codes,
      });
      resetSale();
      setPaymentOpen(false);
      setConfirmOpen(false);
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || "Продажа не прошла");
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function cancelSale(saleId: string, reason: string) {
    setBusy(true);
    setError("");
    try {
      await api.post(`/cash/sales/${saleId}/cancel`, { reason });
      setBanner(null);
      setOk("Продажа отменена, минуты сняты");
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || "Не удалось отменить");
    } finally {
      setBusy(false);
    }
  }

  async function moveCash() {
    if (!shift?.id) return;
    if (!moveComment.trim()) {
      setError("Напишите комментарий: откуда или куда деньги");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.post(`/cash/shifts/${shift.id}/movements`, {
        type: moveType,
        amount: toInt(moveAmount),
        comment: moveComment.trim(),
        article: moveType === "EXPENSE" ? "Расход из кассы" : undefined,
      });
      setMoveAmount("");
      setMoveComment("");
      setOk("Движение по кассе записано");
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || "Не записалось");
    } finally {
      setBusy(false);
    }
  }

  async function closeShift() {
    if (!shift?.id) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/cash/shifts/${shift.id}/close`, {
        closingCashActual: toInt(closeForm.cash) || 0,
        closingKaspi: toInt(closeForm.kaspi) || 0,
        closingHalyk: toInt(closeForm.halyk) || 0,
        closingFreedom: toInt(closeForm.freedom) || 0,
        closeComment: closeForm.comment || undefined,
      });
      window.dispatchEvent(new Event("crm:shift-changed"));
      setOk("Смена закрыта");
      setBanner(null);
      resetSale();
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || "Не удалось закрыть смену");
    } finally {
      setBusy(false);
    }
  }

  const ownShift = !!shift && (isAdmin || shift.openedById === user?.id);

  return (
    <div className="crm-cash text-text-primary">
      <div className="crm-cash-heading">
        <h1 className="text-[28px] font-medium">Касса</h1>
        {ownShift && <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMovementOpen(true)} className="crm-cash-outline">Внести / изъять</button>
          <button type="button" onClick={() => setXOpen(true)} className="crm-cash-outline">Итог смены</button>
        </div>}
      </div>
      <nav aria-label="Касса" className="crm-cash-tabs">
        <Link href="/cash" aria-current="page">Новая продажа</Link>
        <Link href="/payments">Оплаты</Link>
      </nav>

      {overdue.length > 0 ? (
        <div className="rounded-xl bg-red-500/15 px-4 py-3 text-sm text-red-300">
          {overdue.map((s) => (
            <p key={s.shiftId}>
              Смена №{s.number} ({s.operatorName}) не закрыта к 23:00 — открыта{" "}
              {new Date(s.openedAt).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}
            </p>
          ))}
        </div>
      ) : null}
      {error ? <p className="text-sm text-red-400">{String(error)}</p> : null}
      {ok ? <p className="text-sm text-success">{ok}</p> : null}
      {banner ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-success/15 px-4 py-3 text-sm text-success">
          <div>
            <p>{banner.text}</p>
            {banner.codes?.length ? (
              <p className="mt-1 font-semibold text-text-primary">Коды сертификатов: {banner.codes.join(", ")}</p>
            ) : null}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => cancelSale(banner.saleId, "Отмена сразу после проведения")}
            className="min-h-11 rounded-xl bg-bg-card px-3 text-text-primary"
          >
            Отменить
          </button>
        </div>
      ) : null}

      {!selectedVenueId ? (
        <p className="text-sm text-text-secondary">Выберите игровую точку</p>
      ) : loadedVenueId !== selectedVenueId ? (
        !error && <p role="status" className="text-sm text-text-secondary">Загружаем кассу…</p>
      ) : !shift ? (
        <div id="open-shift" className="rounded-xl bg-bg-secondary p-4">
          <p className="mb-3 text-sm text-red-300">Смена не открыта — продажи невозможны.</p>
          <label htmlFor="opening-cash" className="mb-2 block text-sm">Наличные на начало</label>
          <input
            inputMode="numeric"
            id="opening-cash"
            value={openingCash}
            onChange={(e) => setOpeningCash(e.target.value)}
            className="mb-3 h-12 w-full rounded-xl bg-bg-card px-3 text-base"
          />
          <label htmlFor="opening-note" className="mb-2 block text-sm">Комментарий при расхождении</label>
          <input
            id="opening-note"
            value={openingNote}
            onChange={(e) => setOpeningNote(e.target.value)}
            className="mb-3 h-12 w-full rounded-xl bg-bg-card px-3 text-base"
          />
          <button
            type="button"
            disabled={busy || !selectedVenueId}
            onClick={openShift}
            className="min-h-12 rounded-xl bg-cyan px-4 font-semibold text-black disabled:opacity-50"
          >
            Открыть смену
          </button>
        </div>
      ) : !ownShift ? (
        <div className="rounded-xl bg-bg-secondary p-4 text-sm">
          <p className="font-semibold">Смена №{shift.number} открыта другим сотрудником.</p>
          <p className="mt-1 text-text-secondary">
            Смена принадлежит оператору. Чтобы продавать, её нужно закрыть и открыть свою.
          </p>
        </div>
      ) : (
        <>
        <div className="crm-cash-columns">
          <section className="crm-cash-column">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>Игроки</h2>
              <button type="button" onClick={toggleGuest} aria-pressed={guest} className="crm-cash-outline"><Plus size={16} />Гость без профиля</button>
            </div>
            <label className="crm-cash-search">
              <input aria-label="Ник или телефон" value={playerQ} disabled={guest} onChange={(e) => setPlayerQ(e.target.value)} placeholder="Ник или телефон" />
              <Search size={20} />
            </label>
            {(players.length > 0 || guest) && <div className="flex flex-wrap gap-2">
              {players.map((player) => (
                <button key={player.id} type="button" aria-label={`Убрать ${player.nickname}`} className="crm-cash-player-chip" onClick={() => setPlayers((previous) => previous.filter((entry) => entry.id !== player.id))}>{player.nickname}<X size={14} /></button>
              ))}
              {guest && <button type="button" className="crm-cash-player-chip" onClick={toggleGuest} aria-label="Убрать гостя">Гость <X size={14} /></button>}
            </div>}
              {playerHits.length > 0 ? (
                <ul className="overflow-hidden rounded-2xl bg-[#18232d]">
                  <li className="px-4 py-3 text-sm font-medium text-text-secondary">Результат поиска</li>
                  {playerHits.map((hit) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-3 border-t border-white/5 px-4 py-3 text-left hover:bg-white/5"
                        onClick={() => addPlayer(hit)}
                      >
                        <span><span className="block text-sm font-medium">{hit.nickname}</span>{hit.phone && <span className="text-xs text-text-secondary">{hit.phone}</span>}</span>
                        <span className="text-sm font-medium text-cyan">Выбрать</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {players.length > 1 ? (
                <p className="mt-2 text-xs text-text-secondary">
                  Плитка с минутами добавится на каждого ({players.length} шт.), минуты разделятся поровну
                </p>
              ) : null}
          </section>
          <section className="crm-cash-column">
            <h2>Ассортимент</h2>
            <label className="crm-cash-search">
              <input aria-label="Название товара" placeholder="Название товара" value={catalogSearch} onChange={(e) => setCatalogSearch(e.target.value)} />
              <Search size={20} />
            </label>
            <div className="crm-cash-chips" aria-label="Категории ассортимента">
              {CASH_CATEGORIES.map(([value, label]) => <button key={value} type="button" aria-pressed={catalogFilter === value} onClick={() => setCatalogFilter(value)}>{catalogFilter === value && <Check size={15} />}{label}</button>)}
            </div>
            <div className="crm-cash-groups">
              {catalogGroups.map(([category, items]) => {
                const group = category === "WATER" || category === "OTHER" ? "PRODUCTS" : category;
                if (catalogFilter !== "ALL" && catalogFilter !== group) return null;
                const matched = items.filter((item) => item.name.toLowerCase().includes(catalogSearch.trim().toLowerCase()));
                if (group === "GAMES") matched.sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0));
                if (group === "PACKAGES") matched.sort((a, b) => catalogPrice(a) - catalogPrice(b));
                if (!matched.length) return null;
                return <div key={category} className={group === "PRODUCTS" ? "order-5" : group === "BARTER" ? "order-6" : ""}>
                  <h3>{CASH_CATEGORIES.find(([key]) => key === group)?.[1] ?? CATALOG_CATEGORY_LABEL[category] ?? category}</h3>
                  <div className="crm-cash-tiles">
                    {matched.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => addItem(item)}
                        className={`crm-cash-tile ${cart.some((line) => line.itemId === item.id) ? "crm-cash-tile-selected" : ""}`}
                      >
                        <p className="text-sm font-semibold leading-snug">{item.name}</p>
                        <p className="mt-1 text-sm font-medium text-cyan">{item.category === "BARTER" ? "по договору" : formatTenge(catalogPrice(item))}</p>
                        {item.minutes ? <p className="mt-1 text-xs text-text-secondary">{isAlmatyWeekend() ? "выходные" : "будни"} · цена по дню</p> : null}
                      </button>
                    ))}
                  </div>
                </div>;
              })}

              {(catalogFilter === "ALL" || catalogFilter === "BOOKING") && !catalogSearch.trim() && <div className="order-3">
                <h3>Брони</h3>
                <div className="crm-cash-tiles">
                  {([["PREPAY", "Предоплата", "Телефон или выбор брони"], ["REST", "Доплата", "Остаток из брони"]] as const).map(([kind, label, hint]) => <button type="button" key={kind} aria-expanded={bookingKind === kind} onClick={() => setBookingKind(bookingKind === kind ? null : kind)} className="crm-cash-tile"><strong>{label}</strong><span className="block text-sm text-cyan">по брони</span><small className="text-text-secondary">{hint}</small></button>)}
                </div>
                {bookingKind && <div className="mt-2">
                <input
                  value={bookingQ}
                  onChange={(e) => setBookingQ(e.target.value)}
                  placeholder="Телефон или имя из брони"
                  className="mb-2 h-11 w-full rounded-xl bg-bg-card px-3 text-sm"
                />
                {!bookings.some((b) => b.due.kind === bookingKind) ? (
                  <p className="text-xs text-text-muted">Нет броней с остатком к оплате</p>
                ) : (
                  <div className="space-y-2">
                    {bookings.filter((booking) => booking.due.kind === bookingKind).slice(0, 5).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => addBooking(b)}
                        className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl bg-bg-card px-3 py-2 text-left text-sm hover:bg-white/10"
                      >
                        <span>
                          {new Date(b.startsAt).toLocaleString("ru-RU", {
                            timeZone: "Asia/Almaty",
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          {" · "}
                          {b.contactName} · {b.packageName} · {b.people} чел
                        </span>
                        <span className="font-semibold">
                          {b.due.label} {formatTenge(b.due.amount)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                </div>}
              </div>}

              {(catalogFilter === "ALL" || catalogFilter === "CERTIFICATE") && !catalogSearch.trim() && <div className="order-4">
                <h3 className="flex justify-between gap-3">Сертификаты <Link href="/certificates" className="text-cyan">Все сертификаты</Link></h3>
                <div className="crm-cash-tiles">
                  <button type="button" className="crm-cash-tile" aria-expanded={certificateAction === "sell"} onClick={() => setCertificateAction(certificateAction === "sell" ? null : "sell")}><strong>Продать сертификат</strong><small className="block text-text-secondary">Выдаётся код</small></button>
                  <button type="button" className="crm-cash-tile" aria-expanded={certificateAction === "activate"} onClick={() => setCertificateAction(certificateAction === "activate" ? null : "activate")}><strong>Активировать код</strong><small className="block text-text-secondary">Минуты игроку, 24 ч</small></button>
                </div>
                {certificateAction === "sell" && (certificateTiles.length ? (
                <div className="crm-cash-tiles">
                  {certificateTiles.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => addCertificate(item)}
                      className="crm-cash-tile"
                    >
                      <p className="text-sm font-semibold leading-snug">Сертификат {item.minutes} мин</p>
                      <p className="mt-1 text-xs text-text-secondary">{formatTenge(catalogPrice(item))} · код после оплаты</p>
                    </button>
                  ))}
                </div>
                ) : <p className="mt-2 text-sm text-text-secondary">В каталоге пока нет сертификатов</p>)}
                {certificateAction === "activate" && <div className="mt-2 flex gap-2">
                  <input
                    value={certCode}
                    onChange={(e) => setCertCode(e.target.value.toUpperCase())}
                    placeholder="Код для активации"
                    className="h-11 min-w-0 flex-1 rounded-xl bg-bg-card px-3 text-sm uppercase"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={activateCertificate}
                    className="min-h-11 rounded-xl bg-bg-card px-3 text-sm disabled:opacity-50"
                  >
                    Активировать
                  </button>
                </div>}
              </div>}
            </div>
          </section>

          <section className="crm-cash-column crm-cash-cart">
            <div className="flex items-center justify-between gap-3">
              <h2>Корзина</h2>
              {!!cart.length && <span className="text-xs text-text-secondary">Позиций: {cart.length}</span>}
            </div>
              {cart.length === 0 ? (
                <p className="text-sm text-text-secondary">Пусто — нажмите плитку</p>
              ) : (
                <ul className="space-y-2">
                  {cart.map((line) => (
                    <li key={line.key} className="crm-cash-cart-line">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{line.name}</p>
                        {isAdmin && line.category !== "BARTER" ? (
                          <label className="mt-1 flex items-center gap-1 text-xs text-text-secondary">
                            Цена
                            <input
                              inputMode="numeric"
                              value={String(line.priceTenge)}
                              onChange={(e) => setLinePrice(line.key, e.target.value)}
                              className="h-8 w-24 rounded-lg bg-bg-secondary px-2 text-text-primary"
                            />
                            ₸{line.minutes && line.kind === "ITEM" ? ` · ${line.minutes} мин` : ""}
                          </label>
                        ) : (
                          <p className="text-xs text-text-secondary">
                            {line.category === "BARTER" ? "бартер" : formatTenge(line.priceTenge)}
                            {line.minutes ? ` · ${line.minutes} мин` : ""}
                          </p>
                        )}
                      </div>
                      <strong className="whitespace-nowrap text-sm font-medium tabular-nums">{formatTenge(line.qty * line.priceTenge)}</strong>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="flex h-10 w-10 items-center justify-center rounded-lg bg-bg-secondary"
                          onClick={() => setQty(line.key, line.qty - 1)}
                        >
                          −
                        </button>
                        <span className="w-6 text-center tabular-nums">{line.qty}</span>
                        <button
                          type="button"
                          disabled={line.kind === "BOOKING"}
                          className="flex h-10 w-10 items-center justify-center rounded-lg bg-bg-secondary disabled:opacity-30"
                          onClick={() => setQty(line.key, line.qty + 1)}
                        >
                          +
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            <div className="crm-cash-cart-total">
              <p className="text-xs font-medium tracking-wide text-text-secondary">Итого</p>
              <p className="mt-1 text-[28px] font-medium tabular-nums">{isBarter ? "Бартер" : formatTenge(total)}</p>
              {gameMinutes > 0 ? (
                <p className="text-sm text-cyan">
                  {guest
                    ? "Гость: минуты не начисляются"
                    : players.length > 1
                      ? `+${Number.isInteger(perPlayer) ? perPlayer : "?"} мин каждому (${players.length} игрока), действуют 24 ч`
                      : `+${gameMinutes} мин игроку, действуют 24 ч`}
                </p>
              ) : null}
              <button type="button" disabled={busy || !cart.length} onClick={() => { setError(""); setPaymentOpen(true); }} className="crm-cash-cta mt-4">
                {isBarter ? "Оформить бартер" : "Перейти к оплате"}
              </button>
            </div>
          </section>
        </div>

          <section id="close-shift" className="space-y-3 rounded-xl bg-bg-secondary p-4">
            <h2 className="text-lg font-semibold">Закрытие смены</h2>
            {expected ? (
              <div className="overflow-x-auto text-sm">
                <table className="w-full min-w-[320px]">
                  <thead>
                    <tr className="text-left text-text-secondary">
                      <th className="py-1">Способ</th>
                      <th>По CRM</th>
                      <th>По факту</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        ["cash", "Наличные"],
                        ["kaspi", "Kaspi"],
                        ["halyk", "Halyk"],
                        ["freedom", "Freedom"],
                      ] as const
                    ).map(([key, label]) => (
                      <tr key={key} className="border-t border-white/10">
                        <td className="py-2">{label}</td>
                        <td className="tabular-nums">{formatTenge(expected[key] ?? 0)}</td>
                        <td>
                          <input
                            inputMode="numeric"
                            value={closeForm[key]}
                            onChange={(e) => setCloseForm({ ...closeForm, [key]: e.target.value })}
                            className="h-10 w-28 rounded-lg bg-bg-card px-2"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {unchecked > 0 ? <p className="text-sm text-amber-300">Без чека Веб-кассы: {unchecked}</p> : null}
            {shiftBarter && shiftBarter.sales > 0 ? (
              <p className="text-sm text-text-secondary">
                Бартер: {shiftBarter.sales} продаж, {shiftBarter.minutes} минут
              </p>
            ) : null}
            <input
              placeholder="Комментарий при расхождении"
              value={closeForm.comment}
              onChange={(e) => setCloseForm({ ...closeForm, comment: e.target.value })}
              className="h-12 w-full rounded-xl bg-bg-card px-3"
            />
            <button
              type="button"
              disabled={busy}
              onClick={closeShift}
              className="min-h-12 rounded-xl bg-cyan px-4 font-semibold text-black disabled:opacity-50"
            >
              Закрыть смену
            </button>
          </section>
        </>
      )}

      <CashDrawer open={movementOpen && ownShift} title="Внести / изъять" onClose={() => setMovementOpen(false)}>
        <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["IN", "Внести"],
                  ["OUT", "Изъять"],
                  ["EXPENSE", "Расход"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMoveType(value)}
                  className={`min-h-11 rounded-xl px-3 ${moveType === value ? "bg-cyan text-black" : "bg-bg-card"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              inputMode="numeric"
              placeholder="Сумма"
              value={moveAmount}
              onChange={(e) => setMoveAmount(e.target.value)}
              className="h-12 w-full rounded-xl bg-bg-card px-3"
            />
            <input
              placeholder="Комментарий (обязательно): откуда или куда деньги"
              value={moveComment}
              onChange={(e) => setMoveComment(e.target.value)}
              className="h-12 w-full rounded-xl bg-bg-card px-3"
            />
            <button
              type="button"
              disabled={busy || !moveAmount || !moveComment.trim()}
              onClick={moveCash}
              className="min-h-12 rounded-xl bg-bg-card px-4 font-semibold disabled:opacity-50"
            >
              Записать
            </button>
        </div>

        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        {ok && <p role="status" className="mt-3 text-sm text-success">{ok}</p>}
      </CashDrawer>
      <CashDrawer open={paymentOpen && !confirmOpen && ownShift} title="Оплата" onClose={() => setPaymentOpen(false)}
        footer={<button type="button" disabled={busy} className="crm-cash-cta" onClick={askConfirm}>{isBarter ? "Оформить бартер" : `Провести ${formatTenge(total)}`}</button>}>
        <div className="crm-payment-summary">
          <p className="text-xs font-medium text-text-secondary">К оплате</p>
          <p className="mt-1 text-[28px] font-medium">{formatTenge(total)}</p>
          {cart.map((line) => <div key={line.key} className="flex justify-between gap-4 py-3 text-sm"><span>{line.name} × {line.qty}{line.minutes && players.length ? ` · ${players.map((player) => player.nickname).join(", ")}` : ""}</span><span className="whitespace-nowrap">{formatTenge(line.priceTenge * line.qty)}</span></div>)}
        </div>
        <div className="mt-8">
              {isBarter ? (
                <label className="mb-3 block text-sm">
                  Кто / по какому договору
                  <input
                    value={barterComment}
                    onChange={(e) => setBarterComment(e.target.value)}
                    placeholder="Например: RC Race Lab, договор №3 от 01.10"
                    className="mt-1 h-12 w-full rounded-xl bg-bg-card px-3 text-base"
                  />
                  <span className="mt-1 block text-xs text-text-secondary">Без денег, в выручку не входит</span>
                </label>
              ) : (
                <>
                  <h3 className="mb-3 text-sm font-medium text-text-secondary">Способ оплаты</h3>
                  <div className="crm-cash-chips mb-4">
                    {([["CASH", "Наличные"], ["KASPI", "Карта"], ["MIXED", "Смешанная"]] as const).map(([mode, label]) => {
                      const active = mode === "KASPI" ? payMode !== "CASH" && payMode !== "MIXED" : payMode === mode;
                      return <button key={mode} type="button" aria-pressed={active} onClick={() => { setPayMode(mode); setTerminalOk(false); }}>{active && <Check size={15} />}{label}</button>;
                    })}
                  </div>
                  {payMode === "MIXED" && <div className="crm-payment-fields">
                    <label>Наличными<input inputMode="numeric" value={cashPart} onChange={(event) => setCashPart(event.target.value)} /></label>
                    <label>Картой<input value={formatTenge(Math.max(0, total - (toInt(cashPart) || 0)))} readOnly /></label>
                  </div>}
                  {hasCard && <div className="crm-payment-fields"><label className="col-span-2">Терминал
                    <select value={payMode === "MIXED" ? mixedCard : payMode} onChange={(event) => {
                      const method = event.target.value as CardMethod;
                      if (payMode === "MIXED") setMixedCard(method); else setPayMode(method);
                      setTerminalOk(false);
                    }}>{CARD_METHODS.map((method) => <option key={method} value={method}>{payMethodLabel(method)}</option>)}</select>
                  </label></div>}
                  {(payMode === "MIXED" || payMode === "CASH") && <div className="crm-payment-fields">
                    <label>Получено наличными<input inputMode="numeric" value={cashReceived} onChange={(event) => setCashReceived(event.target.value)} /></label>
                    <label>Сдача<input value={formatTenge(change)} readOnly /><small>Считается сама</small></label>
                  </div>}
                  <h3 className="mb-4 mt-8 text-sm font-medium text-text-secondary">Подтверждение</h3>
                  {hasCard && <label className="crm-payment-checkbox"><input type="checkbox" checked={terminalOk} onChange={(event) => setTerminalOk(event.target.checked)} /><span>Терминал: оплата одобрена<small>Отметьте после чека из терминала</small></span></label>}
                  <label className="crm-payment-checkbox"><input type="checkbox" checked={receiptChecked} onChange={(event) => setReceiptChecked(event.target.checked)} /><span>Чек Веб-кассы пробит<small>Без отметки продажа пройдёт, но в отчёте смены будет «без чека»</small></span></label>
                </>
              )}
          {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        </div>
      </CashDrawer>

      {confirmOpen ? (
        <Modal onClose={() => setConfirmOpen(false)} title="Подтвердите оплату">
          <p className="mt-2 text-sm text-text-secondary">{cart.map((l) => `${l.name} × ${l.qty}`).join(", ")}</p>
          <p className="mt-3 text-2xl font-bold tabular-nums">{isBarter ? "Бартер" : formatTenge(total)}</p>
          <p className="text-sm text-text-secondary">
            {isBarter
              ? barterComment
              : buildPayments()
                  .map((p) => `${payMethodLabel(p.method)} ${formatTenge(p.amountTenge)}`)
                  .join(" + ")}
          </p>
          <p className="text-sm text-text-secondary">
            {guest
              ? "Гость — без минут"
              : players.length
                ? `${players.map((p) => p.nickname).join(", ")}${gameMinutes ? ` · +${perPlayer} мин каждому` : ""}`
                : ""}
          </p>
          {!isBarter && !receiptChecked ? <p className="mt-1 text-sm text-amber-300">Чек Веб-кассы не отмечен</p> : null}
          <div className="mt-5 flex gap-2">
            <button type="button" className="min-h-12 flex-1 rounded-xl bg-bg-card" onClick={() => setConfirmOpen(false)}>
              Назад
            </button>
            <button
              type="button"
              disabled={busy}
              className="min-h-12 flex-1 rounded-xl bg-cyan font-semibold text-black disabled:opacity-50"
              onClick={conductSale}
            >
              Подтвердить
            </button>
          </div>
        </Modal>
      ) : null}

      {xOpen && shift ? (
        <Modal onClose={() => setXOpen(false)} title={`Итог смены №${shift.number} сейчас`}>
          {summary ? (
            <div className="mt-3 space-y-1 text-sm">
              <p>
                {isAdmin ? "Продаж" : "Мои продажи"}: {summary.sales}
                {isAdmin ? <> · выручка <b>{formatTenge(summary.revenue)}</b></> : null}
              </p>
              {summary.refunds > 0 ? <p>Возвраты: {formatTenge(summary.refunds)}</p> : null}
              {summary.cancelled > 0 ? <p>Отменено продаж: {summary.cancelled}</p> : null}
              <p>Начислено минут: {summary.minutes}</p>
              <p className="pt-2 text-text-secondary">По способам оплаты</p>
              {Object.entries(summary.byMethod).map(([m, sum]) => (
                <p key={m}>
                  {payMethodLabel(m)}: {formatTenge(sum)}
                </p>
              ))}
              <p className="pt-2 text-text-secondary">Наличные в кассе</p>
              <p>
                Внесено: {formatTenge(summary.cashIn)} · изъято: {formatTenge(summary.cashOut)}
                {isAdmin ? <> · расходы: {formatTenge(summary.expenses ?? 0)}</> : null}
              </p>
              {expected ? (
                <p>
                  Должно быть наличных: <b>{formatTenge(expected.cash)}</b>
                </p>
              ) : null}
              {unchecked > 0 ? <p className="text-amber-300">Без чека Веб-кассы: {unchecked}</p> : null}
              {shiftBarter && shiftBarter.sales > 0 ? (
                <p>
                  Бартер: {shiftBarter.sales} продаж, {shiftBarter.minutes} минут
                </p>
              ) : null}
            </div>
          ) : (
            <p className="mt-3 text-sm text-text-secondary">Нет данных</p>
          )}
          <button type="button" className="mt-5 min-h-12 w-full rounded-xl bg-bg-card" onClick={() => setXOpen(false)}>
            Закрыть
          </button>
        </Modal>
      ) : null}
    </div>
  );
}

function CashDrawer({ open, title, onClose, children, footer }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <Drawer anchor="right" open={open} onClose={onClose} slotProps={{ paper: { className: "crm-payment-drawer", role: "dialog", "aria-label": title }, backdrop: { sx: { backgroundColor: "rgba(0,0,0,.62)" } } }}>
      <header><button type="button" onClick={onClose} aria-label="Закрыть"><X size={21} /></button><h2>{title}</h2></header>
      <div className="crm-payment-drawer-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </Drawer>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-[#141C26] p-5 shadow-xl">
        <h3 className="text-lg font-semibold">{title}</h3>
        {children}
      </div>
    </div>
  );
}
