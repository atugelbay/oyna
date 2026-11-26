"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const tabs = [
  { href: "/live", label: "Сейчас в зале" },
  { href: "/sessions-log", label: "Сеансы" },
  { href: "/bookings", label: "Брони" },
];

export function HallHeader({ subtitle, action }: { subtitle: string; action?: ReactNode }) {
  const pathname = usePathname();
  return (
    <header className="crm-hall-header">
      <div className="crm-hall-title">
        <div><h1>Зал</h1><p>{subtitle}</p></div>
        {action}
      </div>
      <nav aria-label="Зал">
        {tabs.map(({ href, label }) => <Link href={href} key={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}
      </nav>
    </header>
  );
}
