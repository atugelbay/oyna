"use client";

import { SectionSwitch } from "@/components/crm/SectionSwitch";
import { useAuth } from "@/lib/auth-context";

const ITEMS = [
  { href: "/finance", label: "Сводка и финансы" },
  { href: "/stats", label: "Статистика" },
  { href: "/sources", label: "Источники" },
];

export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "ADMIN") return <p className="text-text-secondary">Отчёты доступны владельцу.</p>;

  return (
    <div className="space-y-6">
      <SectionSwitch label="Отчёты" items={ITEMS} />
      {children}
    </div>
  );
}
