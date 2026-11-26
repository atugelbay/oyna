"use client";

import { Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CrmSection } from "@/components/crm/CrmSection";
import { useAuth } from "@/lib/auth-context";

const tabs = [
  ["summary", "Сводка"], ["stats", "Статистика"], ["pnl", "P&L"], ["expenses", "Расходы"], ["days", "Прошлые дни"],
] as const;

export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "ADMIN") return <p className="text-text-secondary">Отчёты доступны владельцу.</p>;
  return <Suspense fallback={<p>Загрузка отчётов…</p>}><ReportsSection>{children}</ReportsSection></Suspense>;
}

function ReportsSection({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const selected = useSearchParams().get("tab") ?? "summary";
  return <CrmSection title="Отчёты" subtitle="Только владелец" tabs={tabs.map(([tab, label]) => ({
    href: tab === "summary" ? "/finance" : `/finance?tab=${tab}`, label, match: pathname === "/finance" && tab === selected,
  }))}>{children}</CrmSection>;
}
