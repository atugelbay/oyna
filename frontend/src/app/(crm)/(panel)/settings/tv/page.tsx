"use client";

import { useState } from "react";
import { useConfirmDelete } from "@/components/ui/ConfirmDeleteModal";
import api from "@/lib/api";
import { readApiUserError } from "@/lib/api-error-message";
import { useCrmVenue } from "@/lib/venue-context";

export default function TvSettingsPage() {
  const { selectedVenueId } = useCrmVenue();
  if (!selectedVenueId) return <p className="text-text-secondary">Выберите игровую точку</p>;
  return <TvSettings key={selectedVenueId} venueId={selectedVenueId} />;
}

function TvSettings({ venueId }: { venueId: string }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const { confirmDelete, dialog } = useConfirmDelete();
  const endpoint = `/venues/${venueId}/tv-key`;

  async function changeLink(revoke: boolean) {
    const confirmed = await confirmDelete({
      title: revoke ? "Отозвать ссылку на ТВ?" : "Создать новую ссылку на ТВ?",
      message: "Ранее выданные ссылки этой точки перестанут работать.",
      confirmLabel: revoke ? "Отозвать" : "Создать",
    });
    if (!confirmed) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (revoke) {
        await api.delete(endpoint);
        setUrl("");
        setStatus("Ссылка отозвана");
      } else {
        const { data } = await api.post<{ url: string }>(endpoint);
        setUrl(data.url);
        setStatus("Новая ссылка создана");
      }
    } catch (err) {
      setError(readApiUserError(err, "Не удалось обновить ссылку"));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Ссылка скопирована");
    } catch {
      setError("Не удалось скопировать ссылку автоматически");
    }
  }

  const button = "min-h-11 rounded-xl px-4 text-sm font-medium disabled:opacity-50";
  return (
    <section className="max-w-2xl space-y-4 rounded-xl bg-bg-secondary p-4">
      <h2 className="text-lg font-semibold">Ссылка для телевизора</h2>
      {status && <p role="status" className="text-sm text-text-secondary">{status}</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {url && (
        <div className="space-y-2">
          <input aria-label="Ссылка на ТВ-экран" className="w-full rounded-xl bg-bg-card p-3 text-sm" readOnly value={url} onFocus={(e) => e.target.select()} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${button} bg-bg-card`} onClick={copyLink}>Скопировать</button>
            <a href={url} target="_blank" rel="noreferrer" className={`${button} inline-flex items-center bg-bg-card`}>Открыть ТВ-экран</a>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${button} bg-cyan text-black`} disabled={busy} onClick={() => void changeLink(false)}>Создать новую ссылку</button>
        <button type="button" className={`${button} bg-bg-card text-danger`} disabled={busy} onClick={() => void changeLink(true)}>Отозвать ссылку</button>
      </div>
      {dialog}
    </section>
  );
}
