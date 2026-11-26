"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";
import { readApiUserError } from "@/lib/api-error-message";
import { CrmDrawer } from "./CrmDrawer";
import { CrmDetailRow, CrmField } from "./CrmSection";

export type GiftCertificate = {
  id: string; code: string; title: string; minutes: number; priceTenge: number; status: string;
  soldAt: string; activateBy: string; activatedAt: string | null; activatedFor: string | null;
  soldByName?: string; activatedForName?: string; methods?: string[];
};
type Player = { id: string; nickname: string; phone?: string };

export function certificateStatus(row: GiftCertificate) {
  return row.status === "SOLD" && Date.parse(row.activateBy) < Date.now() ? "EXPIRED" : row.status;
}

export function CertificateActivation({ certificates, initialCode = "", initialPlayer, onClose, onActivated }: {
  certificates: GiftCertificate[]; initialCode?: string; initialPlayer?: Player; onClose: () => void;
  onActivated: (certificate: GiftCertificate, player: Player) => void;
}) {
  const [code, setCode] = useState(initialCode);
  const [player, setPlayer] = useState<Player | undefined>(initialPlayer);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Player[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const certificate = certificates.find((row) => row.code === code.trim().toUpperCase());
  const status = certificate && certificateStatus(certificate);
  useEffect(() => {
    if (query.trim().length < 2) { setHits([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => void api.get("/users/search", { params: { q: query, limit: 7 }, signal: controller.signal }).then(({ data }) => setHits(data.data ?? [])).catch(() => {}), 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!player || busy) return;
    setError("");
    setBusy(true);
    try {
      const { data } = await api.post<GiftCertificate>("/certificates/activate", { code, userId: player.id });
      onActivated(data, player);
    } catch (e) { setError(readApiUserError(e, "Сертификат не активирован")); }
    finally { setBusy(false); }
  }

  return <CrmDrawer title="Активировать сертификат" onClose={onClose} footer={<button className="crm-cash-cta" type="submit" form="activate-certificate" disabled={!player || code.length !== 8 || busy || !!(status && status !== "SOLD")}>
    {busy ? "Активируем…" : `Активировать${certificate && player ? ` · ${certificate.minutes} мин для ${player.nickname}` : ""}`}
  </button>}>
    <form id="activate-certificate" className="crm-drawer-stack" onSubmit={submit}>
      <section><h3 className="crm-field-heading">Код</h3><CrmField label="Код с сертификата" hint="8 символов — буквы и цифры"><input required maxLength={8} pattern="[A-Z0-9]{8}" value={code} onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")); setError(""); }} /></CrmField></section>
      {certificate && <section><h3 className="crm-field-heading">Сертификат найден</h3>
        <CrmDetailRow value={`${certificate.minutes} мин`}>Номинал</CrmDetailRow>
        <CrmDetailRow value={[new Date(certificate.soldAt).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" }), certificate.soldByName].filter(Boolean).join(" · ")}>Продан</CrmDetailRow>
        <CrmDetailRow value={new Date(certificate.activateBy).toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty" })}>Действует до</CrmDetailRow>
        <CrmDetailRow value={status === "SOLD" ? "Ждёт активации" : status === "ACTIVATED" ? "Активирован" : "Срок истёк"}>Статус</CrmDetailRow>
      </section>}
      <section><h3 className="crm-field-heading">Кому начислить</h3><CrmField label="Игрок" hint="Введите никнейм или номер телефона"><input value={player ? [player.nickname, player.phone].filter(Boolean).join(" · ") : query} onChange={(e) => { setPlayer(undefined); setQuery(e.target.value); }} /></CrmField>
        {!player && hits.map((hit) => <button key={hit.id} type="button" className="crm-cash-outline" onClick={() => { setPlayer(hit); setQuery(""); }}>{hit.nickname}{hit.phone && ` · ${hit.phone}`}</button>)}
        <small className="px-4">Минуты начислятся как оплаченные и будут действовать 24 часа.</small>
      </section>
      {error && <p className="text-danger" role="alert">{error}</p>}
    </form>
  </CrmDrawer>;
}
