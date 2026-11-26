"use client";

import { usePathname } from "next/navigation";
import { CrmSection } from "@/components/crm/CrmSection";
import { useAuth } from "@/lib/auth-context";
const tabs = [
  { href: "/schedule", label: "Смены" },
  { href: "/operators", label: "Статистика" },
];

export default function Layout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const owner = user?.role === "ADMIN";
  if (!owner && pathname === "/operators") return <p className="text-text-secondary">Статистика доступна владельцу.</p>;


  return <CrmSection title="Команда" tabs={owner ? tabs : tabs.slice(0, 1)}>{children}</CrmSection>;
}
