"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { usePathname } from "next/navigation";
import AssessmentOutlined from "@mui/icons-material/AssessmentOutlined";
import BadgeOutlined from "@mui/icons-material/BadgeOutlined";
import EmojiEventsOutlined from "@mui/icons-material/EmojiEventsOutlined";
import GroupOutlined from "@mui/icons-material/GroupOutlined";
import HomeOutlined from "@mui/icons-material/HomeOutlined";
import LeaderboardOutlined from "@mui/icons-material/LeaderboardOutlined";
import ReceiptLongOutlined from "@mui/icons-material/ReceiptLongOutlined";
import SettingsOutlined from "@mui/icons-material/SettingsOutlined";
import SportsEsportsOutlined from "@mui/icons-material/SportsEsportsOutlined";
import { useAuth } from "@/lib/auth-context";
import { useCrmSidebarLayout } from "@/lib/crm-sidebar-layout-context";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Главная", icon: HomeOutlined, match: ["/dashboard"] },
  { href: "/players", label: "Игроки", icon: GroupOutlined, match: ["/players"] },
  { href: "/live", label: "Зал", icon: SportsEsportsOutlined, match: ["/live", "/sessions-log", "/bookings"] },
  { href: "/cash", label: "Касса", icon: ReceiptLongOutlined, match: ["/cash", "/payments", "/certificates"] },
  { href: "/finance", label: "Отчёты", icon: AssessmentOutlined, match: ["/finance", "/stats", "/sources"], ownerOnly: true },
  { href: "/tournaments", label: "События", icon: EmojiEventsOutlined, match: ["/month-tournament", "/tournaments", "/promos", "/results"] },
  { href: "/rating", label: "Рейтинг", icon: LeaderboardOutlined, match: ["/rating"] },
  { href: "/schedule", label: "Команда", icon: BadgeOutlined, match: ["/team", "/schedule", "/operators"] },
  { href: "/settings/venues", label: "Настройки", icon: SettingsOutlined, match: ["/settings"], ownerOnly: true },
];

export function CrmSidebar() {
  const pathname = usePathname();
  const [quickOpen, setQuickOpen] = useState(false);
  const { user } = useAuth();
  const { collapsed, railWidthClass } = useCrmSidebarLayout();

  return (
    <aside className={`fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-bg-primary md:static md:z-auto md:shrink-0 md:border-0 md:bg-transparent md:pt-6 ${railWidthClass}`}>
      <div className="relative mb-8 hidden justify-center md:flex">
        <button type="button" aria-label="Быстрые действия" aria-expanded={quickOpen}
          onClick={() => setQuickOpen(!quickOpen)} className="grid size-14 place-items-center rounded-2xl bg-cyan text-bg-primary">
          <Plus size={21} />
        </button>
        {quickOpen && <div className="absolute left-full top-0 z-50 w-44 rounded-xl border border-surface-border bg-bg-secondary p-2 shadow-lg">
          {[["/cash", "Продажа"], ["/bookings?new=1", "Новая бронь"], ["/sessions-log?filter=interrupted", "Компенсация"]].map(([href, label]) =>
            <Link key={href} href={href} onClick={() => setQuickOpen(false)} className="block rounded-lg px-3 py-2 text-sm hover:bg-white/10">{label}</Link>
          )}
        </div>}
      </div>
      <nav
        id="crm-sidebar-nav"
        aria-label="Разделы CRM"
        className="flex w-screen items-center gap-1 overflow-x-auto px-1 py-1 md:w-full md:flex-col md:gap-4 md:overflow-y-auto"
      >
        {NAV_ITEMS.filter((item) => !item.ownerOnly || user?.role === "ADMIN").map(({ href, label, icon: Icon, match }) => {
          const active = match.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
          return (
            <Link
              key={href}
              href={href}
              title={collapsed ? label : undefined}
              aria-label={label}
              aria-current={active ? "location" : undefined}
              className="flex shrink-0 flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-text-secondary transition-colors hover:bg-white/5 hover:text-white md:w-full"
            >
              <span className={`flex h-8 w-14 items-center justify-center rounded-full ${active ? "bg-white/90 text-black" : ""}`}>
                <Icon fontSize="small" />
              </span>
              <span className={`text-center text-xs font-medium leading-tight ${collapsed ? "md:hidden" : ""}`}>{label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
