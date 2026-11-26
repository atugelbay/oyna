"use client";

import { useEffect, useState } from "react";
import { CrmField, CrmMetric } from "@/components/crm/CrmSection";
import { almatyToday } from "@/lib/almaty";
import { formatTenge } from "@/lib/money";
import api from "@/lib/api";
import { useCrmVenue } from "@/lib/venue-context";
import { readApiUserError } from "@/lib/api-error-message";

export default function SettingsPlanPage() {
  const { selectedVenueId } = useCrmVenue();
  const today = almatyToday();
  const [pickedMonth, setPickedMonth] = useState(today.slice(0, 7));
  const [year, month] = pickedMonth.split("-").map(Number);
  const [progress, setProgress] = useState<{ plan: number; fact: number; forecast: number; percent: number } | null>(null);
  const [revision, setRevision] = useState(0);
  const [planTenge, setPlanTenge] = useState("0");
  const [overplanTenge, setOverplanTenge] = useState("0");
  const [rateBelow, setRateBelow] = useState("5");
  const [rateAt, setRateAt] = useState("7");
  const [rateOver, setRateOver] = useState("10");
  const [bookingRate, setBookingRate] = useState("10");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!selectedVenueId) return;
    let cancelled = false;
    setLoading(true);
    setProgress(null);
    setPlanTenge("0"); setOverplanTenge("0"); setRateBelow("5"); setRateAt("7"); setRateOver("10"); setBookingRate("10");
    api.get("/finance/plan-progress", { params: { venueId: selectedVenueId, month: pickedMonth } })
      .then(({ data }) => { if (!cancelled) setProgress(data); }).catch(() => {});

    setError(null);
    api
      .get("/finance/plan", { params: { venueId: selectedVenueId, year, month } })
      .then(({ data }) => {
        if (cancelled || !data) return;
        setPlanTenge(String(data.planTenge ?? 0));
        setOverplanTenge(String(data.overplanTenge ?? 0));
        setRateBelow(String(data.rateBelow ?? 5));
        setRateAt(String(data.rateAt ?? 7));
        setRateOver(String(data.rateOver ?? 10));
        setBookingRate(String(data.bookingRate ?? 10));
      })
      .catch(() => {
        /* план ещё не задан — оставляем дефолты */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedVenueId, year, month, pickedMonth, revision]);

  async function save() {
    if (!selectedVenueId) {
      setError("Выберите площадку");
      return;
    }
    setSaving(true);
    setError(null);
    setOk("");
    try {
      await api.post("/finance/plan", {
        venueId: selectedVenueId,
        year,
        month,
        planTenge: Number(planTenge) || 0,
        overplanTenge: Number(overplanTenge) || 0,
        rateBelow: Number(rateBelow) || 0,
        rateAt: Number(rateAt) || 0,
        rateOver: Number(rateOver) || 0,
        bookingRate: Number(bookingRate),
      });
      setOk("План сохранён");
      setRevision((value) => value + 1);
    } catch (err) {
      setError(readApiUserError(err, "Не удалось сохранить план"));
    } finally {
      setSaving(false);
    }
  }

  return <div className="crm-section-halves">
    <form className="crm-section-panel space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <header><h2>План месяца</h2></header>
      <CrmField label="Месяц"><input type="month" required value={pickedMonth} onChange={(e) => { setOk(""); setPickedMonth(e.target.value || today.slice(0, 7)); }} /></CrmField>
      <div className="crm-form-columns">
        {([["План, ₸", planTenge, setPlanTenge], ["Сверхплан, ₸", overplanTenge, setOverplanTenge]] as const).map(([label, value, setter]) => <CrmField key={label} label={label}><input required type="number" min={0} value={value} onChange={(e) => setter(e.target.value)} /></CrmField>)}
      </div>
      <h3 className="crm-section-panel-title">Проценты сотрудников</h3>
      <div className="crm-form-columns">
        {([["Ниже плана, %", rateBelow, setRateBelow], ["На плане, %", rateAt, setRateAt], ["Сверх плана, %", rateOver, setRateOver], ["С броней, %", bookingRate, setBookingRate]] as const).map(([label, value, setter]) => <CrmField key={label} label={label}><input required type="number" min={0} max={100} step="0.1" value={value} onChange={(e) => setter(e.target.value)} /></CrmField>)}
      </div>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {ok && <p role="status" className="text-success">{ok}</p>}
      <button type="submit" className="crm-room-action" disabled={saving || loading || !selectedVenueId}>{saving ? "Сохраняем…" : "Сохранить план"}</button>
    </form>
    <section className="crm-section-panel space-y-4"><header><h2>Выполнение плана</h2></header>
      {progress ? <>
        <div className="grid grid-cols-2 gap-3">
          <CrmMetric label="План" value={formatTenge(progress.plan)} /><CrmMetric label="Факт" value={formatTenge(progress.fact)} />
          <CrmMetric label="Прогноз по темпу" value={formatTenge(progress.forecast)} /><CrmMetric label="Выполнение" value={`${progress.percent}%`} />
        </div>
        <progress className="crm-player-progress" aria-label="Выполнение плана" max={100} value={Math.min(progress.percent, 100)} />
      </> : <p className="text-text-secondary">Нет данных за выбранный месяц</p>}
    </section>
  </div>;
}
