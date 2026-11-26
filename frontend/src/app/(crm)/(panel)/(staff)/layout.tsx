"use client";

import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { SectionSwitch } from "@/components/crm/SectionSwitch";

const ITEMS = [
  { href: "/team", label: "Смена сегодня" },
  { href: "/schedule", label: "График" },
  { href: "/operators", label: "Операторы" },
];

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const isOwner = user?.role === "ADMIN";
  if (!isOwner && pathname === "/operators") {
    return <p className="text-text-secondary">Раздел доступен владельцу.</p>;
  }
  return (
    <div className="space-y-6">
      <SectionSwitch label="Команда" items={isOwner ? ITEMS : ITEMS.filter(({ href }) => href !== "/operators")} />
      {children}
    </div>
  );
}
