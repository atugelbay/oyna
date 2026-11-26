"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmChips, CrmField } from "@/components/crm/CrmSection";
import { type DictionaryEntry, type DictionaryGroup } from "@/lib/crm-dictionaries";
import api from "@/lib/api";
import { readApiUserError } from "@/lib/api-error-message";

const labels: Record<DictionaryGroup, string> = {
  sources: "Откуда узнали",
  expenses: "Статьи расходов",
  compensation: "Причины компенсации",
  cancellation: "Причины отмены продажи",
  "manual-price": "Причины ручной цены",
};
const groups = Object.entries(labels).map(([value, label]) => ({ value: value as DictionaryGroup, label }));

export default function DictionariesPage() {
  const [entries, setEntries] = useState<Partial<Record<DictionaryGroup, DictionaryEntry[]>>>({});
  const [editor, setEditor] = useState<{ group: DictionaryGroup; entry?: DictionaryEntry; remove?: boolean } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const rows = await Promise.all(groups.map(async ({ value }) => [value, (await api.get<DictionaryEntry[]>(`/dictionaries/${value}`)).data] as const));
      setEntries(Object.fromEntries(rows));
    } catch (err) { setError(readApiUserError(err, "Не удалось загрузить справочники")); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  function panel(group: DictionaryGroup) {
    const note = group === "sources" ? "Обязательное поле в анкете игрока и в брони." : group === "expenses" ? "Используются в Отчётах и при расходе из кассы." : "";
    return <section className="crm-section-panel">
      <header><h2>{labels[group]}</h2><button type="button" className="crm-cash-outline" onClick={() => setEditor({ group })}><Plus size={15} />Добавить</button></header>
      <div className="mt-2">{entries[group]?.map((entry) => <div className="crm-drawer-row" key={entry.id}>
        <div>{entry.label}{entry.description && <small>{entry.description}</small>}</div>
        <div className="flex items-center gap-5"><button type="button" aria-label={`Изменить ${entry.label}`} className="crm-table-icon" onClick={() => setEditor({ group, entry })}><Pencil size={17} /></button>
          <button type="button" aria-label={`Удалить ${entry.label}`} className="crm-table-icon" onClick={() => setEditor({ group, entry, remove: true })}><Trash2 size={17} /></button></div>
      </div>)}</div>
      {entries[group]?.length === 0 && <small className="my-3">Нет значений</small>}
      {note && <small className="mt-2">{note}</small>}
    </section>;
  }

  return <>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div className="crm-section-halves">
      <div className="space-y-5">{panel("sources")}{panel("compensation")}</div>
      <div className="space-y-5">{panel("expenses")}{panel("cancellation")}{panel("manual-price")}</div>
    </div>
    <p className="rounded-xl bg-[#243342] p-4 text-sm">Удалённые значения сохраняются в старых записях и отчётах. Менять справочники может владелец.</p>
    {editor && <DictionaryEditor {...editor} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void load(); }} />}
  </>;
}

function DictionaryEditor({ group: initialGroup, entry, remove, onClose, onSaved }: { group: DictionaryGroup; entry?: DictionaryEntry; remove?: boolean; onClose: () => void; onSaved: () => void }) {
  const [group, setGroup] = useState(initialGroup);
  const [label, setLabel] = useState(entry?.label ?? "");
  const [description, setDescription] = useState(entry?.description ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const url = `/dictionaries/${group}`;
      if (remove && entry) await api.delete(`${url}/${entry.id}`);
      else if (entry) await api.patch(`${url}/${entry.id}`, { label, description });
      else await api.post(url, { label, description });
      onSaved();
    } catch (err) { setError(readApiUserError(err, "Не удалось сохранить значение")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title={remove ? "Удалить значение" : entry ? "Изменить значение" : "Новое значение"} onClose={onClose} footer={<button className="crm-cash-cta" form="dictionary-editor" type="submit" disabled={busy || !label.trim()}>{remove ? "Удалить" : entry ? "Сохранить" : "Добавить"}</button>}>
    <form id="dictionary-editor" className="crm-drawer-stack" onSubmit={save}>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {remove ? <p>«{label}» исчезнет из форм выбора. Старые записи сохранят это значение.</p> : <>
        {!entry && <section><h3 className="crm-field-heading">Справочник</h3><CrmChips options={groups} value={group} onChange={setGroup} /></section>}
        <section><h3 className="crm-field-heading">Значение</h3>
          <CrmField label="Название" hint={group === "sources" ? "Появится в анкете игрока и брони" : undefined}><input required maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} /></CrmField>
          <CrmField label="Пояснение" hint="Необязательно · видно только в Настройках"><input maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></CrmField>
        </section>
      </>}
    </form>
  </CrmDrawer>;
}
