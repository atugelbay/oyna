"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { Check, Play, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { statsService } from "@/services/stats.service";
import { gameSessionsService } from "@/services/game-sessions.service";
import { LaunchRoomModal } from "@/components/crm/LaunchRoomModal";
import { readApiUserError } from "@/lib/api-error-message";
import api from "@/lib/api";

/**
 * Комнаты зала с управлением: запуск, пауза, стоп. Используется в «Зал → Сейчас в зале».
 * Статусы обновляются каждые 3 секунды и при возврате на вкладку.
 */
type DashboardRoom = {
  id: string;
  name: string;
  /** true = virtual/mock (CRM может activate). false = зал: старт на HUD */
  useDevCommands?: boolean;
  status: "free" | "occupied" | "waiting";
  playerNickname?: string;
  waitingPlayerNicknames?: string[];
  pendingSessionId?: string;
  pendingSessionToken?: string;
  sessionPlayerNicknames?: string[];
  sessionPlayerUserIds?: string[];
  activeSessionId?: string;
  sessionStartTime?: string;
  levelDurationSeconds?: number;
  pausedAt?: string;
};

/** ID и строки из API (иногда не string в промежуточных слоях) */
function asNonEmptyString(v: unknown): string | undefined {
  if (v == null) return undefined;
  const s = String(v).trim();
  return s.length ? s : undefined;
}

function pickStr(o: Record<string, unknown>, a: string, b: string): string | undefined {
  return asNonEmptyString(o[a]) ?? asNonEmptyString(o[b]);
}

function pickNum(o: Record<string, unknown>, a: string, b: string): number | undefined {
  const tryVal = (v: unknown): number | undefined => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return undefined;
  };
  return tryVal(o[a]) ?? tryVal(o[b]);
}

function pickStrArray(o: Record<string, unknown>, a: string, b: string): string[] | undefined {
  const x = o[a];
  const y = o[b];
  const arr = (Array.isArray(x) ? x : Array.isArray(y) ? y : null) as unknown[] | null;
  if (!arr) return undefined;
  const out = arr
    .map((v) => {
      if (typeof v === "string" || typeof v === "number") return String(v).trim();
      if (v && typeof v === "object" && "nickname" in v) return asNonEmptyString((v as { nickname?: unknown }).nickname);
      return "";
    })
    .filter(Boolean) as string[];
  return out.length ? out : undefined;
}

/** Нормализация ответа API (camelCase / snake_case) и гарантированные id для кнопок */
function normalizeDashboardRoom(raw: unknown): DashboardRoom {
  const r = raw as Record<string, unknown>;
  const status = r.status as DashboardRoom["status"];
  const id = String(r.id ?? "");
  const name = String(r.name ?? "");
  const base: DashboardRoom = {
    id,
    name,
    useDevCommands: Boolean(r.useDevCommands ?? r.use_dev_commands),
    status: status === "free" || status === "occupied" || status === "waiting" ? status : "free",
    playerNickname: pickStr(r, "playerNickname", "player_nickname"),
    waitingPlayerNicknames: pickStrArray(r, "waitingPlayerNicknames", "waiting_player_nicknames") as
      | string[]
      | undefined,
    pendingSessionId: pickStr(r, "pendingSessionId", "pending_session_id"),
    pendingSessionToken: pickStr(r, "pendingSessionToken", "pending_session_token"),
    sessionPlayerNicknames: pickStrArray(r, "sessionPlayerNicknames", "session_player_nicknames") as
      | string[]
      | undefined,
    sessionPlayerUserIds: pickStrArray(r, "sessionPlayerUserIds", "session_player_user_ids") as
      | string[]
      | undefined,
    activeSessionId: pickStr(r, "activeSessionId", "active_session_id"),
    sessionStartTime: pickStr(r, "sessionStartTime", "session_start_time"),
    levelDurationSeconds: pickNum(r, "levelDurationSeconds", "level_duration_seconds"),
    pausedAt: pickStr(r, "pausedAt", "paused_at"),
  };
  return base;
}

/** Не даём полям со значением undefined затирать данные из другого слоя (например гидрация activeSessionId). */
function omitUndefinedShallow<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj as Record<string, unknown>).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

function isAxiosNotFound(e: unknown): boolean {
  return axios.isAxiosError(e) && e.response?.status === 404;
}

type LiveRoom = { offline: boolean; mode: string | null; lastHeartbeatAt: string | null; isTournament: boolean };

const stopReasons = ["Игроки попросили", "Сбой комнаты", "Нарушение правил", "Другое"] as const;



/** Оставшиеся секунды уровня; при паузе фиксируется на момент pausedAt */
function getSessionRemainingSeconds(
  levelDurationSeconds: number,
  sessionStartTimeIso: string,
  pausedAtIso?: string | null,
  nowMs = Date.now(),
): number {
  const startMs = new Date(sessionStartTimeIso).getTime();
  const endRefMs = pausedAtIso ? new Date(pausedAtIso).getTime() : nowMs;
  const elapsedSec = Math.floor((endRefMs - startMs) / 1000);
  return Math.max(0, levelDurationSeconds - elapsedSec);
}

function formatSessionCountdown(
  levelDurationSeconds: number,
  sessionStartTimeIso: string,
  pausedAtIso?: string | null,
  nowMs = Date.now(),
): string {
  const rem = getSessionRemainingSeconds(levelDurationSeconds, sessionStartTimeIso, pausedAtIso, nowMs);
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function RoomStatusRow({
  room: roomProp,
  live,
  onLaunch,
  onSessionsChange,
}: {
  room: DashboardRoom;
  live?: LiveRoom;
  onLaunch?: (room: { id: string; name: string }) => void;
  onSessionsChange?: () => void | Promise<void>;
}) {
  const router = useRouter();
  const [drawer, setDrawer] = useState<"stop" | "offline" | null>(null);
  const [stopReason, setStopReason] = useState<(typeof stopReasons)[number]>("Игроки попросили");
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [sessionPatch, setSessionPatch] = useState<Partial<DashboardRoom> | null>(null);
  const [hydratingSession, setHydratingSession] = useState(false);

  /** Сначала patch, потом поля дашборда; undefined из roomProp не затирает patch (иначе гидрация теряет activeSessionId). */
  const room = useMemo(
    () =>
      ({
        ...omitUndefinedShallow(sessionPatch ?? {}),
        ...omitUndefinedShallow(roomProp),
      }) as DashboardRoom,
    [roomProp, sessionPatch],
  );

  const needsActiveSessionFetch = useMemo(() => {
    if (room.status !== "occupied" || !room.id?.trim()) return false;
    const hasId = Boolean(asNonEmptyString(room.activeSessionId));
    const hasStart = Boolean(asNonEmptyString(room.sessionStartTime));
    const dur = room.levelDurationSeconds;
    const hasDur = typeof dur === "number" && Number.isFinite(dur) && dur > 0;
    return !(hasId && hasStart && hasDur);
  }, [
    room.status,
    room.id,
    room.activeSessionId,
    room.sessionStartTime,
    room.levelDurationSeconds,
  ]);

  const roomPropHasFullSessionRow = useMemo(
    () =>
      roomProp.status === "occupied" &&
      Boolean(roomProp.id?.trim()) &&
      Boolean(asNonEmptyString(roomProp.activeSessionId)) &&
      Boolean(asNonEmptyString(roomProp.sessionStartTime)) &&
      typeof roomProp.levelDurationSeconds === "number" &&
      Number.isFinite(roomProp.levelDurationSeconds) &&
      roomProp.levelDurationSeconds > 0,
    [
      roomProp.status,
      roomProp.id,
      roomProp.activeSessionId,
      roomProp.sessionStartTime,
      roomProp.levelDurationSeconds,
    ],
  );

  useEffect(() => {
    if (roomProp.status !== "occupied") {
      setSessionPatch(null);
      setHydratingSession(false);
    }
  }, [roomProp.status]);

  useEffect(() => {
    if (roomPropHasFullSessionRow) setSessionPatch(null);
  }, [roomPropHasFullSessionRow]);

  useEffect(() => {
    if (!needsActiveSessionFetch || !roomProp.id?.trim()) return;

    let cancelled = false;
    setHydratingSession(true);
    void gameSessionsService
      .list({ roomId: roomProp.id, status: "ACTIVE", limit: 1 })
      .then((res) => {
        if (cancelled) return;
        const row = res?.data?.[0] as Record<string, unknown> | undefined;
        if (!row) return;
        const sid = pickStr(row, "id", "session_id");
        if (!sid) return;

        const players = Array.isArray(row.players) ? row.players : [];
        const nicknames = players
          .map((p) => {
            const u =
              p && typeof p === "object" && "user" in p
                ? (p as { user?: { nickname?: unknown } }).user
                : undefined;
            return typeof u?.nickname === "string" ? u.nickname.trim() : "";
          })
          .filter(Boolean) as string[];

        const userIds = players
          .map((p) => {
            if (!p || typeof p !== "object") return "";
            const o = p as { userId?: unknown; user_id?: unknown };
            const id = o.userId ?? o.user_id;
            return id != null ? String(id) : "";
          })
          .filter(Boolean);

        const roomRec =
          row.room && typeof row.room === "object"
            ? (row.room as Record<string, unknown>)
            : {};
        const dur = pickNum(roomRec, "defaultLevelDuration", "default_level_duration");
        const startRaw = pickStr(row, "startTime", "start_time");
        const pausedRaw = pickStr(row, "pausedAt", "paused_at");

        const patch = {
          activeSessionId: sid,
          sessionStartTime: startRaw ? new Date(startRaw).toISOString() : undefined,
          levelDurationSeconds: typeof dur === "number" && dur > 0 ? dur : undefined,
          sessionPlayerNicknames: nicknames.length ? nicknames : undefined,
          sessionPlayerUserIds: userIds.length ? userIds : undefined,
          pausedAt: pausedRaw ? new Date(pausedRaw).toISOString() : undefined,
        };
        setSessionPatch(patch);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setHydratingSession(false);
      });

    return () => {
      cancelled = true;
      setHydratingSession(false);
    };
  }, [needsActiveSessionFetch, roomProp.id]);

  const isFree = room.status === "free";
  const isWaiting = room.status === "waiting";
  const isOccupied = room.status === "occupied";
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);

  const sessionId = room.activeSessionId?.trim() || null;

  const canCountdown =
    isOccupied &&
    Boolean(room.sessionStartTime) &&
    typeof room.levelDurationSeconds === "number" &&
    room.levelDurationSeconds > 0;

  const needTimerTick = canCountdown && !room.pausedAt;

  useEffect(() => {
    if (!needTimerTick) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [needTimerTick]);

  const remainingSeconds = useMemo(() => {
    if (!canCountdown || !room.sessionStartTime || room.levelDurationSeconds == null) return null;
    return getSessionRemainingSeconds(room.levelDurationSeconds, room.sessionStartTime, room.pausedAt);
  }, [canCountdown, room.sessionStartTime, room.levelDurationSeconds, room.pausedAt, tick]);

  const timeIsUp = remainingSeconds === 0;
  const sessionCountdownLabel =
    canCountdown && room.sessionStartTime && room.levelDurationSeconds != null
      ? formatSessionCountdown(room.levelDurationSeconds, room.sessionStartTime, room.pausedAt)
      : null;

  const waitingNames = room.waitingPlayerNicknames?.length
    ? room.waitingPlayerNicknames
    : room.playerNickname
      ? [room.playerNickname]
      : [];

  const inGameNames = room.sessionPlayerNicknames?.length
    ? room.sessionPlayerNicknames
    : room.playerNickname
      ? [room.playerNickname]
      : [];

  const playerUserIdsForEnd = room.sessionPlayerUserIds?.length
    ? room.sessionPlayerUserIds
    : [];

  /** Завершить активную сессию: списание за фактическое время (как «Завершить» по таймеру, так и «Стоп» вручную).
   * Гости без userId: пустой results → backend шлёт Room API /session/stop. */
  const handleFinalizeSession = async (reason?: string, compensate = false) => {
    if (!sessionId || busy) return;
    if (!canCountdown || room.levelDurationSeconds == null || remainingSeconds == null) return;

    const usedSeconds = Math.min(
      room.levelDurationSeconds,
      Math.max(1, room.levelDurationSeconds - remainingSeconds),
    );

    setBusy(true);
    try {
      await gameSessionsService.end(sessionId, {
        durationSeconds: usedSeconds,
        ...(reason ? { operatorStopReason: reason } : {}),
        results: playerUserIdsForEnd.map((userId) => ({ userId, score: 0 })),
      });
      setDrawer(null);
      onSessionsChange?.();
      if (compensate) router.push(`/sessions-log?compensate=${encodeURIComponent(sessionId)}`);
    } catch (e) {
      setError(readApiUserError(e, "Не удалось остановить игру"));
      console.error(e);
      if (isAxiosNotFound(e)) {
        setSessionPatch(null);
        onSessionsChange?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrimarySessionAction = async () => {
    if (busy) return;
    if (isWaiting) {
      // Зал: старт только «НАЧАТЬ ИГРУ» на HUD — CRM activate даст 400.
      if (!room.useDevCommands) return;
      if (!roomProp.pendingSessionToken) return;
      setBusy(true);
      try {
        await gameSessionsService.activateByToken(roomProp.pendingSessionToken);
        onSessionsChange?.();
      } catch (e) {
        console.error(e);
        window.alert(readApiUserError(e, "Не удалось запустить сессию"));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!isOccupied || !sessionId) return;

    if (canCountdown && timeIsUp) {
      await handleFinalizeSession();
      return;
    }

    setBusy(true);
    try {
      if (room.pausedAt) {
        await gameSessionsService.resumeActive(sessionId);
      } else {
        await gameSessionsService.pauseActive(sessionId);
      }
      onSessionsChange?.();
    } catch (e) {
      console.error(e);
      if (isAxiosNotFound(e)) {
        setSessionPatch(null);
        onSessionsChange?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const offline = live?.offline && !room.useDevCommands;
  const offlineMinutes = live?.lastHeartbeatAt ? Math.max(1, Math.floor((Date.now() - Date.parse(live.lastHeartbeatAt)) / 60000)) : null;
  const offlineText = offlineMinutes === null ? "Моноблок не отвечает" : `Моноблок не отвечает · ${offlineMinutes} мин`;
  const status = offline ? "Нет связи" : live?.isTournament && isWaiting ? "Турнир · ждёт старта" : live?.isTournament && isOccupied ? "Турнир · идёт матч" : isFree ? "Свободна" : isWaiting ? "Ожидает" : room.pausedAt ? "Пауза" : "Идёт игра";
  const color = offline ? "red" : isFree || (isWaiting && live?.isTournament) ? "cyan" : isWaiting || room.pausedAt ? "amber" : "green";
  const mode = live?.mode || (isWaiting ? "Игроки в лобби" : "Активный сеанс");
  const stopBlocked = busy || !sessionId || remainingSeconds === null;
  const commentRequired = stopReason === "Сбой комнаты" || stopReason === "Другое";
  const showStop = () => {
    setStopReason(offline ? "Сбой комнаты" : "Игроки попросили");
    setComment("");
    setError("");
    setDrawer("stop");
  };
  const stop = (compensate = false) => {
    const reason = [stopReason, comment.trim()].filter(Boolean).join(" · ");
    void handleFinalizeSession(reason, compensate);
  };

  async function cancelWaiting() {
    if (!room.pendingSessionId || busy) return;
    setBusy(true);
    try {
      await gameSessionsService.cancelPending(room.pendingSessionId);
      onSessionsChange?.();
    } catch (e) {
      window.alert(readApiUserError(e, "Не удалось отменить запуск"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="crm-room-card" data-offline={offline || undefined}>
      <div><p className="crm-status" data-color={color}>{status}</p><h2>{room.name}</h2></div>
      <div className="crm-room-card-bottom">
        {offline ? <p>{offlineText}</p> : isFree ? <p>Готова к запуску</p> : (
          <>
            {sessionCountdownLabel && <div><small>Осталось</small><b className="crm-room-clock">{sessionCountdownLabel}</b></div>}
            <div>
              <p>{mode}</p>
              <small>Игроки: {(isWaiting ? waitingNames : inGameNames).join(", ") || "Гости"}</small>
              {isWaiting && !room.useDevCommands && <small>Старт на экране комнаты</small>}
            </div>
          </>
        )}
        <div className="crm-room-actions">
          {offline ? <button type="button" className="crm-room-action" data-tone="light" onClick={() => setDrawer("offline")}>Проверить</button> :
            isFree ? <button type="button" className="crm-room-action" onClick={() => onLaunch?.({ id: room.id, name: room.name })}><Play size={14} fill="currentColor" />Запустить</button> :
            isWaiting ? <>
              {room.pendingSessionId && <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => void cancelWaiting()}>Отмена</button>}
              {room.useDevCommands && <button type="button" className="crm-room-action" disabled={busy || !room.pendingSessionToken} onClick={() => void handlePrimarySessionAction()}><Play size={14} fill="currentColor" />Старт</button>}
            </> : <>
              <button type="button" className="crm-cash-outline" disabled={busy || !sessionId || hydratingSession} onClick={() => void handlePrimarySessionAction()}>{timeIsUp ? "Завершить" : room.pausedAt ? "Продолжить" : "Пауза"}</button>
              {!timeIsUp && <button type="button" className="crm-room-action" data-tone="stop" disabled={stopBlocked} onClick={showStop}><Square size={12} fill="currentColor" />Стоп</button>}
            </>}
        </div>
      </div>

      {drawer === "offline" && <CrmDrawer title={`${room.name} · ${offline ? "нет связи" : "связь восстановлена"}`} onClose={() => setDrawer(null)} footer={<>
        <button type="button" className="crm-cash-outline" onClick={() => setDrawer(null)}>Закрыть</button>
        <button type="button" className="crm-cash-cta" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await onSessionsChange?.(); } finally { setBusy(false); }
        }}>{busy ? "Проверяем…" : "Проверить снова"}</button>
      </>}>
        <div className="crm-drawer-stack">
          <p className="crm-status" data-color={offline ? "red" : "green"}>{offline ? offlineText : "Связь восстановлена"}</p>
          <section><h3 className="crm-field-heading">Станция</h3><div className="crm-drawer-row"><div className="text-left"><p>Room Agent · {room.name}</p><small>Последний сигнал {live?.lastHeartbeatAt ? new Date(live.lastHeartbeatAt).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" }) : "не зарегистрирован"}</small></div></div></section>
          {isOccupied && <section><h3 className="crm-field-heading">Игра в комнате</h3><div className="crm-drawer-row"><div><p>{inGameNames.join(", ") || "Гости"}</p><small>{mode} · осталось {sessionCountdownLabel || "—"}</small></div><button type="button" className="crm-cash-outline" disabled={stopBlocked} onClick={showStop}>Остановить игру</button></div></section>}
          <section>
            <h3 className="crm-field-heading">Что проверить</h3>
            <div className="crm-drawer-row"><div className="text-left">1. Моноблок включён<small>На экране нет ошибки, игра отвечает</small></div></div>
            <div className="crm-drawer-row"><div className="text-left">2. Перезапустите Room Agent<small>Ярлык «OYNA Agent» на рабочем столе моноблока</small></div></div>
            <div className="crm-drawer-row"><div className="text-left">3. Интернет в комнате<small>Wi-Fi или кабель к моноблоку</small></div></div>
            <div className="crm-drawer-row"><div className="text-left">4. Связь всё ещё отсутствует<small>Обратитесь в техподдержку OYNA</small></div></div>
          </section>
          <p className="crm-drawer-card">«Проверить снова» обновит состояние комнаты по последнему сигналу Room Agent.</p>
        </div>
      </CrmDrawer>}

      {drawer === "stop" && <CrmDrawer title="Остановить игру?" onClose={() => setDrawer(null)} footer={<>
        <button type="button" className="crm-cash-outline" onClick={() => setDrawer(null)}>Отмена</button>
        <button type="button" className="crm-cash-cta crm-stop-cta" disabled={stopBlocked || (commentRequired && !comment.trim())} onClick={() => stop()}>{busy ? "Останавливаем…" : "Остановить игру"}</button>
      </>}>
        <div className="crm-drawer-stack">
          <p className="crm-status" data-color={offline ? "red" : "green"}>{room.name} · {status.toLowerCase()} · осталось {sessionCountdownLabel || "—"}</p>
          <section>
            <h3 className="crm-field-heading">Сеанс</h3>
            <div className="crm-drawer-row"><div className="text-left">{inGameNames.join(", ") || "Гости"}<small>{mode}</small></div></div>
            <div className="crm-drawer-row"><div className="text-left">Осталось {sessionCountdownLabel || "—"}<small>Минуты списаны при старте</small></div></div>
          </section>
          <p className="crm-drawer-card crm-stop-warning">Игра остановится сразу, очки не засчитаются. Оставшиеся минуты можно начислить в журнале сеансов.</p>
          <section>
            <h3 className="crm-field-heading">Почему останавливаете</h3>
            <div className="crm-cash-chips">{stopReasons.map((reason) => <button type="button" key={reason} aria-pressed={stopReason === reason} onClick={() => setStopReason(reason)}>{stopReason === reason && <Check size={14} />}{reason}</button>)}</div>
            <label className="crm-form-field"><span>Комментарий</span><input value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} /><small>Обязателен для «Сбой комнаты» и «Другое»</small></label>
          </section>
          {stopReason === "Сбой комнаты" && playerUserIdsForEnd.length > 0 && <div className="crm-drawer-row"><div>Компенсация<small>Выберите игроков и минуты после остановки</small></div><button type="button" className="crm-cash-outline" disabled={stopBlocked || !comment.trim()} onClick={() => stop(true)}>Остановить и компенсировать</button></div>}
          {error && <p className="text-danger" role="alert">{error}</p>}
        </div>
      </CrmDrawer>}
    </article>
  );
}

export function RoomControlList({
  venueId,
  launchRoomId,
  onLaunchHandled,
}: {
  venueId: string | null;
  /** Открыть запуск этой комнаты сразу (переход с главной «Запустить комнату») */
  launchRoomId?: string | null;
  onLaunchHandled?: () => void;
}) {
  const [rooms, setRooms] = useState<DashboardRoom[]>([]);
  const [live, setLive] = useState<Record<string, LiveRoom>>({});
  const [loaded, setLoaded] = useState(false);
  const [launchRoom, setLaunchRoom] = useState<{ id: string; name: string } | null>(null);

  const refresh = useCallback(async () => {
    await Promise.all([statsService
      .getDashboard(venueId ?? undefined)
      .then((d: { rooms?: unknown[] }) => {
        setRooms((d?.rooms ?? []).map(normalizeDashboardRoom));
        setLoaded(true);
      })
      .catch(() => setLoaded(true)),
    api
      .get("/live", { params: { venueId: venueId || undefined } })
      .then(({ data }) => {
        const map: Record<string, LiveRoom> = {};
        for (const r of Array.isArray(data) ? data : []) {
          map[String(r.roomId)] = { offline: Boolean(r.offline), mode: r.mode ? String(r.mode) : null, lastHeartbeatAt: r.lastHeartbeatAt ?? null, isTournament: Boolean(r.isTournament) };
        }
        setLive(map);
      })
      .catch(() => {})]);
  }, [venueId]);

  useEffect(() => {
    refresh();
    const id = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      refresh();
    }, 3000);
    const onVisibility = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  useEffect(() => {
    if (!launchRoomId || !loaded) return;
    const room = rooms.find((r) => r.id === launchRoomId);
    if (room) setLaunchRoom({ id: room.id, name: room.name });
    onLaunchHandled?.();
  }, [launchRoomId, loaded, rooms, onLaunchHandled]);

  if (!loaded) return <p className="text-sm text-text-secondary">Загрузка комнат…</p>;

  const order = new Map(Object.keys(live).map((id, index) => [id, index]));
  const orderedRooms = [...rooms].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));

  return (
    <>
      <div className="crm-room-grid">
        {rooms.length === 0 ? <p className="text-sm text-text-secondary">Комнат нет</p> : null}
        {orderedRooms.map((room) => <RoomStatusRow key={room.id} room={room} live={live[room.id]} onLaunch={setLaunchRoom} onSessionsChange={refresh} />)}
      </div>
      <LaunchRoomModal
        target={launchRoom}
        isOpen={launchRoom !== null}
        onClose={() => setLaunchRoom(null)}
        onSessionStarted={refresh}
      />
    </>
  );
}
