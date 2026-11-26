"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmChips, CrmField, CrmSectionActions } from "@/components/crm/CrmSection";
import api from "@/lib/api";
import { readApiUserError } from "@/lib/api-error-message";
import { useCrmVenue } from "@/lib/venue-context";

type Category = "WATER" | "CERTIFICATE" | "OTHER";
type Item = { id: string; name: string; category: Category; priceTenge: number; priceWeekendTenge: number | null; trackStock: boolean; stockQty: number; lowStockAt: number; minutes?: number | null };
const categories: Record<Category, string> = { WATER: "Вода и напитки", CERTIFICATE: "Сертификаты", OTHER: "Прочее" };
const movements = { INVENTORY: "Инвентаризация", WRITE_OFF: "Списание", RECEIPT: "Приход товара" } as const;
type Movement = keyof typeof movements;
const empty: Omit<Item, "id"> = { name: "", category: "WATER", priceTenge: 0, priceWeekendTenge: null, trackStock: true, stockQty: 0, lowStockAt: 10 };
const money = (n: number) => `${n.toLocaleString("ru-RU")} ₸`;
const low = (item: Item) => item.trackStock && item.stockQty < item.lowStockAt;

export default function StockPage() {
  const { selectedVenueId } = useCrmVenue();
  const [items, setItems] = useState<Item[]>([]);
  const [filter, setFilter] = useState("all");
  const [editor, setEditor] = useState<{ item?: Item; movement?: Movement } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!selectedVenueId) return;
    try {
      const { data } = await api.get<Item[]>("/cash/catalog", { params: { venueId: selectedVenueId } });
      setItems(data.filter((item) => item.category in categories));
    } catch (err) { setError(readApiUserError(err, "Не удалось загрузить товары")); }
  }, [selectedVenueId]);
  useEffect(() => { setItems([]); setError(""); setEditor(null); void load(); }, [load]);
  const rows = items.filter((item) => filter === "all" || (filter === "low" ? low(item) : filter === item.category));

  async function setTracking(item: Item) {
    setError("");
    try {
      await api.patch(`/cash/catalog/${item.id}`, { ...fields(item), venueId: selectedVenueId, trackStock: !item.trackStock });
      await load();
    } catch (err) { setError(readApiUserError(err, "Не удалось изменить учёт остатка")); }
  }

  return <>
    <CrmSectionActions>
      {(Object.keys(movements) as Movement[]).map((kind) => <button type="button" key={kind} className="crm-cash-outline" data-danger={kind === "WRITE_OFF" || undefined} disabled={!selectedVenueId} onClick={() => setEditor({ movement: kind })}>{movements[kind]}</button>)}
      <button type="button" className="crm-room-action" disabled={!selectedVenueId} onClick={() => setEditor({})}><Plus size={16} />Новый товар</button>
    </CrmSectionActions>
    <CrmChips label="Группа товаров" value={filter} onChange={setFilter} options={[{ value: "all", label: "Все" }, ...Object.entries(categories).map(([value, label]) => ({ value, label })), { value: "low", label: `Ниже порога · ${items.filter(low).length}` }]} />
    {error && <p role="alert" className="crm-error-banner">{error}</p>}
    <div className="crm-table-wrap"><table className="crm-data-table">
      <thead><tr>{["Товар", "Группа", "Будни", "Выходные", "Остаток", "Порог", "Учёт остатка", ""].map((label, i) => <th key={i}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((item) => <tr key={item.id}>
        <td><button type="button" className="crm-table-link" onClick={() => setEditor({ item })}>{item.name}</button>{item.minutes ? <small>{item.minutes} мин</small> : null}</td>
        <td>{categories[item.category]}</td><td>{money(item.priceTenge)}</td><td>{money(item.priceWeekendTenge ?? item.priceTenge)}</td>
        <td className={low(item) ? "text-danger" : ""}>{item.trackStock ? `${item.stockQty} шт` : "—"}</td><td>{item.trackStock ? item.lowStockAt : "—"}</td>
        <td><button type="button" role="switch" aria-checked={item.trackStock} aria-label={`Учёт остатка · ${item.name}`} className="crm-toggle" onClick={() => void setTracking(item)} /></td>
        <td><button type="button" className="crm-table-icon" aria-label={`Изменить ${item.name}`} onClick={() => setEditor({ item })}><ChevronRight size={19} /></button></td>
      </tr>)}</tbody></table>
      <p className="crm-table-note">{rows.length ? "Продажа уменьшает остаток. Приход, списание и инвентаризация записываются в журнал." : "Товары не найдены"}</p>
    </div>
    {editor && selectedVenueId && <StockEditor {...editor} items={items} venueId={selectedVenueId} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void load(); }} />}
  </>;
}

function fields(item: Omit<Item, "id">) {
  return { name: item.name.trim(), category: item.category, priceTenge: item.priceTenge, priceWeekendTenge: item.priceWeekendTenge ?? undefined, trackStock: item.trackStock, lowStockAt: item.lowStockAt, minutes: item.minutes ?? undefined };
}

function StockEditor({ item, movement, items, venueId, onClose, onSaved }: { item?: Item; movement?: Movement; items: Item[]; venueId: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(item ?? empty);
  const [itemId, setItemId] = useState(item?.id ?? items.find((row) => row.trackStock)?.id ?? "");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = items.find((row) => row.id === itemId);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (movement) await api.post(`/cash/catalog/${itemId}/stock`, { kind: movement, quantity: Number(quantity), reason: reason.trim() });
      else {
        const body = { ...fields(form), venueId };
        if (item) await api.patch(`/cash/catalog/${item.id}`, body);
        else await api.post("/cash/catalog", body);
      }
      onSaved();
    } catch (err) { setError(readApiUserError(err, "Не удалось сохранить изменения")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title={movement ? movements[movement] : item ? "Товар" : "Новый товар"} onClose={onClose} footer={<button form="stock-editor" type="submit" className="crm-cash-cta" disabled={busy || (movement ? !itemId : !form.name.trim())}>Сохранить</button>}>
    <form id="stock-editor" onSubmit={save} className="space-y-4">
      {error && <p className="crm-error-banner" role="alert">{error}</p>}
      {movement ? <>
        <CrmField label="Товар" hint={current && `Текущий остаток · ${current.stockQty} шт`}><select required value={itemId} onChange={(e) => setItemId(e.target.value)}>{items.filter((row) => row.trackStock).map((row) => <option value={row.id} key={row.id}>{row.name}</option>)}</select></CrmField>
        <CrmField label={movement === "INVENTORY" ? "Фактический остаток" : "Количество"}><input required type="number" min={movement === "INVENTORY" ? 0 : 1} value={quantity} onChange={(e) => setQuantity(e.target.value)} /></CrmField>
        <CrmField label="Комментарий"><input required value={reason} onChange={(e) => setReason(e.target.value)} /></CrmField>
      </> : <>
        <CrmField label="Название"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></CrmField>
        <CrmField label="Группа"><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Category })}>{Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></CrmField>
        <div className="crm-form-columns"><CrmField label="Будни, ₸"><input required type="number" min={0} value={form.priceTenge} onChange={(e) => setForm({ ...form, priceTenge: Number(e.target.value) })} /></CrmField>
          <CrmField label="Выходные, ₸" hint="Пустое поле использует цену будней"><input type="number" min={0} value={form.priceWeekendTenge ?? ""} onChange={(e) => setForm({ ...form, priceWeekendTenge: e.target.value ? Number(e.target.value) : null })} /></CrmField></div>
        {form.category === "CERTIFICATE" && <CrmField label="Номинал, минут"><input required type="number" min={1} value={form.minutes ?? ""} onChange={(e) => setForm({ ...form, minutes: Number(e.target.value) })} /></CrmField>}
        <label className="flex gap-3"><input type="checkbox" checked={form.trackStock} onChange={(e) => setForm({ ...form, trackStock: e.target.checked })} />Учёт остатка</label>
        {form.trackStock && <CrmField label="Порог остатка, шт"><input required type="number" min={0} value={form.lowStockAt} onChange={(e) => setForm({ ...form, lowStockAt: Number(e.target.value) })} /></CrmField>}
      </>}
    </form>
  </CrmDrawer>;
}
