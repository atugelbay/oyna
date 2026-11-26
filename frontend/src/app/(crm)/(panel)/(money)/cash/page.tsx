"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CrmChips, CrmDetailRow, CrmField } from "@/components/crm/CrmSection";
import { CertificateActivation, type GiftCertificate } from "@/components/crm/CertificateActivation";
import { useCrmDictionary } from "@/lib/crm-dictionaries";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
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
  overrideNote?: string;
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

  const [shift, setShift] = useState<{ id: string; number: number; openedById: string; openedAt: string; operatorName?: string } | null>(null);
  const [shiftDrawer, setShiftDrawer] = useState<"open" | "report" | "close" | null>(null);
  const [openingContext, setOpeningContext] = useState<{ nextNumber: number; previous: { number: number; closedAt: string; closingCashActual: number; operatorName: string } | null } | null>(null);
  const [openingAmount, setOpeningAmount] = useState<number | null>(null);
  const [drawerOpening, setDrawerOpening] = useState(false);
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
  const [certificates, setCertificates] = useState<GiftCertificate[]>([]);
  const [bookingId, setBookingId] = useState("");
  const [editPrice, setEditPrice] = useState<{ line: CartLine; price: string; reason: string; comment: string } | null>(null);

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
  const [duplicate, setDuplicate] = useState<{ number: number; createdAt: string; operatorName: string } | null>(null);
  const [banner, setBanner] = useState<{ saleId: string; text: string; codes?: string[] } | null>(null);

  // Смена
  const [summary, setSummary] = useState<ShiftSummary | null>(null);
  const [expected, setExpected] = useState<any>(null);
  const [shiftBarter, setShiftBarter] = useState<{ sales: number; minutes: number } | null>(null);
  const [unchecked, setUnchecked] = useState(0);
  const [shiftOpeningCash, setShiftOpeningCash] = useState(0);
  const [shiftOperators, setShiftOperators] = useState<{ name: string; sales: number; revenue: number }[]>([]);
  const [overdue, setOverdue] = useState<any[]>([]);
  const [moveType, setMoveType] = useState<"IN" | "OUT" | "EXPENSE">("OUT");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveComment, setMoveComment] = useState("");
  const [moveArticle, setMoveArticle] = useState("");
  const [expenseCategories, setExpenseCategories] = useState<string[]>([]);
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
        setShiftOpeningCash(report.shift?.openingCash ?? 0);
        setShiftOperators(report.operators ?? []);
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
    if (!selectedVenueId || loadedVenueId !== selectedVenueId) return;
    const openFromHash = () => {
      const target = window.location.hash.slice(1);
      if (!shift && target === "open-shift") setShiftDrawer("open");
      if (shift && (isAdmin || shift.openedById === user?.id)) {
        if (target === "close-shift") setShiftDrawer("close");
        if (target === "shift-summary") setShiftDrawer("report");
        if (target === "movement") setMovementOpen(true);
      }
      if (["open-shift", "close-shift", "shift-summary", "movement"].includes(target)) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, [loadedVenueId, selectedVenueId, shift, isAdmin, user?.id]);

  useEffect(() => {
    if (!selectedVenueId || shiftDrawer !== "open") return;
    setDrawerOpening(true);
    const controller = new AbortController();
    api.get("/cash/shifts/opening-context", { params: { venueId: selectedVenueId }, signal: controller.signal }).then(({ data }) => {
      setOpeningContext(data);
      setOpeningAmount(data.previous?.closingCashActual ?? null);
      setOpeningCash(String(data.previous?.closingCashActual ?? 0));
    }).catch((e) => { if (!controller.signal.aborted) setError(e?.response?.data?.message || "Не удалось получить данные прошлой смены"); })
      .finally(() => { if (!controller.signal.aborted) setDrawerOpening(false); });
    return () => controller.abort();
  }, [selectedVenueId, shiftDrawer]);

  useEffect(() => {
    if (certificateAction !== "activate" || !selectedVenueId) return;
    api.get("/certificates", { params: { venueId: selectedVenueId } }).then(({ data }) => setCertificates(data)).catch(() => setCertificates([]));
  }, [certificateAction, selectedVenueId]);

  useEffect(() => {
    if (!movementOpen || moveType !== "EXPENSE") return;
    api.get("/dictionaries/expenses").then(({ data }) => { if (Array.isArray(data)) setExpenseCategories(data.map((entry) => entry.label)); }).catch(() => {});
  }, [movementOpen, moveType]);

  useEffect(() => {
    setDuplicate(null);
    if (!shift?.id || !paymentOpen || total <= 0) return;
    const controller = new AbortController();
    api.get("/cash/sales", { params: { venueId: selectedVenueId, scope: "current", limit: 20, from: new Date(Date.now() - 180000).toISOString() }, signal: controller.signal })
      .then(({ data }) => setDuplicate((data.data ?? []).find((row: { status: string; totalTenge: number }) => row.status === "COMPLETED" && row.totalTenge === total) ?? null)).catch(() => {});
    return () => controller.abort();
  }, [paymentOpen, selectedVenueId, shift?.id, total]);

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
      setShiftDrawer(null);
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

  const booking = bookings.find((row) => row.id === bookingId && row.due.kind === bookingKind);
  const editingBasePrice = editPrice?.line.itemId ? catalog.find((item) => item.id === editPrice.line.itemId) : undefined;
  const manualPriceEntries = useCrmDictionary("manual-price");
  const priceReasons = (manualPriceEntries?.map((entry) => entry.label) ?? ["Постоянный гость", "Компенсация неудобства", "Корпоратив", "Другое"]).map((label) => ({ value: label, label }));

  function applyPrice() {
    if (!editPrice || !editPrice.comment.trim() || !Number.isInteger(toInt(editPrice.price)) || toInt(editPrice.price) < 1) return;
    setCart((lines) => lines.map((line) => line.key === editPrice.line.key ? {
      ...line, priceTenge: toInt(editPrice.price), overrideNote: `${editPrice.reason} · ${editPrice.comment.trim()}`,
    } : line));
    setEditPrice(null);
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
        comment: isBarter ? barterComment.trim() : cart.some((line) => line.overrideNote) ? `Цена изменена · ${cart.filter((line) => line.overrideNote).map((line) => `${line.name}: ${line.overrideNote}`).join("; ")}` : undefined,
      });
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
        article: moveType === "EXPENSE" ? moveArticle.trim() : undefined,
      });
      setMoveAmount("");
      setMoveComment("");
      setMoveArticle("");
      setMovementOpen(false);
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
      setShiftDrawer(null);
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
  const closeKeys = [["cash", "Наличные в ящике"], ["kaspi", "Kaspi"], ["halyk", "Halyk"], ["freedom", "Freedom"]] as const;
  const hasClosingGap = expected && closeKeys.some(([key]) => toInt(closeForm[key]) !== expected[key]);
  const openingGap = openingAmount == null ? 0 : toInt(openingCash) - openingAmount;
  const moneyOperation = moveType === "IN" ? "Внести" : moveType === "OUT" ? "Изъять" : "Записать расход";
  const finiteMove = Math.max(0, toInt(moveAmount) || 0);

  return (
    <div className="crm-cash text-text-primary">
      <div className="crm-cash-heading">
        <h1 className="text-[28px] font-medium">Касса</h1>
        {ownShift && <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMovementOpen(true)} className="crm-cash-outline">Внести / изъять</button>
          <button type="button" onClick={() => setShiftDrawer("report")} className="crm-cash-outline">Итог смены</button>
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
        <div className="crm-section-panel m-5 flex items-center justify-between gap-4"><p>Смена не открыта · продажи невозможны</p><button type="button" className="crm-room-action" onClick={() => { setError(""); setShiftDrawer("open"); }}>Открыть смену</button></div>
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
                        <p className="text-xs text-text-secondary">{line.category === "BARTER" ? "бартер" : formatTenge(line.priceTenge)}{line.minutes ? ` · ${line.minutes} мин` : ""}</p>
                        {isAdmin && line.category !== "BARTER" && <button type="button" className="text-xs text-cyan" onClick={() => setEditPrice({ line, price: String(line.priceTenge), reason: priceReasons[0]?.value ?? "", comment: "" })}>Изменить цену</button>}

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

        </>
      )}

      {bookingKind && <CrmDrawer title="Оплата по брони" onClose={() => { setBookingKind(null); setBookingId(""); }} footer={<button type="button" className="crm-cash-cta" disabled={!booking} onClick={() => { if (!booking) return; addBooking(booking); setBookingKind(null); setBookingId(""); setBookingQ(""); }}>В корзину{booking && ` · ${formatTenge(booking.due.amount)}`}</button>}>
        <div className="crm-drawer-stack">
          <section><h3 className="crm-field-heading">Что оплачиваем</h3><CrmChips options={[{ value: "PREPAY", label: "Предоплата" }, { value: "REST", label: "Доплата" }] as const} value={bookingKind} onChange={setBookingKind} /></section>
          <section><h3 className="crm-field-heading">Бронь</h3><CrmField label="Телефон или имя"><input value={bookingQ} onChange={(e) => setBookingQ(e.target.value)} /></CrmField>
            {bookings.filter((row) => row.due.kind === bookingKind).map((row) => <label key={row.id} className="crm-payment-checkbox"><input type="radio" name="booking-payment" checked={row.id === bookingId} onChange={() => setBookingId(row.id)} /><span>{row.contactName} · {new Date(row.startsAt).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}<small>{row.packageName} · {row.people} гостей · остаток {formatTenge(row.due.remaining)}</small></span></label>)}
            {!bookings.some((row) => row.due.kind === bookingKind) && <p className="text-text-secondary">Нет подходящих броней</p>}
          </section>
          {booking && <section><h3 className="crm-field-heading">Расчёт</h3><CrmDetailRow value={formatTenge(booking.amountTenge)}>{booking.packageName} · {booking.people} гостей</CrmDetailRow><CrmDetailRow value={formatTenge(booking.paidTenge)}>Внесено</CrmDetailRow><CrmDetailRow value={formatTenge(booking.due.amount)}>{bookingKind === "PREPAY" ? "К предоплате" : "К доплате"}</CrmDetailRow></section>}
        </div>
      </CrmDrawer>}
      {certificateAction === "activate" && <CertificateActivation certificates={certificates} initialPlayer={players.length === 1 ? players[0] : undefined} onClose={() => setCertificateAction(null)} onActivated={(cert, player) => { setOk(`Сертификат активирован · +${cert.minutes} мин игроку ${player.nickname}`); setCertificateAction(null); }} />}
      {editPrice && <CrmDrawer title="Изменить цену" onClose={() => setEditPrice(null)} footer={<button type="button" className="crm-cash-cta" disabled={!editPrice.comment.trim() || !toInt(editPrice.price) || toInt(editPrice.price) < 1} onClick={applyPrice}>Применить · {formatTenge((toInt(editPrice.price) || 0) * editPrice.line.qty)}</button>}>
        <div className="crm-drawer-stack">
          <section><h3 className="crm-field-heading">Позиция</h3><CrmDetailRow value={formatTenge(editPrice.line.priceTenge * editPrice.line.qty)}>{editPrice.line.name} × {editPrice.line.qty}</CrmDetailRow>
            {editingBasePrice && <CrmDetailRow value={formatTenge(catalogPrice(editingBasePrice))}>По прайсу · {isAlmatyWeekend() ? "выходные" : "будни"}</CrmDetailRow>}</section>
          <section><h3 className="crm-field-heading">Новая цена</h3><div className="crm-form-columns"><CrmField label="Цена за единицу"><input type="number" min={1} value={editPrice.price} onChange={(e) => setEditPrice({ ...editPrice, price: e.target.value })} /></CrmField><CrmField label="Итого за позицию" hint="Считается автоматически"><input readOnly value={formatTenge((toInt(editPrice.price) || 0) * editPrice.line.qty)} /></CrmField></div>
            <CrmChips options={priceReasons} value={editPrice.reason} onChange={(reason) => setEditPrice({ ...editPrice, reason })} />
            <CrmField label="Комментарий" hint="Обязательно"><input value={editPrice.comment} onChange={(e) => setEditPrice({ ...editPrice, comment: e.target.value })} /></CrmField>
          </section>
        </div>
      </CrmDrawer>}
      <CrmDrawer open={movementOpen && ownShift} title="Внести / изъять" onClose={() => setMovementOpen(false)} footer={<button className="crm-cash-cta" type="button" disabled={busy || finiteMove < 1 || !moveComment.trim() || (moveType === "EXPENSE" && !moveArticle.trim())} onClick={moveCash}>{moneyOperation} {formatTenge(finiteMove)}</button>}>
        <div className="crm-drawer-stack">
          <div className="crm-drawer-card"><small>Наличные в кассе сейчас</small><strong className="text-[28px] font-semibold">{expected ? formatTenge(expected.cash) : "—"}</strong><CrmDetailRow value={expected ? formatTenge(expected.cash + (moveType === "IN" ? finiteMove : -finiteMove)) : "—"}>После операции</CrmDetailRow></div>
          <section><h3 className="crm-field-heading">Операция</h3>
            <CrmChips options={[{ value: "IN", label: "Внести" }, { value: "OUT", label: "Изъять" }, { value: "EXPENSE", label: "Расход из кассы" }] as const} value={moveType} onChange={setMoveType} />
            <CrmField label="Сумма"><input type="number" min={1} value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} /></CrmField>
            {moveType === "EXPENSE" && <CrmField label="Статья расходов"><input list="cash-expense-categories" value={moveArticle} onChange={(e) => setMoveArticle(e.target.value)} /><datalist id="cash-expense-categories">{expenseCategories.map((category) => <option key={category} value={category} />)}</datalist></CrmField>}
            <CrmField label="Комментарий" hint="Обязательно: кто и зачем"><input value={moveComment} onChange={(e) => setMoveComment(e.target.value)} /></CrmField>
          </section>
          {error && <p className="text-danger" role="alert">{error}</p>}
        </div>
      </CrmDrawer>
      <CrmDrawer open={shiftDrawer === "open" && !shift} title="Открыть смену" onClose={() => setShiftDrawer(null)} footer={<button className="crm-cash-cta" type="button" disabled={busy || drawerOpening || !openingCash.trim() || !Number.isFinite(toInt(openingCash)) || toInt(openingCash) < 0 || (!!openingGap && !openingNote.trim())} onClick={openShift}>Открыть смену</button>}>
        <div className="crm-drawer-stack">
          <div className="crm-drawer-card"><small>Новая смена</small><strong className="text-2xl">{openingContext ? `№${openingContext.nextNumber} · ` : ""}{user?.name || user?.nickname}</strong>
            <CrmDetailRow value="При открытии">Отметка «Я на месте»</CrmDetailRow>
            {openingContext?.previous && <><CrmDetailRow value={openingContext.previous.operatorName}>Прошлая смена №{openingContext.previous.number}</CrmDetailRow><CrmDetailRow value={formatTenge(openingAmount ?? 0)}>Наличные при закрытии</CrmDetailRow></>}
          </div>
          <section><h3 className="crm-field-heading">Наличные на начало смены</h3><CrmField label="Наличные в кассе сейчас" hint="Пересчитайте наличные в ящике"><input type="number" min={0} value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} /></CrmField>
            {!!openingGap && <p className="crm-drawer-card crm-stop-warning">Не сходится с прошлой сменой · {formatTenge(openingGap)}</p>}
            <CrmField label="Комментарий" hint="Обязательно при расхождении"><input value={openingNote} onChange={(e) => setOpeningNote(e.target.value)} /></CrmField>
          </section>
          {error && <p className="text-danger" role="alert">{error}</p>}
        </div>
      </CrmDrawer>
      <CrmDrawer open={paymentOpen && !confirmOpen && ownShift} title="Оплата" onClose={() => setPaymentOpen(false)}
        footer={<button type="button" disabled={busy} className="crm-cash-cta" onClick={askConfirm}>{isBarter ? "Оформить бартер" : `${duplicate ? "Всё равно провести" : "Провести"} ${formatTenge(total)}`}</button>}>
        <div className="crm-payment-summary">
          <p className="text-xs font-medium text-text-secondary">К оплате</p>
          <p className="mt-1 text-[28px] font-medium">{formatTenge(total)}</p>
          {cart.map((line) => <div key={line.key} className="flex justify-between gap-4 py-3 text-sm"><span>{line.name} × {line.qty}{line.minutes && players.length ? ` · ${players.map((player) => player.nickname).join(", ")}` : ""}</span><span className="whitespace-nowrap">{formatTenge(line.priceTenge * line.qty)}</span></div>)}
        </div>
        {duplicate && <div className="crm-drawer-notice mt-4"><strong>Такая же сумма была недавно</strong><p>Оплата №{duplicate.number} · {formatTenge(total)} · {duplicate.operatorName} · {new Date(duplicate.createdAt).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" })}. Проверьте «Оплаты», если это повтор.</p></div>}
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
      </CrmDrawer>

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

      {shift && ownShift && (shiftDrawer === "report" || shiftDrawer === "close") && <CrmDrawer title={shiftDrawer === "close" ? "Закрыть смену" : "Итог смены"} onClose={() => setShiftDrawer(null)} footer={shiftDrawer === "report" ? <>
        <button type="button" className="crm-cash-outline" data-danger="true" onClick={() => setShiftDrawer("close")}>Закрыть смену</button>
        <button type="button" className="crm-cash-cta" onClick={() => setShiftDrawer(null)}>Готово</button>
      </> : <button type="button" className="crm-cash-cta crm-stop-cta" disabled={busy || !expected || closeKeys.some(([key]) => !closeForm[key].trim() || !Number.isFinite(toInt(closeForm[key])) || toInt(closeForm[key]) < 0) || (!!hasClosingGap && !closeForm.comment.trim())} onClick={closeShift}>Закрыть смену</button>}>
        <div className="crm-drawer-stack">
          <div className="crm-drawer-card"><small>Смена №{shift.number}{shift.operatorName && ` · ${shift.operatorName}`}</small>
            <strong className="text-[28px] font-semibold">{summary ? formatTenge(summary.revenue) : "—"}</strong>
            <CrmDetailRow value={new Date(shift.openedAt).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}>Открыта</CrmDetailRow>
            {summary && <CrmDetailRow value={formatTenge(summary.sales ? Math.round(summary.revenue / summary.sales) : 0)}>Оплат {summary.sales}<small>Средний чек</small></CrmDetailRow>}
          </div>
          {summary && <>
            <section><h3 className="crm-field-heading">По способам оплаты</h3>{Object.entries(summary.byMethod).map(([method, amount]) => <CrmDetailRow key={method} value={formatTenge(amount)}>{payMethodLabel(method)}</CrmDetailRow>)}</section>
            {shiftOperators.length > 0 && <section><h3 className="crm-field-heading">По операторам</h3>{shiftOperators.map((operator) => <CrmDetailRow key={operator.name} value={formatTenge(operator.revenue)}>{operator.name}<small>{operator.sales} оплат</small></CrmDetailRow>)}</section>}
            <section><h3 className="crm-field-heading">Отдельно</h3><CrmDetailRow value={unchecked}>Без чека</CrmDetailRow><CrmDetailRow value={summary.cancelled}>Отменено</CrmDetailRow><CrmDetailRow value={formatTenge(summary.refunds)}>Возвраты</CrmDetailRow><CrmDetailRow value={`${shiftBarter?.sales ?? 0} продаж · ${shiftBarter?.minutes ?? 0} мин`}>Бартер</CrmDetailRow></section>
            <section><h3 className="crm-field-heading">Наличные в кассе</h3><CrmDetailRow value={formatTenge(shiftOpeningCash)}>На начало смены</CrmDetailRow><CrmDetailRow value={formatTenge(summary.byMethod.CASH ?? 0)}>+ продажи наличными</CrmDetailRow><CrmDetailRow value={formatTenge(summary.cashIn)}>+ внесено</CrmDetailRow><CrmDetailRow value={formatTenge(summary.cashOut)}>− изъято</CrmDetailRow>{summary.expenses != null && <CrmDetailRow value={formatTenge(summary.expenses)}>− расходы из кассы</CrmDetailRow>}<CrmDetailRow value={expected ? formatTenge(expected.cash) : "—"}>Должно быть в кассе</CrmDetailRow></section>
          </>}
          {shiftDrawer === "close" && expected && <section><h3 className="crm-field-heading">Сверка — посчитайте фактически</h3>
            <div className="crm-form-columns">{closeKeys.map(([key, label]) => <CrmField key={key} label={label} hint={`По CRM ${formatTenge(expected[key])} · разница ${formatTenge((toInt(closeForm[key]) || 0) - expected[key])}`}><input type="number" min={0} value={closeForm[key]} onChange={(e) => setCloseForm({ ...closeForm, [key]: e.target.value })} /></CrmField>)}</div>
            {hasClosingGap && <p className="crm-drawer-card crm-stop-warning">Есть расхождение · укажите причину</p>}
            <CrmField label="Комментарий"><input value={closeForm.comment} onChange={(e) => setCloseForm({ ...closeForm, comment: e.target.value })} /></CrmField>
          </section>}
          {error && <p className="text-danger" role="alert">{error}</p>}
        </div>
      </CrmDrawer>}
    </div>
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
