"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmChips, CrmField, CrmSectionActions } from "@/components/crm/CrmSection";
import { eventDate, eventDay } from "@/components/crm/TournamentEditor";
import { readApiUserError } from "@/lib/api-error-message";
import { useCrmVenue } from "@/lib/venue-context";
import { useAuth } from "@/lib/auth-context";
import { almatyToday } from "@/lib/almaty";
import api from "@/lib/api";

type Status = "ACTIVE" | "INACTIVE" | "EXPIRED";
type Promo = { id: string; title: string; headline?: string | null; description?: string | null; type: string; reward?: string | null; quantity?: string | null; minPurchaseMinutes?: number | null; dateStart: string; dateEnd?: string | null; status: Status };
const filters = [{ value: "all", label: "Все" }, { value: "ACTIVE", label: "Активные" }, { value: "INACTIVE", label: "Неактивные" }, { value: "EXPIRED", label: "Истекли" }];
const promoTypes = [
  { value: "День рождения", label: "День рождения" },
  { value: "Бонусные минуты", label: "Бонусные минуты" },
  { value: "Скидка от общей суммы", label: "Скидка от суммы" },
  { value: "Скидка/Бонусы от минимальной покупки минут", label: "От минимальной покупки минут" },
];
const statusMap: Record<Status, { label: string; color: string }> = {
  ACTIVE: { label: "Активна", color: "success" }, INACTIVE: { label: "Неактивна", color: "muted" }, EXPIRED: { label: "Истекла", color: "muted" },
};
const getStatus = (row: Promo): Status => row.dateEnd && Date.parse(row.dateEnd) < Date.now() ? "EXPIRED" : row.status;

export default function PromosPage() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const edit = user?.role === "ADMIN" || user?.role === "MANAGER";
  const [filter, setFilter] = useState("all");
  const [promos, setPromos] = useState<Promo[]>([]);
  const [editor, setEditor] = useState<Promo | "new" | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try { const { data } = await api.get<Promo[]>("/promos", { params: { venueId: selectedVenueId }, signal }); setPromos(data); }
    catch (err) { if (!signal?.aborted) setError(readApiUserError(err, "Не удалось загрузить акции")); }
  }, [selectedVenueId]);
  useEffect(() => { const request = new AbortController(); setEditor(null); void load(request.signal); return () => request.abort(); }, [load]);
  const rows = promos.filter((row) => filter === "all" || getStatus(row) === filter);

  return <>
    {edit && <CrmSectionActions><button type="button" className="crm-room-action" onClick={() => setEditor("new")}><Plus size={16} />Новая акция</button></CrmSectionActions>}
    <CrmChips value={filter} onChange={setFilter} options={filters} label="Статус акции" />
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div className="crm-table-wrap"><table className="crm-data-table"><thead><tr>{["Акция", "Тип", "Награда", "Период", "Статус", ""].map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => {
        const status = statusMap[getStatus(row)];
        return <tr key={row.id} data-clickable="true">
          <td><button type="button" className="crm-table-link" onClick={() => setEditor(row)}>{row.title}</button>{row.description && <small>{row.description}</small>}</td>
          <td>{promoTypes.find((option) => option.value === row.type)?.label ?? row.type}</td><td>{row.quantity || row.reward || "—"}</td>
          <td>{eventDate(row.dateStart)}{row.dateEnd ? ` – ${eventDate(row.dateEnd)}` : " · без срока"}</td>
          <td><span className="crm-status" data-color={status.color}>{status.label}</span></td>
          <td><button type="button" className="crm-table-icon" onClick={() => setEditor(row)} aria-label={`Открыть ${row.title}`}><ChevronRight size={18} /></button></td>
        </tr>;
      })}</tbody>
    </table><p className="crm-table-note">{rows.length ? "Действующие акции видны игрокам в приложении." : "Акции не найдены"}</p></div>
    {editor && <PromoEditor row={editor === "new" ? undefined : editor} venueId={selectedVenueId} editable={edit} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void load(); }} />}
  </>;
}

function PromoEditor({ row, venueId, editable, onClose, onSaved }: { row?: Promo; venueId: string | null; editable: boolean; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ title: row?.title ?? "", headline: row?.headline ?? "", description: row?.description ?? "",
    type: row?.type ?? promoTypes[0].value, reward: row?.reward ?? "Бонусные минуты", quantity: row?.quantity?.replace(/[^0-9]/g, "") || "10",
    minPurchase: row?.minPurchaseMinutes?.toString() ?? "60", from: row ? eventDay(row.dateStart) : almatyToday(), to: row?.dateEnd ? eventDay(row.dateEnd) : "",
    status: row?.status ?? "ACTIVE" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const threshold = form.type === promoTypes[3].value;
  const discount = form.type === promoTypes[2].value || (threshold && form.reward === "Скидка");
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editable) return;
    setBusy(true); setError("");
    try {
      const body = { title: form.title.trim(), headline: form.headline.trim(), description: form.description.trim(),
        type: form.type, reward: discount ? "Скидка" : "Бонусные минуты", quantity: discount ? `${form.quantity}%` : `${form.quantity} мин`,
        minPurchaseMinutes: threshold ? Number(form.minPurchase) : null,
        dateStart: `${form.from}T00:00:00+05:00`, dateEnd: form.to ? `${form.to}T23:59:59+05:00` : null, status: form.status };
      if (row) await api.patch(`/promos/${row.id}`, body);
      else await api.post("/promos", { ...body, venueId: venueId || undefined });
      onSaved();
    } catch (err) { setError(readApiUserError(err, "Не удалось сохранить акцию")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title={row ? editable ? "Изменить акцию" : row.title : "Новая акция"} onClose={onClose} footer={editable ? <>
    <button type="button" className="crm-cash-outline" onClick={onClose}>Отмена</button>
    <button type="submit" className="crm-cash-cta" form="promo-editor" disabled={busy || !form.title.trim()}>{row ? "Сохранить" : "Создать акцию"}</button>
  </> : <button type="button" className="crm-cash-outline" onClick={onClose}>Готово</button>}>
    <form id="promo-editor" onSubmit={save}>
      <fieldset disabled={!editable} className="crm-drawer-stack">
        {error && <p role="alert" className="text-danger">{error}</p>}
        <section><h3 className="crm-field-heading">Тип акции</h3><CrmChips options={promoTypes} value={form.type} onChange={(type) => setForm({ ...form, type })} />
          {threshold && <CrmField label="Мин. покупка минут"><input required type="number" min={1} value={form.minPurchase} onChange={(e) => setForm({ ...form, minPurchase: e.target.value })} /></CrmField>}
        </section>
        <section><h3 className="crm-field-heading">Что дать игроку</h3>
          {threshold && <CrmChips options={[{ value: "Бонусные минуты", label: "Бонусные минуты" }, { value: "Скидка", label: "Скидка" }]} value={form.reward} onChange={(reward) => setForm({ ...form, reward })} />}
          <CrmField label={discount ? "Скидка, %" : "Бонусные минуты"}><input required type="number" min={1} max={discount ? 100 : undefined} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></CrmField>
        </section>
        <section><h3 className="crm-field-heading">Витрина в приложении</h3>
          <CrmField label="Наименование" hint="Внутреннее название для CRM"><input value={form.title} required onChange={(e) => setForm({ ...form, title: e.target.value })} /></CrmField>
          <CrmField label="Заголовок на витрине"><input value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} /></CrmField>
          <CrmField label="Описание / правила"><input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></CrmField>
          <div className="crm-form-columns">
            <CrmField label="Дата начала"><input type="date" required value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></CrmField>
            <CrmField label="Дата окончания" hint="Пусто — без срока"><input type="date" min={form.from} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></CrmField>
          </div>
        </section>
        <section><h3 className="crm-field-heading">Статус</h3><CrmChips options={Object.entries(statusMap).filter(([value]) => value !== "EXPIRED" || form.status === "EXPIRED").map(([value, data]) => ({ value: value as Status, label: data.label }))} value={form.status} onChange={(status) => setForm({ ...form, status })} /></section>
      </fieldset>
    </form>
  </CrmDrawer>;
}
