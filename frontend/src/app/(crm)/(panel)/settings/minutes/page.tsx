"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import api from "@/lib/api";
import { readApiUserError } from "@/lib/api-error-message";

type Legacy = { balanceMinutes: number; openEndedByKind: { kind: string; grants: number; minutes: number }[] };
const names: Record<string, string> = { PAID: "Оплаченные", BONUS: "Бонусные", MANUAL: "Ручные", LEGACY_UNKNOWN: "Перенесённые" };

export default function MinutesPage() {
  const [report, setReport] = useState<Legacy | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    api.get<Legacy>("/balance/legacy-report", { signal: request.signal }).then(({ data }) => setReport(data))
      .catch((err) => { if (!request.signal.aborted) setError(readApiUserError(err, "Не удалось загрузить минуты")); });
    return () => request.abort();
  }, []);
  return <div className="crm-section-halves">
    <section className="crm-section-panel space-y-4"><header><h2>Минуты игроков</h2></header>
      <p>Оплаченные минуты действуют 24 часа. Срок бонусных минут зависит от уровня лояльности.</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {report && <><p className="font-semibold">Всего на балансе · {report.balanceMinutes.toLocaleString("ru-RU")} мин</p>
        <table className="crm-data-table"><caption className="text-left text-sm text-text-secondary">Начисления без срока</caption>
          <thead><tr><th>Вид</th><th>Начислений</th><th>Минут</th></tr></thead>
          <tbody>{report.openEndedByKind.map((row) => <tr key={row.kind}><td>{names[row.kind] ?? row.kind}</td><td>{row.grants}</td><td>{row.minutes}</td></tr>)}</tbody>
        </table>
      </>}
      <Link className="text-cyan" href="/settings/loyalty">Настройки лояльности</Link>
    </section>
    <section className="crm-section-panel space-y-4"><header><h2>Турниры</h2></header>
      <p>Команда из четырёх игроков получает отдельные турнирные очки. Матч не расходует игровые минуты.</p>
      <Link className="text-cyan" href="/tournaments">Перейти к турнирам</Link>
    </section>
  </div>;
}
