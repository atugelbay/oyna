"use client";

import { useAuth } from "@/lib/auth-context";
import { CrmSection } from "@/components/crm/CrmSection";

const tabs = [
  { href: "/settings/venues", label: "Площадки" },
  { href: "/settings/rooms", label: "Комнаты" },
  { href: "/settings/prices", label: "Цены" },
  { href: "/settings/stock", label: "Товары и склад" },
  { href: "/settings/plan", label: "План месяца" },
  { href: "/settings/loyalty", label: "Лояльность" },
  { href: "/settings/minutes", label: "Минуты и турнир" },
  { href: "/settings/player-status", label: "Статусы игроков" },
  { href: "/settings/dictionaries", label: "Справочники" },
  { href: "/settings/employees", label: "Сотрудники" },
  { href: "/settings/roles", label: "Роли и доступы" },
  { href: "/settings/tv", label: "ТВ-экран" },
  { href: "/settings/audit", label: "Журнал" },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "ADMIN") return <p className="text-text-secondary">Настройки доступны владельцу.</p>;
  return <CrmSection title="Настройки" tabs={tabs}>{children}</CrmSection>;
}
