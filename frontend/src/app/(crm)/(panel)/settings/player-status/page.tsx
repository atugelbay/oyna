"use client";

import { useEffect, useState } from "react";
import { CrmField } from "@/components/crm/CrmSection";
import api from "@/lib/api";
import { readApiUserError } from "@/lib/api-error-message";

type Rules = { newDays: string; windowDays: string; regularVisits: string };

export default function SettingsPlayerStatusPage() {
  const [rules, setRules] = useState<Rules>({ newDays: "14", windowDays: "30", regularVisits: "3" });
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get("/users/visit-rules")
      .then(({ data }) => {
        setRules({
          newDays: String(data.newDays),
          windowDays: String(data.windowDays),
          regularVisits: String(data.regularVisits),
        });
      })
      .catch((err) => setError(readApiUserError(err, "Не удалось загрузить пороги")))
      .finally(() => setLoading(false));
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    setOk("");
    try {
      await api.patch("/users/visit-rules", {
        newDays: Number(rules.newDays),
        windowDays: Number(rules.windowDays),
        regularVisits: Number(rules.regularVisits),
      });
      setOk("Пороги сохранены");
    } catch (err) {
      setError(readApiUserError(err, "Менять пороги может только владелец"));
    } finally {
      setSaving(false);
    }
  }

  const n = rules.windowDays || "30";

  return <form className="crm-section-panel max-w-[720px] space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <header><h2>Статусы игроков</h2></header>
    <p className="text-sm text-text-secondary">Визит — день, в который у игрока был хотя бы один сеанс. Статус обновляется после каждого сеанса и раз в сутки ночью.</p>
    <div className="grid gap-3 sm:grid-cols-3">
      {([["newDays", "«Новый», дней"], ["windowDays", "Окно активности, дней"], ["regularVisits", "«Постоянный», визитов от"]] as const).map(([key, label]) => <CrmField key={key} label={label}>
        <input required type="number" min={1} value={rules[key]} onChange={(e) => setRules({ ...rules, [key]: e.target.value })} />
      </CrmField>)}
    </div>
    <div className="space-y-1 rounded-xl bg-[#141c26] p-4 text-sm">
      <h3 className="mb-2 font-medium text-text-secondary">Как считается</h3>
      <p>Новый — первый визит ≤ {rules.newDays || "14"} дней назад</p>
      <p>Постоянный — ≥ {rules.regularVisits || "3"} визитов за {n} дней</p>
      <p>Нечастый — от 1 до {Math.max(1, Number(rules.regularVisits || "3") - 1)} визитов за {n} дней</p>
      <p>Неактивный — 0 визитов за {n} дней</p>
    </div>
    {loading && <p role="status" className="text-text-secondary">Загрузка…</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
    {ok && <p role="status" className="text-success">{ok}</p>}
    <button type="submit" disabled={saving || loading} className="crm-room-action">{saving ? "Сохраняем…" : "Сохранить"}</button>
  </form>;
}
