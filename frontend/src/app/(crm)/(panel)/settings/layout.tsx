"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/settings/venues", label: "Площадки" },
  { href: "/settings/rooms", label: "Комнаты" },
  { href: "/settings/tv", label: "ТВ-экран" },
  { href: "/settings/roles", label: "Роли и доступы" },
  { href: "/settings/prices", label: "Цены" },
  { href: "/settings/plan", label: "План месяца" },
  { href: "/settings/loyalty", label: "Лояльность" },
  { href: "/settings/player-status", label: "Статусы игроков" },
  { href: "/settings/employees", label: "Сотрудники" },
  { href: "/settings/audit", label: "Журнал" },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  if (user?.role !== "ADMIN") return <p className="text-text-secondary">Настройки доступны владельцу.</p>;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-text-primary">Настройки</h1>
      <nav className="flex flex-wrap gap-1 border-b border-surface-border">
        {TABS.map(({ href, label }) => {
          const isActive = pathname === href || pathname.startsWith(href + "/");
          return (
            <Link
              key={href}
              href={href}
              className={`px-4 py-3 text-sm font-medium transition-colors border-b-2 -mb-px ${
                isActive ? "text-cyan border-cyan" : "text-text-secondary hover:text-text-primary border-transparent"
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
