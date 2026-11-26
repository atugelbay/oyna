#!/usr/bin/env python3
"""
Room Agent — мост CRM Nest ↔ Room API v1 (игра на моноблоке).

Архитектура v1:
  Игра = HTTP/WS сервер http://127.0.0.1:8080/v1 (X-Room-Key)
  Агент = клиент игры + клиент CRM (Bearer STATION_API_KEY)

Потоки:
  1) Long-poll GET /v1/events → POST CRM /station/rooms/{id}/room-events → POST /v1/events/ack
  2) Poll CRM /station/.../commands → HTTP-вызов в Room API (method/path/body)
  3) Heartbeat CRM
  4) GET /v1/catalog → POST CRM /station/rooms/{id}/catalog (при старте и смене catalog_hash)

Env:
  BACKEND_BASE_URL   http://localhost:3000/api
  ROOM_ID            UUID комнаты в CRM
  STATION_API_KEY    ключ станции CRM
  ROOM_API_BASE      http://127.0.0.1:8080/v1
  ROOM_API_KEY       X-Room-Key (у заглушки: dev)
  POLL_INTERVAL_SEC  2
  EVENTS_WAIT_SEC    20
  HEARTBEAT_INTERVAL 30
"""
from __future__ import annotations

import datetime
import json
import os
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any


def load_dotenv_file(path: Path) -> None:
    """Простой .env рядом с агентом (KEY=VALUE). Уже заданные в OS переменные не перезаписываем."""
    if not path.is_file():
        return
    try:
        text = path.read_text(encoding="utf-8-sig")
    except OSError as exc:
        print(f"WARN: cannot read {path}: {exc}")
        return
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if not key:
            continue
        if os.environ.get(key):
            continue
        os.environ[key] = value


def env(name: str, default: str | None = None) -> str:
    value = os.environ.get(name, default)
    if value is None or value == "":
        raise SystemExit(f"Missing required env: {name}")
    return value


def _env_flag(name: str, default: bool = True) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() not in ("0", "false", "no", "off")


_ssl_warned = False


def ssl_context_for_url(url: str) -> ssl.SSLContext | None:
    """SSL context for HTTPS CRM calls. Room API is usually plain HTTP.

    On Windows, OpenSSL + the system store sometimes fails with
    ``certificate has expired`` (expired legacy roots) while the browser
    works. Prefer the Mozilla bundle from ``certifi`` when available.
    """
    if not url.lower().startswith("https://"):
        return None
    if not _env_flag("CRM_SSL_VERIFY", True):
        global _ssl_warned
        if not _ssl_warned:
            print(
                "WARN: CRM_SSL_VERIFY=0 — проверка сертификата CRM отключена "
                "(только для отладки на моноблоке)."
            )
            _ssl_warned = True
        return ssl._create_unverified_context()

    # Prefer explicit CA file if set (SSL_CERT_FILE / REQUESTS_CA_BUNDLE).
    cafile = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if not cafile:
        try:
            import certifi  # type: ignore

            cafile = certifi.where()
        except Exception:
            cafile = None

    if cafile:
        ctx = ssl.create_default_context(cafile=cafile)
        return ctx

    print(
        "WARN: пакет certifi не установлен — используется системный CA store. "
        "Если видишь CERTIFICATE_VERIFY_FAILED: pip install certifi "
        "или временно CRM_SSL_VERIFY=0"
    )
    return ssl.create_default_context()


def http_json(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
    timeout: float = 30,
) -> Any:
    data = None if body is None else json.dumps(body).encode("utf-8")
    req_headers = {"Accept": "application/json", **(headers or {})}
    if body is not None:
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    ctx = ssl_context_for_url(url)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except ssl.SSLCertVerificationError as exc:
        print(
            "SSL verify failed for",
            url,
            "| local time:",
            datetime.datetime.now().isoformat(timespec="seconds"),
            "| tip: sync Windows clock, or set CRM_SSL_VERIFY=0 for debug;",
            "browser trust store != Python.",
        )
        raise exc


def crm_json(
    method: str,
    path: str,
    token: str,
    body: dict[str, Any] | None = None,
    timeout: float = 30,
) -> Any:
    base = os.environ.get("BACKEND_BASE_URL", "http://localhost:3000/api").rstrip("/")
    return http_json(
        method,
        f"{base}{path}",
        headers={"Authorization": f"Bearer {token}"},
        body=body,
        timeout=timeout,
    )


def room_json(
    method: str,
    path: str,
    room_key: str,
    body: dict[str, Any] | None = None,
    *,
    idempotency_key: str | None = None,
    timeout: float = 30,
) -> Any:
    base = os.environ.get("ROOM_API_BASE", "http://127.0.0.1:8080/v1").rstrip("/")
    if not path.startswith("/"):
        path = "/" + path
    headers = {"X-Room-Key": room_key}
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    return http_json(
        method,
        f"{base}{path}",
        headers=headers,
        body=body,
        timeout=timeout,
    )


_last_catalog_hash: str | None = None

_room_events_sync_fail: dict[str, Any] = {"since": None, "last_detail": None}


def _events_post_bytes(events: list[Any]) -> int:
    return len(json.dumps({"events": events}, ensure_ascii=False).encode("utf-8"))


def _describe_events_batch(events: list[Any]) -> None:
    if not events:
        return
    total = _events_post_bytes(events)
    ranked: list[tuple[int, str, str]] = []
    for ev in events:
        raw = json.dumps(ev, ensure_ascii=False).encode("utf-8")
        if isinstance(ev, dict):
            ranked.append(
                (
                    len(raw),
                    str(ev.get("type") or "?"),
                    str(ev.get("cursor") or ev.get("event_id") or "?"),
                )
            )
        else:
            ranked.append((len(raw), "?", "?"))
    ranked.sort(reverse=True)
    print(
        f"room-events batch: count={len(events)}, "
        f"POST body≈{total} bytes ({total / 1024:.1f} KiB)"
    )
    for nbytes, typ, ref in ranked[:10]:
        print(f"  · {typ} ({ref}): {nbytes} bytes ({nbytes / 1024:.1f} KiB)")
    if len(ranked) > 10:
        print(f"  … ещё {len(ranked) - 10} событий")


def crm_ingest_room_events(
    room_id: str, station_key: str, events: list[Any]
) -> bool:
    """Отправка журнала в CRM небольшими пачками; при 413 делит пачку пополам."""
    default_batch = max(1, int(os.environ.get("EVENTS_CRM_BATCH_SIZE", "20")))
    pending = list(events)
    while pending:
        batch_size = min(default_batch, len(pending))
        while True:
            chunk = pending[:batch_size]
            try:
                res = crm_json(
                    "POST",
                    f"/station/rooms/{room_id}/room-events",
                    station_key,
                    {"events": chunk},
                    timeout=60,
                )
                print(f"CRM room-events ({len(chunk)}):", res)
                pending = pending[batch_size:]
                break
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="replace")[:500]
                if exc.code == 413:
                    _describe_events_batch(chunk)
                    if batch_size > 1:
                        batch_size = max(1, batch_size // 2)
                        continue
                    _room_events_sync_fail["since"] = (
                        _room_events_sync_fail["since"] or time.time()
                    )
                    _room_events_sync_fail["last_detail"] = (
                        "413: одно событие больше лимита CRM"
                    )
                    print("CRM room-events error:", exc.code, err_body)
                    return False
                _room_events_sync_fail["since"] = (
                    _room_events_sync_fail["since"] or time.time()
                )
                _room_events_sync_fail["last_detail"] = f"HTTP {exc.code}: {err_body[:180]}"
                print("CRM room-events error:", exc.code, err_body)
                return False
            except Exception as exc:
                _room_events_sync_fail["since"] = (
                    _room_events_sync_fail["since"] or time.time()
                )
                _room_events_sync_fail["last_detail"] = str(exc)[:180]
                print("CRM room-events error:", exc)
                return False

    _room_events_sync_fail["since"] = None
    _room_events_sync_fail["last_detail"] = None
    return True


def sync_catalog(force: bool = False, catalog_hash: str | None = None) -> None:
    """Выгрузить GET /v1/catalog в CRM (режимы для UI)."""
    global _last_catalog_hash
    room_id = env("ROOM_ID")
    station_key = env("STATION_API_KEY")
    room_key = env("ROOM_API_KEY", "dev")

    if (
        not force
        and catalog_hash
        and _last_catalog_hash
        and catalog_hash == _last_catalog_hash
    ):
        return

    try:
        catalog = room_json("GET", "/catalog", room_key, timeout=15)
    except Exception as exc:
        print("Room catalog fetch error:", exc)
        return

    if not isinstance(catalog, dict):
        print("Room catalog: unexpected body")
        return

    body = dict(catalog)
    if catalog_hash:
        body["catalog_hash"] = catalog_hash
    elif isinstance(body.get("catalog_hash"), str):
        catalog_hash = body["catalog_hash"]

    try:
        res = crm_json(
            "POST",
            f"/station/rooms/{room_id}/catalog",
            station_key,
            body,
        )
        _last_catalog_hash = catalog_hash or _last_catalog_hash or "synced"
        print("CRM catalog sync:", res)
    except urllib.error.HTTPError as exc:
        print(
            "CRM catalog error:",
            exc.code,
            exc.read().decode("utf-8", errors="replace")[:500],
        )
    except Exception as exc:
        print("CRM catalog error:", exc)


def events_loop() -> None:
    room_id = env("ROOM_ID")
    station_key = env("STATION_API_KEY")
    room_key = env("ROOM_API_KEY", "dev")
    wait = float(os.environ.get("EVENTS_WAIT_SEC", "20"))
    fetch_limit = max(1, int(os.environ.get("EVENTS_FETCH_LIMIT", "50")))
    after: int | None = None

    # Стартовый курсор из health
    try:
        health = room_json("GET", "/health", room_key, timeout=10)
        after = int(health.get("acked_up_to") or 0)
        print(f"Room health ok, acked_up_to={after}, state={health.get('state')}")
    except Exception as exc:
        print("Room health error (will retry from after=0):", exc)
        after = 0

    sync_catalog(force=True)

    while True:
        try:
            qs = urllib.parse.urlencode(
                {
                    "after": after if after is not None else 0,
                    "limit": fetch_limit,
                    "wait": wait,
                }
            )
            page = room_json("GET", f"/events?{qs}", room_key, timeout=wait + 10)
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")[:400]
            print("Room events error:", exc.code, body)
            time.sleep(2)
            continue
        except Exception as exc:
            print("Room events error:", exc)
            time.sleep(2)
            continue

        events = page.get("events") or []
        next_cursor = int(page.get("next_cursor") or after or 0)

        if events:
            for ev in events:
                if isinstance(ev, dict) and ev.get("type") == "room_online":
                    payload = ev.get("payload") or {}
                    ch = payload.get("catalog_hash")
                    if isinstance(ch, str) and ch:
                        sync_catalog(catalog_hash=ch)

            if not crm_ingest_room_events(room_id, station_key, events):
                time.sleep(2)
                continue

            try:
                ack = room_json(
                    "POST",
                    "/events/ack",
                    room_key,
                    {"up_to": next_cursor},
                    idempotency_key=str(uuid.uuid4()),
                )
                print("Room events ack:", ack)
            except Exception as exc:
                print("Room events ack error:", exc)

        after = next_cursor


def execute_room_command(payload: dict[str, Any], room_key: str) -> None:
    method = str(payload.get("method") or "GET").upper()
    path = str(payload.get("path") or "")
    if not path:
        raise ValueError("command payload missing path")
    body = payload.get("body")
    if body is not None and not isinstance(body, dict):
        raise ValueError("command body must be object or null")
    idem = payload.get("idempotency_key") or str(uuid.uuid4())

    # Старые flat WS-payloads больше не шлём в игру
    if "event" in payload and "path" not in payload:
        print("Skip legacy WS payload:", payload.get("event"))
        return

    res = room_json(
        method,
        path,
        room_key,
        body if isinstance(body, dict) else None,
        idempotency_key=str(idem),
        timeout=20,
    )
    print(f"Room {method} {path} ->", res)


def poll_commands() -> None:
    room_id = env("ROOM_ID")
    station_key = env("STATION_API_KEY")
    room_key = env("ROOM_API_KEY", "dev")
    interval = float(os.environ.get("POLL_INTERVAL_SEC", "2"))

    while True:
        try:
            commands = crm_json(
                "GET",
                f"/station/rooms/{room_id}/commands",
                station_key,
            )
        except Exception as exc:
            print("CRM poll error:", exc)
            time.sleep(interval)
            continue

        ack_ids: list[str] = []
        failures: dict[str, str] = {}
        for command in commands or []:
            payload = command.get("payload") or {}
            try:
                if isinstance(payload, dict) and payload.get("path"):
                    execute_room_command(payload, room_key)
                    ack_ids.append(command["id"])
                else:
                    print("Skip unknown command payload:", command.get("type"), payload)
                    ack_ids.append(command["id"])  # не блокируем очередь legacy
            except urllib.error.HTTPError as exc:
                # 404 /_dev/* в зале; 422 схема не примется повторно — ack, иначе очередь клинит
                body = exc.read().decode("utf-8", errors="replace")[:400]
                print("Room command HTTP error:", exc.code, body)
                if exc.code in (400, 404, 409, 422):
                    ack_ids.append(command["id"])
                    if str(command.get("type", "")).startswith("room_api.tournament_"):
                        failures[command["id"]] = f"Room API {exc.code}: {body}"
            except Exception as exc:
                print("Room command error:", exc)

        if ack_ids:
            try:
                crm_json(
                    "POST",
                    f"/station/rooms/{room_id}/commands/ack",
                    station_key,
                    {"commandIds": ack_ids, **({"failures": failures} if failures else {})},
                )
            except Exception as exc:
                print("CRM ack error:", exc)

        time.sleep(interval)


def heartbeat_loop() -> None:
    room_id = env("ROOM_ID")
    station_key = env("STATION_API_KEY")
    room_key = env("ROOM_API_KEY", "dev")
    interval = float(os.environ.get("HEARTBEAT_INTERVAL", "30"))
    started = time.time()

    while True:
        build = os.environ.get("UE_BUILD_VERSION", "agent")
        try:
            room = room_json("GET", "/room", room_key, timeout=10)
            build = str(room.get("build") or build)
        except Exception:
            pass

        hb: dict[str, Any] = {
            "buildVersion": build,
            "uptimeSeconds": int(time.time() - started),
        }
        fail_since = _room_events_sync_fail.get("since")
        if isinstance(fail_since, (int, float)):
            elapsed = time.time() - float(fail_since)
            if elapsed >= 300:
                detail = str(
                    _room_events_sync_fail.get("last_detail")
                    or "room-events не уходят в CRM"
                )
                hb["roomEventsIngestError"] = f"{detail} ({int(elapsed)}s)"

        try:
            crm_json(
                "POST",
                f"/station/rooms/{room_id}/heartbeat",
                station_key,
                hb,
            )
        except Exception as exc:
            print("CRM heartbeat error:", exc)
        time.sleep(interval)


def main() -> None:
    agent_dir = Path(__file__).resolve().parent
    load_dotenv_file(agent_dir / ".env")
    load_dotenv_file(agent_dir / "room_agent.env")

    env("ROOM_ID")
    env("STATION_API_KEY")
    room_base = os.environ.get("ROOM_API_BASE", "http://127.0.0.1:8080/v1")
    print(f"Room Agent v1 → game {room_base}, CRM {os.environ.get('BACKEND_BASE_URL', 'http://localhost:3000/api')}")

    threading.Thread(target=events_loop, daemon=True, name="events").start()
    threading.Thread(target=poll_commands, daemon=True, name="commands").start()
    threading.Thread(target=heartbeat_loop, daemon=True, name="heartbeat").start()

    while True:
        time.sleep(3600)


if __name__ == "__main__":
    main()
