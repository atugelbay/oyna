"use client";

import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmField, CrmSectionActions } from "@/components/crm/CrmSection";
import api from "@/lib/api";
import { useCrmVenue } from "@/lib/venue-context";
import { useState, useEffect } from "react";
import { AddPricePackageModal } from "@/components/crm/AddPricePackageModal";
import { EditPricePackageModal } from "@/components/crm/EditPricePackageModal";
import { settingsService } from "@/services/settings.service";
import { readApiUserError } from "@/lib/api-error-message";
import { useConfirmDelete } from "@/components/ui/ConfirmDeleteModal";

type PricePackage = {
  id: string;
  name: string;
  minutes: number;
  costTenge: number;
  costWeekendTenge?: number | null;
};

type Barter = { id: string; name: string; reference: string | null; minutes: number | null; monthlyLimit: number | null; expiresAt: string | null; used: number; status: "ACTIVE" | "LIMIT" | "EXPIRED" };
const status = {
  ACTIVE: { label: "Действует", color: "success" }, LIMIT: { label: "Лимит исчерпан", color: "warning" }, EXPIRED: { label: "Истёк", color: "muted" },
};
const localDay = (value: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(new Date(value));

function formatCost(value: number) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export default function SettingsPricesPage() {
  const { selectedVenueId } = useCrmVenue();
  const [barter, setBarter] = useState<Barter | "new" | null>(null);
  const [contracts, setContracts] = useState<Barter[]>([]);
  const [packages, setPackages] = useState<PricePackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editPackage, setEditPackage] = useState<PricePackage | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const { confirmDelete, dialog: deleteDialog } = useConfirmDelete();

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setLoading(true);
    settingsService
      .getPricePackages(selectedVenueId ?? undefined)
      .then((data: PricePackage[]) => {
        if (!cancelled) setPackages(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        if (!cancelled) setError(readApiUserError(err, "Не удалось загрузить пакеты"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTick, selectedVenueId]);

  useEffect(() => {
    setContracts([]);
    if (!selectedVenueId) return;
    const request = new AbortController();
    api.get<Barter[]>("/cash/barter-contracts", { params: { venueId: selectedVenueId }, signal: request.signal })
      .then(({ data }) => setContracts(data))
      .catch((err) => { if (!request.signal.aborted) setOperationError(readApiUserError(err, "Не удалось загрузить бартерные договоры")); });
    return () => request.abort();
  }, [selectedVenueId, refreshTick]);

  function refreshPackages() {
    setRefreshTick((v) => v + 1);
  }

  async function handleDelete(p: PricePackage) {
    if (deletingId) return;
    const ok = await confirmDelete({
      title: "Удалить пакет?",
      message: `Пакет «${p.name}» будет удалён безвозвратно.`,
    });
    if (!ok) return;
    setOperationError(null);
    setDeletingId(p.id);
    try {
      await settingsService.deletePricePackage(p.id);
      refreshPackages();
    } catch (err) {
      setOperationError(readApiUserError(err, "Не удалось удалить пакет"));
    } finally {
      setDeletingId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <span className="text-text-muted">Загрузка…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-danger">{error}</p>
      </div>
    );
  }

  const group = (row: PricePackage) => row.costTenge === 0 && !row.costWeekendTenge ? "Бартер" :
    /тимбилдинг/i.test(row.name) ? "Тимбилдинг" : /день рождения|дни рождения|^ДР\s|^(START|STANDARD|LEVEL UP|BOSS MODE)$/i.test(row.name) ? "Дни рождения" : "Пакеты минут";

  return <>
    <CrmSectionActions>
      <button type="button" className="crm-cash-outline" disabled={!selectedVenueId} onClick={() => setBarter("new")}><Plus size={16} />Новый бартер</button>
      <button type="button" className="crm-room-action" onClick={() => setAddModalOpen(true)}><Plus size={16} />Новая позиция</button>
    </CrmSectionActions>
    {operationError && <p className="crm-error-banner" role="alert">{operationError}</p>}
    <div className="crm-section-split">
      <div className="space-y-5">
        {["Пакеты минут", "Дни рождения", "Тимбилдинг"].map((label) => {
          const rows = packages.filter((row) => group(row) === label);
          return <div key={label} className="crm-table-wrap">
            <header className="crm-section-panel-title px-4 pt-4 pb-2"><h2>{label}</h2></header>
            <table className="crm-data-table">
              <thead><tr><th>Пакет</th><th className="crm-table-number">Минуты</th><th className="crm-table-number">Будни</th><th className="crm-table-number">Выходные</th><th /></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.id} data-clickable="true"><td><button type="button" className="crm-table-link" onClick={() => setEditPackage(row)}>{row.name}</button></td>
                <td className="crm-table-number">{row.minutes}</td><td className="crm-table-number">{formatCost(row.costTenge)} ₸</td><td className="crm-table-number">{formatCost(row.costWeekendTenge ?? row.costTenge)} ₸</td>
                <td><div className="flex justify-end gap-2"><button type="button" aria-label={`Изменить ${row.name}`} className="crm-table-icon" onClick={() => setEditPackage(row)}><ChevronRight size={18} /></button>
                  <button type="button" aria-label={`Удалить ${row.name}`} className="crm-table-icon" disabled={deletingId !== null} onClick={() => void handleDelete(row)}><Trash2 size={16} /></button></div></td>
              </tr>)}</tbody>
            </table>{!rows.length && <p className="crm-table-note">Позиций пока нет</p>}
          </div>;
        })}
        <div className="crm-table-wrap">
          <header className="crm-section-panel-title px-4 pt-4 pb-2"><h2>Бартер</h2></header>
          <table className="crm-data-table"><thead><tr><th>Партнёр</th><th>Лимит</th><th>В этом месяце</th><th>Статус</th><th /></tr></thead>
            <tbody>{contracts.map((row) => <tr key={row.id} data-clickable="true">
              <td><button className="crm-table-link" type="button" onClick={() => setBarter(row)}>{row.name}</button>
                {(row.reference || row.expiresAt) && <small>{[row.reference, row.expiresAt && `до ${new Date(row.expiresAt).toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty" })}`].filter(Boolean).join(" · ")}</small>}</td>
              <td>{row.monthlyLimit != null ? `${row.monthlyLimit} мин / мес` : "—"}</td><td>{row.used} мин</td>
              <td><span className="crm-status" data-color={status[row.status].color}>{status[row.status].label}</span></td>
              <td><button aria-label={`Договор ${row.name}`} type="button" className="crm-table-icon" onClick={() => setBarter(row)}><ChevronRight size={18} /></button></td>
            </tr>)}</tbody>
          </table>{!contracts.length && <p className="crm-table-note">Бартерных договоров пока нет</p>}
        </div>
      </div>
      <section className="crm-section-panel space-y-5">
        <header><h2>Как работает цена</h2></header>
        <p>Будни и выходные<small>Если цена выходного дня пустая, берётся цена будней.</small></p>
        <p>Бонусные минуты<small>Начисляются по действующему уровню лояльности игрока.</small></p>
        <p>Ручная цена<small>Владелец может изменить цену при продаже с указанием причины.</small></p>
        <p>Бартер<small>В кассе для бартера укажите партнёра и договор в комментарии к продаже.</small></p>
      </section>
    </div>
    <AddPricePackageModal isOpen={addModalOpen} onClose={() => setAddModalOpen(false)} onAdded={refreshPackages} />
    <EditPricePackageModal isOpen={editPackage !== null} package={editPackage} onClose={() => setEditPackage(null)} onSaved={() => { setOperationError(null); refreshPackages(); }} />
    {barter && selectedVenueId && <BarterEditor venueId={selectedVenueId} row={barter === "new" ? undefined : barter} onClose={() => setBarter(null)} onSaved={() => { setBarter(null); refreshPackages(); }} />}
    {deleteDialog}
  </>;
}

function BarterEditor({ venueId, row, onClose, onSaved }: { venueId: string; row?: Barter; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: row?.name ?? "", reference: row?.reference ?? "", minutes: row?.minutes ?? 60, monthlyLimit: row?.monthlyLimit ?? 600, date: row?.expiresAt ? localDay(row.expiresAt) : "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const body = { venueId, name: form.name.trim(), reference: form.reference.trim(), minutes: form.minutes, monthlyLimit: form.monthlyLimit,
        expiresAt: form.date ? `${form.date}T23:59:59+05:00` : null };
      if (row) await api.patch(`/cash/barter-contracts/${row.id}`, body);
      else await api.post("/cash/barter-contracts", body);
      onSaved();
    } catch (err) { setError(readApiUserError(err, "Не удалось сохранить договор")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title={row ? "Бартерный договор" : "Новый бартер"} onClose={onClose} footer={<button type="submit" form="barter-editor" className="crm-cash-cta" disabled={busy || !form.name.trim() || !form.reference.trim()}>Сохранить</button>}>
    <form id="barter-editor" onSubmit={save} className="crm-drawer-stack">
      <CrmField label="Партнёр"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></CrmField>
      <CrmField label="Договор"><input required value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></CrmField>
      <div className="crm-form-columns">
        <CrmField label="Минут за одну позицию"><input required type="number" min={10} step={10} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: Number(e.target.value) })} /></CrmField>
        <CrmField label="Лимит минут в месяц"><input required type="number" min={10} step={10} value={form.monthlyLimit} onChange={(e) => setForm({ ...form, monthlyLimit: Number(e.target.value) })} /></CrmField>
      </div>
      <CrmField label="Действует до" hint="Пустое поле — договор бессрочный"><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></CrmField>
      {row && <p className="text-text-secondary text-sm">Использовано в этом месяце · {row.used} мин</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </form>
  </CrmDrawer>;
}
